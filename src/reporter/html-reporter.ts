import { writeText } from "../utils/fs.js";
import type { RunReport } from "./report-types.js";

export async function writeHtmlReport(path: string, report: RunReport): Promise<void> {
  await writeText(path, renderHtml(report));
}

function highlightJsonHtml(jsonObj: any): string {
  const jsonStr = JSON.stringify(jsonObj, null, 2);
  return jsonStr.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g, function (match) {
    let cls = 'hl-number';
    if (/^"/.test(match)) {
      if (/:$/.test(match)) {
        cls = 'hl-key';
        return '<span class="' + cls + '">' + escape(match.replace(/:$/, '')) + '</span>:';
      } else {
        cls = 'hl-string';
      }
    } else if (/true|false/.test(match)) {
      cls = 'hl-boolean';
    } else if (/null/.test(match)) {
      cls = 'hl-null';
    }
    return '<span class="' + cls + '">' + escape(match) + '</span>';
  });
}

function renderHtml(report: RunReport): string {
  const escaped = JSON.stringify(report).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

  const totalTests = report.summary.passed + report.summary.failed;
  const pct = totalTests > 0 ? Math.round((report.summary.passed / totalTests) * 100) : (report.status === "passed" ? 100 : 0);
  const strokeDash = 2 * Math.PI * 40;
  const offset = strokeDash - (pct / 100) * strokeDash;
  const statusGlow = report.status === "passed" ? "rgba(16, 185, 129, 0.2)" : "rgba(239, 68, 68, 0.2)";
  const statusClass = report.status === "passed" ? "ok" : "fail";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Analytics Test Report: ${escape(report.runId)}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap');

    :root {
      color-scheme: dark;
      --bg-main: #09090b;
      --bg-card: #18181b;
      --border-color: rgba(255, 255, 255, 0.08);
      --border-hover: rgba(255, 255, 255, 0.16);
      --primary: #3b82f6;
      --text-main: #f4f4f5;
      --text-muted: #a1a1aa;
      --text-code: #e4e4e7;
      --bg-code: #09090b;
    }

    * { box-sizing: border-box; }
    
    html, body {
      background: var(--bg-main);
      color: var(--text-main);
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      margin: 0;
      padding: 32px 24px;
      min-height: 100vh;
    }

    .card {
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 24px;
      margin-bottom: 20px;
      transition: border-color 0.15s ease;
    }

    .card:hover {
      border-color: var(--border-hover);
    }

    .card h3 {
      margin: 0 0 16px;
      font-size: 14px;
      font-weight: 600;
      color: #fff;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      border: 1px solid transparent;
    }
    
    .pill.ok {
      background: rgba(16, 185, 129, 0.1);
      color: #10b981;
      border-color: rgba(16, 185, 129, 0.2);
    }
    
    .pill.fail {
      background: rgba(239, 68, 68, 0.1);
      color: #ef4444;
      border-color: rgba(239, 68, 68, 0.2);
    }
    
    .pill.warn {
      background: rgba(245, 158, 11, 0.1);
      color: #f59e0b;
      border-color: rgba(245, 158, 11, 0.2);
    }

    .pill.idle {
      background: rgba(107, 114, 128, 0.15);
      color: #9ca3af;
      border-color: rgba(107, 114, 128, 0.25);
    }

    /* macOS Terminal Emulator UI */
    .terminal-window {
      background: #18181b;
      border: 1px solid var(--border-color);
      border-radius: 8px;
      overflow: hidden;
      margin: 14px 0;
    }

    .terminal-header {
      background: #09090b;
      border-bottom: 1px solid var(--border-color);
      padding: 8px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .terminal-dots {
      display: flex;
      gap: 5px;
    }

    .terminal-dot {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: #3f3f46;
    }

    .terminal-title {
      font-size: 11px;
      font-family: 'JetBrains Mono', monospace;
      color: var(--text-muted);
    }

    .terminal-body {
      padding: 16px;
      margin: 0;
      max-height: 400px;
      overflow-y: auto;
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      line-height: 1.6;
      color: var(--text-code);
      background: #09090b;
      white-space: pre-wrap;
      word-break: break-all;
    }

    /* Grid Layouts */
    .grid { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 16px; margin-bottom: 20px; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
    @media (max-width: 768px) {
      .grid { grid-template-columns: 1fr; }
      .grid2 { grid-template-columns: 1fr; }
    }

    .stat {
      background: rgba(255, 255, 255, 0.02);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 16px;
    }
    .stat .label { font-size: 11px; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .stat .value { font-size: 20px; font-weight: 600; margin-top: 4px; font-family: 'JetBrains Mono', monospace; }

    .pass-text { color: #10b981; }
    .fail-text { color: #ef4444; }
    .warn-text { color: #f59e0b; }

    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.04); font-size: 13px; vertical-align: top; }
    th { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-muted); font-weight: 600; background: rgba(255, 255, 255, 0.01); }
    tr:hover td { background: rgba(255,255,255,0.01); }
    
    code, pre { font-family: 'JetBrains Mono', monospace; font-size: 12px; }
    pre { background: #09090b; color: var(--text-code); padding: 12px; border-radius: 6px; border: 1px solid var(--border-color); overflow: auto; }
    
    details { margin-top: 4px; }
    summary { cursor: pointer; color: var(--primary); font-weight: 500; outline: none; margin-bottom: 6px; user-select: none; }
    summary:hover { color: #fff; }

    /* Vendor tags */
    .evt-vendor { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.02em; }
    .evt-vendor.v-firebase { background: rgba(245, 158, 11, 0.12); color: #fb923c; border: 1px solid rgba(245, 158, 11, 0.25); }
    .evt-vendor.v-ga4 { background: rgba(59, 130, 246, 0.12); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.25); }
    .evt-vendor.v-adjust { background: rgba(139, 92, 246, 0.12); color: #a78bfa; border: 1px solid rgba(139, 92, 246, 0.25); }
    .evt-vendor.v-appsflyer { background: rgba(236, 72, 153, 0.12); color: #f472b6; border: 1px solid rgba(236, 72, 153, 0.25); }
    .evt-vendor.v-facebook { background: rgba(37, 99, 235, 0.12); color: #60a5fa; border: 1px solid rgba(37, 99, 235, 0.25); }
    .evt-vendor.v-tiktok { background: rgba(0, 242, 234, 0.12); color: #00f2ea; border: 1px solid rgba(0, 242, 234, 0.25); }
    .evt-vendor.v-unknown { background: rgba(107, 114, 128, 0.12); color: #9ca3af; border: 1px solid rgba(107, 114, 128, 0.25); }

    /* Syntax highlighting */
    .hl-key { color: #f43f5e; }
    .hl-string { color: #34d399; }
    .hl-number { color: #fbbf24; }
    .hl-boolean { color: #60a5fa; }
    .hl-null { color: #a78bfa; }

    /* Scrollbars */
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.1); border-radius: 99px; }
    ::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.2); }
  </style>
</head>
<body>
  <!-- Header with gauge and status -->
  <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 32px; flex-wrap:wrap; gap:20px; border-bottom:1px solid var(--border-color); padding-bottom:24px;">
    <div>
      <h1 style="margin:0; font-size:20px; font-weight:700; letter-spacing:-0.02em; color:#fff;">
        Run ${escape(report.runId)}
      </h1>
      <div style="margin-top:4px; font-size:13px; color:var(--text-muted);">
        ${escape(report.startedAt)} → ${escape(report.finishedAt)} · ${(report.durationMs / 1000).toFixed(1)}s · <code style="color:#818cf8; font-weight:500;">${escape(report.platform)}</code>
      </div>
    </div>
    
    <div style="display:flex; align-items:center; gap:24px;">
      <div style="position:relative; width:70px; height:70px; display:flex; align-items:center; justify-content:center;">
        <svg width="70" height="70" viewBox="0 0 100 100" style="transform: rotate(-90deg);">
          <circle cx="50" cy="50" r="40" fill="transparent" stroke="rgba(255,255,255,0.04)" stroke-width="8"></circle>
          <circle cx="50" cy="50" r="40" fill="transparent" stroke="${pct === 100 ? "#10b981" : "var(--primary)"}" stroke-width="8" stroke-dasharray="${strokeDash}" stroke-dashoffset="${offset}" stroke-linecap="round" style="transition: stroke-dashoffset 0.6s ease;"></circle>
        </svg>
        <span style="position:absolute; font-size:13px; font-weight:600; color:#fff; font-family:'JetBrains Mono',monospace;">${pct}%</span>
      </div>
      <div>
        <span class="pill ${statusClass}" style="font-size:12px; padding:4px 10px; border-radius:4px;">${report.status.toUpperCase()}</span>
      </div>
    </div>
  </div>

  <!-- Bento Stats Grid -->
  <div class="grid">
    <div class="stat"><div class="label">Passed</div><div class="value pass-text">${report.summary.passed}</div></div>
    <div class="stat"><div class="label">Failed</div><div class="value fail-text">${report.summary.failed}</div></div>
    <div class="stat"><div class="label">Warnings</div><div class="value warn-text">${report.summary.warnings}</div></div>
    <div class="stat"><div class="label">Events Captured</div><div class="value" style="color:#fff;">${report.summary.eventsCaptured}</div></div>
  </div>

  <!-- Flow and Logs -->
  <div class="card">
    <h3>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="vertical-align:middle; margin-right:4px;"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
      Maestro Flow Result
    </h3>
    <div style="margin-bottom:12px;">${flowStatus(report)}</div>
    ${report.flowResult.log ? `
      <details>
        <summary>Show Maestro Flow Logs (${(report.flowResult.log.length).toLocaleString()} chars)</summary>
        <div class="terminal-window">
          <div class="terminal-header">
            <div class="terminal-dots">
              <div class="terminal-dot red"></div>
              <div class="terminal-dot yellow"></div>
              <div class="terminal-dot green"></div>
            </div>
            <div class="terminal-title">maestro-flow.log</div>
          </div>
          <pre class="terminal-body">${escape(report.flowResult.log)}</pre>
        </div>
      </details>
    ` : `<p class="pill idle">No log output captured.</p>`}
  </div>

  <!-- Expectations -->
  <div class="card">
    <h3>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="vertical-align:middle; margin-right:4px;"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="9" x2="15" y2="15"></line><line x1="15" y1="9" x2="9" y2="15"></line></svg>
      Expectations Validation
    </h3>
    <div style="overflow-x:auto;">
      <table>
        <thead>
          <tr>
            <th>Status</th>
            <th>Expectation ID</th>
            <th>Vendor / Event</th>
            <th>Matched</th>
            <th>Checks & Rules</th>
          </tr>
        </thead>
        <tbody>
          ${report.validation.results.map(renderExpectationRow).join("\n")}
        </tbody>
      </table>
    </div>
  </div>

  <!-- Captured Events -->
  <div class="card">
    <h3>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="vertical-align:middle; margin-right:4px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
      Captured Events stream (${report.events.length})
    </h3>
    <div style="overflow-x:auto;">
      <table>
        <thead>
          <tr>
            <th>Vendor</th>
            <th>Event Name</th>
            <th>Received Time</th>
            <th>Source</th>
            <th>Parameters & Payload Details</th>
          </tr>
        </thead>
        <tbody>
          ${report.events.map(renderEventRow).join("\n")}
        </tbody>
      </table>
    </div>
  </div>

  <!-- Raw report.json -->
  <details class="card">
    <summary style="margin:0; font-size:14px; font-weight:600; color:#fff;">Raw report.json data</summary>
    <div style="margin-top:14px;">
      <pre id="raw" style="max-height: 400px; overflow-y: auto;"></pre>
    </div>
  </details>

  <script>
    const REPORT = ${escaped};
    document.getElementById("raw").textContent = JSON.stringify(REPORT, null, 2);
  </script>
</body>
</html>`;
}

function flowStatus(report: RunReport): string {
  if (report.flowResult.status === "passed") {
    return `<span class="pill ok">PASS</span> Maestro flow completed in ${(report.flowResult.durationMs / 1000).toFixed(1)}s`;
  }
  return `<span class="pill fail">FAIL</span> Maestro flow failed with exit ${report.flowResult.exitCode}`;
}

function renderExpectationRow(r: import("../validator/validation-result.js").ExpectationResult): string {
  const statusPill = r.status === "passed" ? "ok" : r.status === "failed" ? "fail" : "warn";
  const vendorClass = `v-${r.vendor.toLowerCase()}`;
  return `<tr>
    <td style="padding:16px 12px;"><span class="pill ${statusPill}">${r.status.toUpperCase()}</span></td>
    <td style="padding:16px 12px;"><code style="color:#818cf8; font-weight:600;">${escape(r.expectationId)}</code></td>
    <td style="padding:16px 12px;"><span class="evt-vendor ${vendorClass}">${escape(r.vendor)}</span> · <code>${escape(r.event)}</code></td>
    <td style="padding:16px 12px; font-family:'JetBrains Mono', monospace; color:#fff; font-weight:600;">${r.matchedEventIds.length}</td>
    <td style="padding:16px 12px;">
      <ul style="margin:0; padding-left:14px; list-style-type: square;">
        ${r.checks
          .map(
            (c) =>
              `<li class="${c.status === "passed" ? "pass-text" : c.status === "failed" ? "fail-text" : "warn-text"}" style="margin-bottom:6px; font-size:12px;">
                <strong>${escape(c.field)}</strong> (${escape(c.rule)}) — <span style="color:var(--text-main);">${escape(c.message)}</span>
              </li>`
          )
          .join("")}
      </ul>
    </td>
  </tr>`;
}

function renderEventRow(e: import("../normalizers/normalized-event.js").NormalizedEvent): string {
  const vendorClass = `v-${e.vendor.toLowerCase()}`;
  const paramsHtml = highlightJsonHtml(e.params);
  const rawHtml = highlightJsonHtml(e.raw);
  const time = e.receivedAt ? new Date(e.receivedAt).toLocaleTimeString() : "";
  return `<tr>
    <td style="padding:16px 12px;"><span class="evt-vendor ${vendorClass}">${escape(e.vendor)}</span></td>
    <td style="padding:16px 12px;"><code style="color:#fff; font-weight:600;">${escape(e.event)}</code></td>
    <td style="padding:16px 12px; color:var(--text-muted); font-variant-numeric: tabular-nums;">${escape(time)}</td>
    <td style="padding:16px 12px;"><span style="opacity: 0.8;">${escape(e.source)}</span></td>
    <td style="padding:16px 12px;">
      <details style="margin-bottom:8px;">
        <summary>Parameters (${Object.keys(e.params).length})</summary>
        <pre>${paramsHtml}</pre>
      </details>
      <details>
        <summary>Raw Payload</summary>
        <pre>${rawHtml}</pre>
      </details>
    </td>
  </tr>`;
}

function escape(s: string): string {
  return String(s == null ? '' : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
