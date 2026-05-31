import { layout } from "./styles.js";
import type { LicenseInfo } from "../../license/license-manager.js";
import { tierLabel } from "../../license/license-manager.js";

const TIERS = [
  {
    id: "free" as const,
    name: "Free",
    price: "—",
    headline: "Unlimited live debug, every supported vendor",
    perks: [
      "Live event stream (Firebase, GA4, Adjust, Facebook, AppsFlyer, TikTok)",
      "Grouped parameter inspector (Ecommerce / User / Device / SDK Internals)",
      "Item-array detail cards",
      "Filter, pause, audio chime",
      "Capture-all debug mode for SDK host discovery"
    ]
  },
  {
    id: "pro" as const,
    name: "Pro",
    price: "Coming soon",
    headline: "Everything in Free plus export to your data stack",
    perks: [
      "Export sample CSV (1 row per unique event, items[] summarized)",
      "Export raw normalized event JSON",
      "Export auto-generated expectations YAML",
      "Run report HTML + JSON exports",
      "Priority bug fixes / SDK additions"
    ]
  },
  {
    id: "ai" as const,
    name: "AI",
    price: "Coming soon",
    headline: "Pro plus AI-powered spec verification",
    perks: [
      "Upload your event documentation (CSV / Excel / Notion export)",
      "AI compares captured stream against your spec",
      "Tells you exactly which event missed, fired wrong, or has bad params",
      "Suggested expectation YAML auto-generated from your spec",
      "Multi-run drift detection (what changed between two test runs)"
    ]
  }
];

export function renderLicense(info: LicenseInfo, params: URLSearchParams): string {
  const flash = params.get("ok") === "1"
    ? `<div class="pill" style="background:rgba(52,211,153,0.12); border:1px solid rgba(52,211,153,0.4); color:#6ee7b7; padding:10px 16px; border-radius:6px; margin-bottom:16px;">License saved — restart not required, take effect immediately.</div>`
    : params.get("err")
      ? `<div class="pill" style="background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.4); color:#fca5a5; padding:10px 16px; border-radius:6px; margin-bottom:16px;">${escapeHtml(params.get("err") ?? "Unknown error")}</div>`
      : "";

  const cards = TIERS.map((t) => {
    const isActive = info.tier === t.id;
    return `
      <div class="license-card ${isActive ? "active" : ""}" data-tier="${t.id}">
        <div class="license-card-head">
          <span class="license-tier-name">${t.name}</span>
          ${isActive ? `<span class="license-active-badge">Current</span>` : `<span class="license-price">${t.price}</span>`}
        </div>
        <div class="license-headline">${escapeHtml(t.headline)}</div>
        <ul class="license-perks">
          ${t.perks.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
        </ul>
      </div>
    `;
  }).join("");

  const body = `
    <style>
      .license-grid { display:grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap:14px; margin-bottom:24px; }
      @media (max-width: 900px) { .license-grid { grid-template-columns: 1fr; } }
      .license-card { background:var(--bg-card); border:1px solid var(--border-color); border-radius:10px; padding:18px; display:flex; flex-direction:column; }
      .license-card.active { border-color: rgba(52,211,153,0.5); box-shadow: 0 0 0 1px rgba(52,211,153,0.2) inset; }
      .license-card-head { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }
      .license-tier-name { font-size:16px; font-weight:700; color:#fff; }
      .license-price { color:var(--text-muted); font-size:12px; }
      .license-active-badge { background:rgba(52,211,153,0.15); color:#6ee7b7; padding:2px 8px; border-radius:10px; font-size:10px; font-weight:600; text-transform:uppercase; }
      .license-headline { color:var(--text-muted); font-size:13px; margin-bottom:14px; line-height:1.5; }
      .license-perks { list-style:none; padding:0; margin:0; }
      .license-perks li { font-size:12px; color:#e5e7eb; padding:4px 0; padding-left:18px; position:relative; line-height:1.5; }
      .license-perks li::before { content:"✓"; position:absolute; left:0; color:#6ee7b7; font-weight:700; }
      .license-form { background:var(--bg-card); border:1px solid var(--border-color); border-radius:8px; padding:18px; }
      .license-form .kv { display:grid; grid-template-columns: 140px 1fr; gap:10px 16px; align-items:center; }
      .license-form input { width:100%; }
      .license-status { font-family:'JetBrains Mono', monospace; font-size:11px; color:var(--text-muted); }
    </style>
    <h2 style="margin:0 0 6px; font-size:18px;">License & tiers</h2>
    <p style="color:var(--text-muted); font-size:13px; margin:0 0 18px;">Pick a tier to see what's included. Pro and AI tiers are not yet on sale — for now you can manually unlock them with a key (testing / pilot users only).</p>
    ${flash}
    <div class="license-grid">${cards}</div>

    <div class="license-form">
      <h3 style="margin:0 0 12px; font-size:13px;">Current license</h3>
      <div class="kv" style="margin-bottom:18px;">
        <div>Tier</div><div><strong style="color:#fff;">${tierLabel(info.tier)}</strong> <span class="license-status">(source: ${info.source})</span></div>
        <div>Email</div><div class="license-status">${escapeHtml(info.email ?? "—")}</div>
        <div>Key</div><div class="license-status">${escapeHtml(info.key ? info.key.slice(0, 8) + "…" : "—")}</div>
        <div>Issued</div><div class="license-status">${escapeHtml(info.issuedAt ?? "—")}</div>
      </div>

      <form method="POST" action="/api/license" enctype="application/x-www-form-urlencoded">
        <div class="kv">
          <div><label for="lic-email">Email</label></div>
          <div><input id="lic-email" name="email" type="email" placeholder="you@example.com" value="${escapeHtml(info.email ?? "")}" /></div>
          <div><label for="lic-tier">Tier</label></div>
          <div>
            <select id="lic-tier" name="tier" style="width:100%; padding:8px; background:#18181b; color:#fff; border:1px solid var(--border-color); border-radius:6px;">
              <option value="free" ${info.tier === "free" ? "selected" : ""}>Free — live debug</option>
              <option value="pro" ${info.tier === "pro" ? "selected" : ""}>Pro — + CSV / JSON export</option>
              <option value="ai" ${info.tier === "ai" ? "selected" : ""}>AI — + spec doc comparison</option>
            </select>
          </div>
          <div><label for="lic-key">Key (optional)</label></div>
          <div><input id="lic-key" name="key" type="text" placeholder="paste your license key" value="${escapeHtml(info.key ?? "")}" /></div>
        </div>
        <div style="display:flex; gap:8px; margin-top:14px;">
          <button class="btn" type="submit">Save license</button>
          <button class="btn secondary" type="submit" formaction="/api/license/clear">Reset to Free</button>
        </div>
        <p style="color:var(--text-muted); font-size:11px; margin-top:10px;">Stored at: <code>~/.analytics-test/license.json</code></p>
      </form>
    </div>
  `;
  return layout("License", body, { wide: false, activeNav: "license" });
}

function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
