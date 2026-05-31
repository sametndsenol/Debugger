import type { NormalizedEvent } from "../../normalizers/normalized-event.js";

/**
 * Builds a "one sample row per unique event scenario" CSV. Columns:
 *   vendor, event, screen, wire_event, receivedAt, host, path, user_id,
 *   advertising_id, pseudo_id, platform, revenue_value, revenue_currency,
 *   items_count, items_summary, <union of every parameter key seen>.
 *
 * Sampling key: for Firebase/GA4 the same event name fires on many screens
 * (e.g. `select_item` on Home vs. Category vs. Search), and each of those is
 * a distinct scenario the data person needs to eyeball. So we dedupe on
 * `vendor::event::screen` for those vendors and on `vendor::event` for the
 * rest. For each key we keep the MOST RECENT event as the sample (the
 * rolling buffer is newest-first when filtered, so we keep the first one we
 * see for each key).
 *
 * Per-cell rules:
 *   - Arrays of objects → compact JSON, but `items[]` gets a friendlier
 *     `items_summary` column too (item_id × quantity, comma-joined).
 *   - Nested objects → JSON.stringify.
 *   - Long blobs (>8000 chars) get truncated with `…[truncated N chars]`
 *     so Excel doesn't choke on a single cell larger than its 32KB limit.
 *
 * Excel reads this CSV out of the box. UTF-8 BOM is prepended so Turkish
 * characters in event params render correctly without a manual encoding
 * change.
 */
export function buildSampleCsv(events: NormalizedEvent[]): string {
  // events come in newest-first; keep the first occurrence of each name.
  const samples = new Map<string, NormalizedEvent>();
  const allParamKeys = new Set<string>();
  for (const evt of events) {
    const screen = screenOf(evt);
    const usesScreen = evt.vendor === "firebase" || evt.vendor === "ga4";
    const key = usesScreen ? `${evt.vendor}::${evt.event}::${screen}` : `${evt.vendor}::${evt.event}`;
    if (!samples.has(key)) samples.set(key, evt);
    for (const k of Object.keys(evt.params ?? {})) allParamKeys.add(k);
  }

  const paramCols = [...allParamKeys].sort();
  const headers = [
    "vendor",
    "event",
    "screen",
    "wire_event",
    "receivedAt",
    "host",
    "path",
    "user_id",
    "advertising_id",
    "pseudo_id",
    "platform",
    "revenue_value",
    "revenue_currency",
    "items_count",
    "items_summary",
    ...paramCols
  ];

  const lines: string[] = [headers.map(csvEscape).join(",")];
  const sorted = [...samples.values()].sort((a, b) => {
    if (a.vendor !== b.vendor) return a.vendor.localeCompare(b.vendor);
    if (a.event !== b.event) return a.event.localeCompare(b.event);
    return screenOf(a).localeCompare(screenOf(b));
  });

  for (const evt of sorted) {
    const items = Array.isArray(evt.params?.items) ? (evt.params.items as Array<Record<string, unknown>>) : null;
    const row = [
      evt.vendor,
      evt.event,
      screenOf(evt),
      typeof evt.params?._wire_event === "string" ? (evt.params._wire_event as string) : "",
      evt.receivedAt,
      evt.raw?.host ?? "",
      evt.raw?.path ?? "",
      evt.user?.id ?? "",
      evt.user?.advertisingId ?? "",
      evt.user?.pseudoId ?? "",
      evt.device?.platform ?? "",
      evt.revenue?.value != null ? String(evt.revenue.value) : "",
      evt.revenue?.currency ?? "",
      items ? String(items.length) : "",
      items ? summarizeItems(items) : "",
      ...paramCols.map((k) => formatCell(evt.params?.[k]))
    ];
    lines.push(row.map(csvEscape).join(","));
  }

  // UTF-8 BOM so Excel auto-detects encoding (Turkish chars render right).
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/**
 * Best-effort current-screen name for an event. Firebase/GA4 carry it under
 * a handful of param names depending on SDK + transport (`firebase_screen`
 * on auto screen_view, `screen_name` on manual logging, `_sn` in the raw
 * wire form). Empty string when unknown so it groups cleanly.
 */
function screenOf(evt: NormalizedEvent): string {
  const p = evt.params ?? {};
  const candidate =
    p.screen_name ??
    p.firebase_screen ??
    p.firebase_screen_class ??
    p.screen_class ??
    p._sn ??
    p._sc;
  return typeof candidate === "string" || typeof candidate === "number" ? String(candidate) : "";
}

const MAX_CELL_LENGTH = 8000;

function formatCell(v: unknown): string {
  if (v == null) return "";
  let out: string;
  if (typeof v === "object") {
    try {
      out = JSON.stringify(v);
    } catch {
      out = String(v);
    }
  } else {
    out = String(v);
  }
  if (out.length > MAX_CELL_LENGTH) {
    const dropped = out.length - MAX_CELL_LENGTH;
    out = out.slice(0, MAX_CELL_LENGTH) + `…[truncated ${dropped} chars]`;
  }
  return out;
}

function summarizeItems(items: Array<Record<string, unknown>>): string {
  // Compact "item_id×quantity, item_id×quantity" view. Helps the data
  // person eyeball that the right item ids fired without parsing JSON.
  const parts = items.slice(0, 10).map((it) => {
    const id = it && (it.item_id ?? it.id ?? it.product_id);
    const qty = it && it.quantity;
    if (id !== undefined && qty !== undefined) return `${String(id)}×${String(qty)}`;
    if (id !== undefined) return String(id);
    return "(unnamed item)";
  });
  if (items.length > 10) parts.push(`…+${items.length - 10} more`);
  return parts.join(", ");
}

function csvEscape(v: string): string {
  if (v === "") return "";
  if (/[",\r\n]/.test(v)) {
    return `"${v.replace(/"/g, '""')}"`;
  }
  return v;
}
