import type { CanonicalSpec, SpecEvent, SpecParam, SpecRule, ParamType } from "./canonical-spec.js";
import type { NormalizedEvent } from "../normalizers/normalized-event.js";

/**
 * Deterministic comparison engine: canonical spec ↔ captured events.
 *
 * This runs entirely locally (no AI, no cost) and is the workhorse — it judges
 * every captured occurrence, not one sample. Per the real case-doc reality:
 *  - never equality-match a value unless the param is `match:"fixed"`,
 *  - `scope:"item"` params/rules apply to EACH element of the event's items[],
 *  - rules encode semantics (price <= item_initial_price, placeholder leak…).
 */

export type FailedCheck = {
  scope: "event" | "item";
  itemIndex?: number;
  key: string;
  rule: string;
  message: string;
};

export type OccurrenceResult = {
  /** id of the captured event this occurrence came from (for report payloads). */
  eventId: string;
  receivedAt: string;
  status: "pass" | "fail";
  failedChecks: FailedCheck[];
};

export type SpecEventResult = {
  event: string;
  vendor?: string;
  status: "pass" | "fail" | "missing";
  firedCount: number;
  occurrences: OccurrenceResult[];
};

export type SpecEvaluation = {
  results: SpecEventResult[];
  coverage: { specced: number; fired: number };
  totals: { passed: number; failed: number; missing: number };
};

export function evaluateSpec(spec: CanonicalSpec, events: NormalizedEvent[]): SpecEvaluation {
  const results = spec.events.map((ev) => evaluateEvent(ev, events));
  const coverage = { specced: results.length, fired: results.filter((r) => r.firedCount > 0).length };
  const totals = {
    passed: results.filter((r) => r.status === "pass").length,
    failed: results.filter((r) => r.status === "fail").length,
    missing: results.filter((r) => r.status === "missing").length
  };
  return { results, coverage, totals };
}

function evaluateEvent(ev: SpecEvent, events: NormalizedEvent[]): SpecEventResult {
  const candidates = events.filter(
    (e) => e.event === ev.event && (ev.vendor ? e.vendor === ev.vendor : true)
  );

  if (candidates.length === 0) {
    return { event: ev.event, vendor: ev.vendor, status: "missing", firedCount: 0, occurrences: [] };
  }

  const eventParams = ev.params.filter((p) => p.scope === "event");
  const itemParams = ev.params.filter((p) => p.scope === "item");
  const eventRules = ev.rules.filter((r) => r.scope === "event");
  const itemRules = ev.rules.filter((r) => r.scope === "item");

  const occurrences: OccurrenceResult[] = candidates.map((evt) => {
    const params = (evt.params ?? {}) as Record<string, unknown>;
    const failed: FailedCheck[] = [];

    failed.push(...checkParams(params, eventParams, "event"));
    failed.push(...checkRules(params, eventRules, "event"));

    if (itemParams.length > 0 || itemRules.length > 0) {
      const items = params.items;
      if (!Array.isArray(items) || items.length === 0) {
        failed.push({ scope: "item", key: "items", rule: "required", message: "items[] missing or empty" });
      } else {
        items.forEach((it, j) => {
          const item = (it ?? {}) as Record<string, unknown>;
          if (typeof it !== "object" || it === null) {
            failed.push({ scope: "item", itemIndex: j, key: "items", rule: "type", message: `items[${j}] is not an object` });
            return;
          }
          failed.push(...checkParams(item, itemParams, "item", j));
          failed.push(...checkRules(item, itemRules, "item", j));
        });
      }
    }

    return { eventId: evt.id, receivedAt: evt.receivedAt, status: failed.length === 0 ? "pass" : "fail", failedChecks: failed };
  });

  const anyFail = occurrences.some((o) => o.status === "fail");
  return {
    event: ev.event,
    vendor: ev.vendor,
    status: anyFail ? "fail" : "pass",
    firedCount: candidates.length,
    occurrences
  };
}

function checkParams(
  target: Record<string, unknown>,
  params: SpecParam[],
  scope: "event" | "item",
  itemIndex?: number
): FailedCheck[] {
  const out: FailedCheck[] = [];
  for (const p of params) {
    const present = p.key in target && target[p.key] !== undefined && target[p.key] !== null;
    if (!present) {
      if (p.required) {
        out.push({ scope, itemIndex, key: p.key, rule: "required", message: `${p.key} is missing` });
      }
      continue;
    }
    const value = target[p.key];
    if (p.type && !typeOk(value, p.type)) {
      out.push({ scope, itemIndex, key: p.key, rule: "type", message: `${p.key} should be ${p.type} (got: ${describe(value)})` });
    }
    if (p.match === "fixed" && p.equals !== undefined && value !== p.equals) {
      out.push({ scope, itemIndex, key: p.key, rule: "equals", message: `expected ${p.key} = ${String(p.equals)} (got: ${describe(value)})` });
    }
  }
  return out;
}

function checkRules(
  target: Record<string, unknown>,
  rules: SpecRule[],
  scope: "event" | "item",
  itemIndex?: number
): FailedCheck[] {
  const out: FailedCheck[] = [];
  for (const r of rules) {
    const left = target[r.left];
    const rightVal = r.rightKind === "param" && typeof r.right === "string" ? target[r.right] : r.right;

    if (r.op === "nonEmpty") {
      if (left === undefined || left === null || String(left).trim() === "") {
        out.push({ scope, itemIndex, key: r.left, rule: "nonEmpty", message: r.note ?? `${r.left} must not be empty` });
      }
      continue;
    }

    // For the rest, a missing left is already covered by the required check;
    // skip to avoid duplicate noise.
    if (left === undefined || left === null) continue;

    let violated = false;
    switch (r.op) {
      case "lte": violated = num(left) > num(rightVal); break;
      case "gte": violated = num(left) < num(rightVal); break;
      case "lt": violated = num(left) >= num(rightVal); break;
      case "gt": violated = num(left) <= num(rightVal); break;
      case "eq": violated = left !== rightVal; break;
      case "ne": violated = String(left) === String(rightVal); break;
      case "matches":
        violated = typeof rightVal === "string" ? !safeRegex(rightVal).test(String(left)) : false;
        break;
    }
    if (violated) {
      out.push({
        scope,
        itemIndex,
        key: r.left,
        rule: r.op,
        message: r.note ?? defaultRuleMessage(r, left, rightVal)
      });
    }
  }
  return out;
}

function typeOk(value: unknown, type: ParamType): boolean {
  switch (type) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && !Number.isNaN(value);
    case "integer": return typeof value === "number" && Number.isInteger(value);
    case "boolean": return typeof value === "boolean";
    case "array": return Array.isArray(value);
    case "object": return typeof value === "object" && value !== null && !Array.isArray(value);
    case "url": return typeof value === "string" && /^https?:\/\//i.test(value);
  }
}

function num(v: unknown): number {
  return typeof v === "number" ? v : Number(v);
}

function describe(v: unknown): string {
  if (typeof v === "string") return `"${v.length > 40 ? v.slice(0, 40) + "…" : v}"`;
  if (v === null) return "null";
  if (Array.isArray(v)) return `array(${v.length})`;
  if (typeof v === "object") return "object";
  return String(v);
}

function defaultRuleMessage(r: SpecRule, left: unknown, right: unknown): string {
  const words: Record<string, string> = { lt: "<", lte: "≤", gt: ">", gte: "≥", eq: "=", ne: "≠" };
  if (r.op === "matches") return `${r.left} (${describe(left)}) must match ${describe(right)}`;
  return `${r.left} (${describe(left)}) must be ${words[r.op] ?? r.op} ${describe(right)}`;
}

function safeRegex(pattern: string): RegExp {
  try {
    return new RegExp(pattern);
  } catch {
    return /$a^/; // never matches
  }
}
