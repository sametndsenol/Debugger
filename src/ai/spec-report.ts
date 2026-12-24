import type { CanonicalSpec, SpecEvent } from "./canonical-spec.js";
import type { NormalizedEvent } from "../normalizers/normalized-event.js";
import { evaluateSpec, type FailedCheck, type SpecEventResult } from "./spec-validator.js";

/**
 * Phase 3 artifacts built from a verification run (spec ↔ captured events):
 *  - buildSpecCsv: the "fixed" CSV — one row per captured occurrence, and per
 *    items[] element when the event is item-scoped, with the spec'd param keys
 *    as columns + a status / failed_checks column. (The old human CSV collapsed
 *    items to id×qty and kept one sample — useless for item-level specs.)
 *  - buildSpecReportHtml: a single self-contained HTML file (no CDN) the tester
 *    can hand to a developer — per spec-event pass/fail, every occurrence/item,
 *    the failing checks, and the raw captured payload as evidence.
 */

type Ctx = {
  spec: CanonicalSpec;
  byId: Map<string, NormalizedEvent>;
  specByKey: Map<string, SpecEvent>;
  results: SpecEventResult[];
};

function buildCtx(spec: CanonicalSpec, events: NormalizedEvent[]): Ctx {
  const evaluation = evaluateSpec(spec, events);
  const byId = new Map(events.map((e) => [e.id, e]));
  const specByKey = new Map(spec.events.map((e) => [resultKey(e.event, e.vendor), e]));
  return { spec, byId, specByKey, results: evaluation.results };
}

function resultKey(event: string, vendor?: string): string {
  return `${vendor ?? "*"}::${event}`;
}

function specHasItems(ev: SpecEvent): boolean {
  return ev.params.some((p) => p.scope === "item") || ev.rules.some((r) => r.scope === "item");
}

function scopeOfKey(ev: SpecEvent, key: string): "event" | "item" {
  const p = ev.params.find((x) => x.key === key);
  return p?.scope ?? "event";
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export function buildSpecCsv(spec: CanonicalSpec, events: NormalizedEvent[]): string {
  const ctx = buildCtx(spec, events);

  // Columns = base + every spec'd param key (in spec encounter order, deduped).
  const paramKeys: string[] = [];
  const seen = new Set<string>();
  for (const ev of spec.events) {
    for (const p of ev.params) {
      if (!seen.has(p.key)) {
        seen.add(p.key);
        paramKeys.push(p.key);
      }
    }
  }
  const headers = ["event", "vendor", "received_at", "item_index", "status", "failed_checks", ...paramKeys];
  const lines: string[] = [headers.map(csvEscape).join(",")];

  for (const r of ctx.results) {
    const specEv = ctx.specByKey.get(resultKey(r.event, r.vendor));
    if (r.status === "missing" || r.occurrences.length === 0) {
      const row = [r.event, r.vendor ?? "", "", "", "missing", "event never received", ...paramKeys.map(() => "")];
      lines.push(row.map(csvEscape).join(","));
      continue;
    }
    for (const occ of r.occurrences) {
      const evt = ctx.byId.get(occ.eventId);
      const eventParams = (evt?.params ?? {}) as Record<string, unknown>;
      const hasItems = specEv ? specHasItems(specEv) : false;
      const items = Array.isArray(eventParams.items) ? (eventParams.items as Array<Record<string, unknown>>) : [];

      if (hasItems && items.length > 0) {
        items.forEach((item, j) => {
          lines.push(buildCsvRow(ctx, r, specEv!, occ.failedChecks, eventParams, item, j, paramKeys, occ.receivedAt));
        });
      } else {
        lines.push(buildCsvRow(ctx, r, specEv, occ.failedChecks, eventParams, null, null, paramKeys, occ.receivedAt));
      }
    }
  }

  // UTF-8 BOM so Excel renders Turkish characters without manual encoding.
  return "﻿" + lines.join("\r\n") + "\r\n";
}

function buildCsvRow(
  ctx: Ctx,
  r: SpecEventResult,
  specEv: SpecEvent | undefined,
  allChecks: FailedCheck[],
  eventParams: Record<string, unknown>,
  item: Record<string, unknown> | null,
  itemIndex: number | null,
  paramKeys: string[],
  receivedAt: string
): string {
  // Checks relevant to THIS row: event-scope checks land on the event-only row
  // or the first item row (avoid repeating on every item); item-scope checks
  // land on their own item row.
  const rowChecks = allChecks.filter((c) => {
    if (c.scope === "event") return itemIndex === null || itemIndex === 0;
    // No item rows (items[] missing) or a check without an index: keep it visible.
    return itemIndex === null || c.itemIndex === itemIndex || (c.itemIndex === undefined && itemIndex === 0);
  });
  const status = rowChecks.length === 0 ? "pass" : "fail";
  const failed = rowChecks.map((c) => `${c.scope === "item" && c.itemIndex !== undefined ? "item." : ""}${c.key}: ${c.message}`).join(" | ");

  const values = paramKeys.map((key) => {
    const scope = specEv ? scopeOfKey(specEv, key) : "event";
    const v = scope === "item" && item ? item[key] : eventParams[key];
    return formatCell(v);
  });

  return [r.event, r.vendor ?? "", receivedAt, itemIndex === null ? "" : String(itemIndex), status, failed, ...values]
    .map(csvEscape)
    .join(",");
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

export function buildSpecReportHtml(spec: CanonicalSpec, events: NormalizedEvent[]): string {
  const ctx = buildCtx(spec, events);
  const passed = ctx.results.filter((r) => r.status === "pass").length;
  const failed = ctx.results.filter((r) => r.status === "fail").length;
  const missing = ctx.results.filter((r) => r.status === "missing").length;
  const fired = ctx.results.filter((r) => r.firedCount > 0).length;
  const now = new Date().toISOString();

  const sections = ctx.results.map((r) => renderEventSection(ctx, r)).join("");

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Analytics Spec Report${spec.app ? " — " + esc(spec.app) : ""}</title>
<style>
  :root { color-scheme: dark; }
  body { background:#0b0e14; color:#e5e7eb; font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif; margin:0; padding:24px; }
  h1 { font-size:20px; margin:0 0 4px; } h2 { font-size:15px; margin:22px 0 8px; }
  .muted { color:#9ca3af; } code { font-family:'JetBrains Mono',Consolas,monospace; }
  .summary { display:flex; gap:18px; flex-wrap:wrap; margin:14px 0 8px; font-weight:600; }
  .pill { padding:2px 10px; border-radius:99px; font-size:12px; }
  .pill.pass { background:rgba(52,211,153,.15); color:#6ee7b7; }
  .pill.fail { background:rgba(248,113,113,.15); color:#fca5a5; }
  .pill.miss { background:rgba(148,163,184,.15); color:#cbd5e1; }
  .ev { border:1px solid #1f2937; border-radius:10px; margin-bottom:12px; overflow:hidden; }
  .ev-head { display:flex; align-items:center; gap:10px; padding:10px 14px; background:#11151d; }
  .ev-head b { font-size:15px; }
  .occ { border-top:1px solid #1f2937; padding:10px 14px; }
  .occ.fail { background:rgba(248,113,113,.04); }
  .checks { margin:6px 0 0; padding-left:18px; color:#fca5a5; font-size:13px; }
  details { margin-top:8px; } summary { cursor:pointer; color:#93c5fd; font-size:12px; }
  pre { background:#11151d; border:1px solid #1f2937; border-radius:8px; padding:10px; overflow:auto; font-size:11px; max-height:300px; }
  table { border-collapse:collapse; width:100%; font-size:12px; margin-top:6px; }
  td,th { border:1px solid #1f2937; padding:5px 8px; text-align:left; vertical-align:top; }
  th { color:#9ca3af; font-weight:600; }
</style></head>
<body>
  <h1>Analytics Spec Report${spec.app ? " · " + esc(spec.app) : ""}</h1>
  <div class="muted">Generated: ${esc(now)} · ${ctx.results.length} event types · ${fired} received</div>
  <div class="summary">
    <span class="pill pass">${passed} passed</span>
    <span class="pill fail">${failed} failed</span>
    <span class="pill miss">${missing} missing</span>
  </div>
  ${spec.notes ? `<p class="muted">${esc(spec.notes)}</p>` : ""}
  ${sections}
</body></html>`;
}

function renderEventSection(ctx: Ctx, r: SpecEventResult): string {
  const badge = r.status === "pass" ? `<span class="pill pass">passed</span>`
    : r.status === "fail" ? `<span class="pill fail">failed</span>`
      : `<span class="pill miss">missing</span>`;

  if (r.status === "missing") {
    return `<div class="ev"><div class="ev-head"><b>${esc(r.event)}</b>${vendorTag(r.vendor)}${badge}
      <span class="muted">— this event was never captured</span></div></div>`;
  }

  const occ = r.occurrences.map((o, i) => {
    const evt = ctx.byId.get(o.eventId);
    const checks = o.failedChecks.length
      ? `<ul class="checks">${o.failedChecks.map((c) => `<li>${c.scope === "item" && c.itemIndex !== undefined ? `item[${c.itemIndex}].` : ""}${esc(c.key)} — ${esc(c.message)}</li>`).join("")}</ul>`
      : `<div class="muted" style="font-size:12px;">all checks passed</div>`;
    const payload = evt ? `<details><summary>raw payload (evidence)</summary><pre>${esc(safeJson(evt.params))}</pre></details>` : "";
    return `<div class="occ ${o.status}">
      <div><b style="color:${o.status === "pass" ? "#6ee7b7" : "#fca5a5"}">#${i + 1} ${o.status === "pass" ? "✓" : "✗"}</b>
      <span class="muted">${esc(o.receivedAt)}</span></div>
      ${checks}${payload}</div>`;
  }).join("");

  return `<div class="ev"><div class="ev-head"><b>${esc(r.event)}</b>${vendorTag(r.vendor)}${badge}
    <span class="muted">received ${r.firedCount}×</span></div>${occ}</div>`;
}

function vendorTag(v?: string): string {
  return v ? `<code class="muted">${esc(v)}</code>` : "";
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const MAX_CELL = 8000;

function formatCell(v: unknown): string {
  if (v == null) return "";
  let out = typeof v === "object" ? safeJson(v) : String(v);
  if (out.length > MAX_CELL) out = out.slice(0, MAX_CELL) + `…[+${out.length - MAX_CELL}]`;
  return out;
}

function csvEscape(v: string): string {
  if (v === "") return "";
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
