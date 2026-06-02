import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import protobuf from "protobufjs";

/**
 * Decodes Firebase Analytics iOS / modern Android payloads
 * (POST app-measurement.com/a, gzipped Protocol Buffers).
 *
 * Schema reverse-engineered by the open-source community:
 *   https://github.com/lari/firebase-ga4-app-measurement-protobuf
 *
 * The schema ships next to this module as `app-measurement.proto`. We
 * load it lazily on the first decode call so cold-startup cost stays low.
 */

export type DecodedFirebaseEvent = {
  name: string;
  timestampMillis: number;
  params: Record<string, unknown>;
};

export type SequencePropertySample = {
  sampleIndex: number;
  sampleValues: number[];
};

export type SequenceProperty = {
  id: number;
  sessionCount?: number;
  lifetimeCount?: number;
  samples: SequencePropertySample[];
  flag?: number;
};

export type DecodedFirebaseBundle = {
  appId?: string;
  appVersion?: string;
  appInstanceId?: string;
  firebaseInstanceId?: string;
  platform?: string;
  deviceModel?: string;
  osVersion?: string;
  language?: string;
  uploadTimestampMillis?: number;
  firstOpenTimestampMicros?: number;
  events: DecodedFirebaseEvent[];
  userProperties: Record<string, unknown>;
  sequenceProperties: SequenceProperty[];
};

let cachedRoot: protobuf.Root | null = null;
let cachedBatchType: protobuf.Type | null = null;
let cachedBundleType: protobuf.Type | null = null;

function resolveProtoPath(): string {
  // The compiled JS lives at dist/normalizers/firebase/protobuf-decoder.js
  // and the .proto file is copied alongside it by scripts/postbuild.mjs.
  // In dev (tsx) we resolve from src/.
  const here = dirname(fileURLToPath(import.meta.url));
  const candidate = resolve(here, "app-measurement.proto");
  if (existsSync(candidate)) return candidate;
  // Fallback to the source-tree location (running via tsx without postbuild).
  const srcCandidate = resolve(here, "..", "..", "..", "src", "normalizers", "firebase", "app-measurement.proto");
  if (existsSync(srcCandidate)) return srcCandidate;
  throw new Error(`app-measurement.proto not found near ${here}`);
}

function loadSchema(): { batch: protobuf.Type; bundle: protobuf.Type } {
  if (cachedBatchType && cachedBundleType) {
    return { batch: cachedBatchType, bundle: cachedBundleType };
  }
  // `keepCase: true` is critical — without it protobufjs converts snake_case
  // field names to camelCase (string_value → stringValue), and every
  // snake_case read in mapBundle below returns undefined. That's how iOS
  // protobuf traffic was silently falling through to "unknown" events
  // despite the schema being correct.
  const protoPath = resolveProtoPath();
  const source = readFileSync(protoPath, "utf8");
  cachedRoot = protobuf.parse(source, { keepCase: true }).root;
  cachedBatchType = cachedRoot.lookupType("app_measurement.Batch");
  cachedBundleType = cachedRoot.lookupType("app_measurement.Bundle");
  return { batch: cachedBatchType, bundle: cachedBundleType };
}

/**
 * Tries to decode a Firebase Analytics request body. The wire format is
 * either a `Batch` (multiple Bundles) or a single `Bundle`. We attempt
 * Batch first since that's what most production traffic sends; on
 * decode failure we fall back to single-Bundle parsing.
 *
 * Returns null when the body isn't a recognizable protobuf (e.g. it's
 * actually the legacy form-encoded format that the old normalizer
 * handled). The caller should then route through the legacy parser.
 */
export function decodeFirebaseProtobuf(rawBody: Buffer): DecodedFirebaseBundle[] | null {
  if (rawBody.length === 0) return null;
  const { batch, bundle } = loadSchema();

  // Try Batch first.
  try {
    const decoded = batch.decode(rawBody) as unknown as { bundle?: unknown[] };
    if (decoded.bundle && Array.isArray(decoded.bundle) && decoded.bundle.length > 0) {
      return decoded.bundle.map((b) => mapBundle(b));
    }
  } catch {
    /* not a Batch — try single Bundle */
  }

  try {
    const decoded = bundle.decode(rawBody);
    return [mapBundle(decoded)];
  } catch {
    return null;
  }
}

type LongLike = number | { toNumber(): number; toString(): string };
type RawSample = { sample_index?: number; sample_value?: LongLike[] };
type RawDistribution = { session_count?: number; lifetime_count?: number; sample?: RawSample[] };
type RawSequenceProperty = { id?: number; distribution?: RawDistribution; flag?: number };
type RawParam = {
  name?: string;
  string_value?: string;
  int_value?: LongLike;
  double_value?: number;
  param_value?: RawParam[];
};

/**
 * iOS session IDs (_si, _pi) routinely exceed 2^53, so a naive
 * Long.toNumber() would silently lose precision and corrupt the value.
 * Return a string in that case so the user sees the exact digits the
 * SDK sent. Safe-range values stay as numbers for ergonomic comparisons.
 */
function longToScalar(v: LongLike): number | string {
  if (typeof v === "number") return v;
  const num = v.toNumber();
  if (Number.isSafeInteger(num)) return num;
  return v.toString();
}

function paramValue(p: RawParam): unknown {
  // protobufjs fills unset oneof members with their prototype defaults
  // (Long(0), 0, ""), so a plain `!== undefined` check misclassifies
  // every empty slot as "set to zero". hasOwnProperty distinguishes
  // "wire actually carried this field" from "field exists on the
  // generated class but the wire didn't set it".
  const has = (k: keyof RawParam): boolean => Object.prototype.hasOwnProperty.call(p, k);
  // Keep empty strings: the SDK explicitly carried this field on the wire (the
  // hasOwnProperty guard already excludes protobufjs prototype defaults), so an
  // empty `string_value` is a real value the data person wants to see, not noise.
  if (has("string_value")) return p.string_value;
  if (has("int_value")) return longToScalar(p.int_value as LongLike);
  if (has("double_value")) return p.double_value;
  if (p.param_value && p.param_value.length > 0) {
    // GA4 e-commerce convention: `items[]` arrives as a repeated
    // EventParameter whose entries have no `name` and instead carry
    // their own nested param_value (the item's attrs). We surface those
    // as an array of objects so `params.items[0].item_id` works the way
    // analytics users expect. When sub-entries DO have names, treat the
    // whole bundle as a flat key→value object instead.
    const allUnnamed = p.param_value.every((sub) => !sub.name);
    if (allUnnamed) {
      return p.param_value.map((sub) => paramValue(sub));
    }
    const nested: Record<string, unknown> = {};
    for (const sub of p.param_value) {
      if (!sub.name) continue;
      mergeParam(nested, sub.name, paramValue(sub));
    }
    return nested;
  }
  return undefined;
}

function mergeParam(target: Record<string, unknown>, name: string, value: unknown): void {
  if (value === undefined) return;
  if (!(name in target)) {
    target[name] = value;
    return;
  }
  const existing = target[name];
  if (Array.isArray(existing)) {
    existing.push(value);
  } else {
    target[name] = [existing, value];
  }
}

function mapBundle(raw: unknown): DecodedFirebaseBundle {
  const b = raw as {
    app_id?: string;
    app_version?: string;
    app_instance_id?: string;
    firebase_instance_id?: string;
    platform?: string;
    device_model?: string;
    operating_system_version?: string;
    user_default_language?: string;
    upload_timestamp_millis?: LongLike;
    first_open_timestamp_micros?: LongLike;
    event?: Array<{ name?: string; timestamp_millis?: LongLike; param?: RawParam[] }>;
    user_property?: RawParam[];
    event_sequence_property?: RawSequenceProperty[];
  };

  const events: DecodedFirebaseEvent[] = (b.event ?? []).map((e) => {
    const params: Record<string, unknown> = {};
    for (const p of e.param ?? []) {
      if (!p.name) continue;
      // A named param that carried no value field still gets surfaced as null
      // so the key is visible in the UI/CSV (instead of silently disappearing).
      const v = paramValue(p);
      mergeParam(params, p.name, v === undefined ? null : v);
    }
    return {
      name: e.name ?? "(unnamed)",
      timestampMillis: toNumber(e.timestamp_millis ?? 0),
      params
    };
  });

  const userProperties: Record<string, unknown> = {};
  for (const up of b.user_property ?? []) {
    if (!up.name) continue;
    const v = paramValue(up);
    mergeParam(userProperties, up.name, v === undefined ? null : v);
  }

  const sequenceProperties: SequenceProperty[] = (b.event_sequence_property ?? []).map((sp) => ({
    id: sp.id ?? 0,
    sessionCount: sp.distribution?.session_count,
    lifetimeCount: sp.distribution?.lifetime_count,
    samples: (sp.distribution?.sample ?? []).map((s) => ({
      sampleIndex: s.sample_index ?? 0,
      sampleValues: (s.sample_value ?? []).map(toNumber)
    })),
    flag: sp.flag
  }));

  return {
    appId: b.app_id,
    appVersion: b.app_version,
    appInstanceId: b.app_instance_id,
    firebaseInstanceId: b.firebase_instance_id,
    platform: b.platform,
    deviceModel: b.device_model,
    osVersion: b.operating_system_version,
    language: b.user_default_language,
    uploadTimestampMillis: b.upload_timestamp_millis !== undefined ? toNumber(b.upload_timestamp_millis) : undefined,
    firstOpenTimestampMicros: b.first_open_timestamp_micros !== undefined ? toNumber(b.first_open_timestamp_micros) : undefined,
    events,
    userProperties,
    sequenceProperties
  };
}

function toNumber(v: number | { toNumber(): number }): number {
  if (typeof v === "number") return v;
  if (v && typeof (v as { toNumber: () => number }).toNumber === "function") {
    return (v as { toNumber: () => number }).toNumber();
  }
  return 0;
}
