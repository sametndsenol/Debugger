export const SHARED_STYLES = `
  :root {
    color-scheme: dark;
    --bg-main: #0e0f11;
    --bg-card: #17181b;
    --border-color: rgba(255, 255, 255, 0.08);
    --border-hover: rgba(255, 255, 255, 0.16);
    --primary: #8b5cf6;
    --primary-hover: #7c3aed;
    --brand-cyan: #22d3ee;
    --brand-violet: #a855f7;
    --text-main: #f4f4f5;
    --text-muted: #a1a1aa;
    --text-code: #e4e4e7;
    --bg-code: #0e0f11;
  }

  * { box-sizing: border-box; }
  
  html, body {
    background: var(--bg-main);
    color: var(--text-main);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    margin: 0;
    padding: 0;
    min-height: 100vh;
    overflow-x: hidden;
  }

  /* Flat Top Header */
  header {
    background: #131416;
    border-bottom: 1px solid var(--border-color);
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 24px;
    z-index: 100;
    position: sticky;
    top: 0;
  }

  header h1 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: #ffffff;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  header h1 span.brand {
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #ffffff;
    background: none;
    border: none;
    padding: 0;
  }

  header h1 span.brand i {
    font-style: normal;
    color: var(--brand-violet);
  }

  header h1 span {
    font-size: 13px;
    font-weight: 400;
    color: var(--text-muted);
  }

  header nav {
    display: flex;
    gap: 4px;
  }

  header nav a {
    color: var(--text-muted);
    text-decoration: none;
    font-size: 13px;
    font-weight: 500;
    padding: 6px 12px;
    border-radius: 6px;
    transition: all 0.15s ease;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  header nav a:hover {
    color: var(--text-main);
    background: rgba(255, 255, 255, 0.05);
  }

  header nav a.active {
    color: #ffffff;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.08);
  }

  main {
    max-width: 1200px;
    margin: 32px auto 0;
    padding: 0 24px 40px;
  }
  
  main.wide {
    max-width: 100%;
  }

  @keyframes fadeIn {
    from { opacity: 0; transform: translateY(4px); }
    to { opacity: 1; transform: translateY(0); }
  }

  /* Cards */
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

  .card h2 {
    margin: 0 0 16px;
    font-size: 15px;
    font-weight: 600;
    color: #ffffff;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* Key-Value grid */
  .row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  
  .kv {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: 12px 24px;
    align-items: center;
    font-size: 13px;
    color: #e4e4e7;
  }
  
  .kv > div:nth-child(odd) {
    color: var(--text-muted);
    font-weight: 500;
    font-size: 11px;

  }
  
  .kv code {
    background: none;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 12px;
    color: var(--text-code);
    word-break: break-all;
  }

  /* Flat Developer Buttons */
  button, .btn {
    background: #ececee;
    color: #111214;
    border: 1px solid #ececee;
    padding: 8px 16px;
    border-radius: 6px;
    font-size: 13px;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-weight: 500;
    font-family: inherit;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  button:hover, .btn:hover {
    background: #ffffff;
    border-color: #ffffff;
  }

  button:active, .btn:active {
    background: #d4d4d8;
    border-color: #d4d4d8;
  }

  button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .btn.secondary {
    background: rgba(255, 255, 255, 0.05);

    color: #e4e4e7;
    border: 1px solid var(--border-color);
  }

  .btn.secondary:hover {
    background: rgba(255, 255, 255, 0.09);
    color: #ffffff;
    border-color: rgba(255, 255, 255, 0.15);
  }

  .status-indicator { width: 8px; height: 8px; border-radius: 999px; background: #ef4444; display: inline-block; flex-shrink: 0; }
  .status-indicator.active { background: #10b981; }

  /* Vendor badges */
  .evt-vendor { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.02em; flex-shrink: 0; }
  .evt-vendor.v-firebase { background: rgba(245, 158, 11, 0.12); color: #fb923c; border: 1px solid rgba(245, 158, 11, 0.25); }
  .evt-vendor.v-ga4 { background: rgba(59, 130, 246, 0.12); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.25); }
  .evt-vendor.v-adjust { background: rgba(139, 92, 246, 0.12); color: #a78bfa; border: 1px solid rgba(139, 92, 246, 0.25); }
  .evt-vendor.v-appsflyer { background: rgba(236, 72, 153, 0.12); color: #f472b6; border: 1px solid rgba(236, 72, 153, 0.25); }
  .evt-vendor.v-facebook { background: rgba(37, 99, 235, 0.12); color: #60a5fa; border: 1px solid rgba(37, 99, 235, 0.25); }
  .evt-vendor.v-tiktok { background: rgba(0, 242, 234, 0.12); color: #00f2ea; border: 1px solid rgba(0, 242, 234, 0.25); }
  .evt-vendor.v-insider { background: rgba(250, 204, 21, 0.12); color: #facc15; border: 1px solid rgba(250, 204, 21, 0.25); }
  .evt-vendor.v-dataroid { background: rgba(239, 68, 68, 0.12); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.25); }
  .evt-vendor.v-amplitude { background: rgba(20, 184, 166, 0.12); color: #2dd4bf; border: 1px solid rgba(20, 184, 166, 0.25); }
  .evt-vendor.v-unknown { background: rgba(107, 114, 128, 0.12); color: #9ca3af; border: 1px solid rgba(107, 114, 128, 0.25); }

  /* Stepper Progress */
  .stepper {
    position: relative;
    padding-left: 28px;
    border-left: 1px solid rgba(255, 255, 255, 0.08);
    margin-left: 8px;
  }

  .step-node {
    position: relative;
    margin-bottom: 28px;
  }

  .step-node:last-child {
    margin-bottom: 0;
  }

  .step-dot {
    position: absolute;
    left: -37px;
    top: 3px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: var(--bg-main);
    border: 1px solid rgba(255, 255, 255, 0.2);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s;
    cursor: pointer;
  }

  .step-node.completed .step-dot {
    background: #10b981;
    border-color: #10b981;
  }

  .step-dot svg {
    width: 10px;
    height: 10px;
    stroke: #fff;
    display: none;
  }

  .step-node.completed .step-dot svg {
    display: block;
  }

  /* Form Fields */
  input, select, textarea {
    background: #0e0f11;
    color: #fff;
    border: 1px solid var(--border-color);
    padding: 8px 12px;
    border-radius: 6px;
    font-size: 13px;
    font-family: inherit;
    transition: border-color 0.15s ease;
  }

  input:focus, select:focus, textarea:focus {
    outline: none;
    border-color: var(--primary);
  }

  /* Status Pills */
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 500;
  }
  
  .pill.ok {
    background: rgba(16, 185, 129, 0.1);
    color: #10b981;
    border: 1px solid rgba(16, 185, 129, 0.2);
  }
  
  .pill.warn {
    background: rgba(245, 158, 11, 0.1);
    color: #f59e0b;
    border: 1px solid rgba(245, 158, 11, 0.2);
  }
  
  .pill.fail {
    background: rgba(239, 68, 68, 0.1);
    color: #ef4444;
    border: 1px solid rgba(239, 68, 68, 0.2);
  }
  
  .pill.idle {
    background: rgba(107, 114, 128, 0.15);
    color: #9ca3af;
    border: 1px solid rgba(107, 114, 128, 0.25);
  }

  /* macOS Terminal Emulator UI */
  .terminal-window {
    background: #17181b;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    overflow: hidden;
    margin: 14px 0;
  }

  .terminal-header {
    background: #0e0f11;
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
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    color: var(--text-muted);
  }

  .terminal-copy {
    cursor: pointer;
    color: var(--text-muted);
    transition: color 0.15s;
  }

  .terminal-copy:hover {
    color: #fff;
  }

  .terminal-body {
    padding: 16px;
    margin: 0;
    overflow-x: auto;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 12px;
    line-height: 1.6;
    color: var(--text-code);
    background: #0e0f11;
    white-space: pre-wrap;
    word-break: break-all;
  }

  /* Copyable Badge */
  .copy {
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid var(--border-color);
    padding: 5px 10px;
    border-radius: 6px;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 12px;
    color: var(--text-code);
    display: inline-flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    transition: background-color 0.15s, border-color 0.15s;
    user-select: all;
  }

  .copy:hover {
    background: rgba(255, 255, 255, 0.05);
    border-color: rgba(255, 255, 255, 0.15);
    color: #fff;
  }

  /* QR container styling */
  .qr-container {
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid var(--border-color);
    padding: 16px;
    border-radius: 8px;
    display: inline-block;
  }

  .qr-container svg, .qr-container img {
    display: block;
    width: 220px;
    max-width: 100%;
    height: auto;
    aspect-ratio: 1;
    border-radius: 4px;
  }

  /* Toast Notification Container */
  #toast-container {
    position: fixed;
    bottom: 24px;
    right: 24px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 1000;
  }

  .toast {
    background: #17181b;
    border: 1px solid var(--border-color);
    color: #fff;
    padding: 10px 16px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 500;
    display: flex;
    align-items: center;
    gap: 8px;
    transform: translateY(20px);
    opacity: 0;
    transition: all 0.2s ease;
  }

  .toast.show {
    transform: translateY(0);
    opacity: 1;
  }

  .toast.success {
    border-left: 2px solid #10b981;
  }

  .toast.error {
    border-left: 2px solid #ef4444;
  }

  /* Popup / modal dialog for warnings that need an action (not just a toast) */
  .popup-overlay {
    position: fixed; inset: 0; z-index: 1200;
    background: rgba(0,0,0,0.55);
    display: flex; align-items: center; justify-content: center;
    opacity: 0; transition: opacity 0.15s ease;
  }
  .popup-overlay.show { opacity: 1; }
  .popup-box {
    background: #15181f; border: 1px solid var(--border-color);
    border-radius: 12px; padding: 22px 22px 18px; width: min(440px, 92vw);
    box-shadow: 0 20px 60px rgba(0,0,0,0.5);
    transform: translateY(8px) scale(0.98); transition: transform 0.15s ease;
  }
  .popup-overlay.show .popup-box { transform: translateY(0) scale(1); }
  .popup-box .popup-icon { font-size: 22px; margin-bottom: 8px; }
  .popup-box h3 { margin: 0 0 8px; border: 0; padding: 0; font-size: 16px; color: #fff; }
  .popup-box p { margin: 0 0 18px; font-size: 13px; line-height: 1.55; color: var(--text-muted); }
  .popup-actions { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; }

  /* Command Palette overlay */
  .cmd-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: rgba(9, 9, 11, 0.7);
    z-index: 999;
    display: flex;
    justify-content: center;
    padding-top: 15vh;
  }

  .cmd-box {
    width: 90%;
    max-width: 500px;
    height: max-content;
    max-height: 400px;
    background: #17181b;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
  }

  .cmd-search-wrapper {
    display: flex;
    align-items: center;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-color);
  }

  .cmd-search-icon {
    color: var(--text-muted);
    margin-right: 10px;
  }

  .cmd-search-wrapper input {
    background: transparent;
    border: 0;
    padding: 0;
    width: 100%;
    font-size: 14px;
    color: #fff;
    font-family: inherit;
  }

  .cmd-search-wrapper input:focus {
    box-shadow: none;
    border: 0;
  }

  .cmd-list {
    overflow-y: auto;
    max-height: 280px;
    padding: 6px;
  }

  .cmd-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    color: #cbd5e1;
    transition: all 0.1s;
  }

  .cmd-item.active, .cmd-item:hover {
    background: rgba(255, 255, 255, 0.05);
    color: #fff;
  }

  .cmd-item-label {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .cmd-shortcut {
    font-size: 10px;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    background: rgba(255, 255, 255, 0.05);
    padding: 2px 6px;
    border-radius: 4px;
    color: var(--text-muted);
    border: 1px solid rgba(255, 255, 255, 0.05);
  }

  .cmd-footer {
    display: flex;
    justify-content: flex-end;
    gap: 12px;
    padding: 8px 16px;
    background: #0e0f11;
    border-top: 1px solid var(--border-color);
    font-size: 11px;
    color: var(--text-muted);
  }

  /* Scrollbars */
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.1); border-radius: 99px; }
  ::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.2); }

  /* Grid Layouts */
  .grid2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; }
  .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }
  .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; }

  @media (max-width: 768px) {
    .grid2, .grid3, .grid4 { grid-template-columns: minmax(0, 1fr); }
  }

  .kv > div, .copy, #cert-fp { overflow-wrap: anywhere; }
  @media (max-width: 560px) {
    main { margin-top: 16px; padding: 0 12px 32px; }
    header { flex-wrap: wrap; gap: 8px; padding: 10px 12px; }
    header nav { width: 100%; overflow-x: auto; }
    header nav a { white-space: nowrap; padding: 6px 8px; }
    .card { padding: 16px; }
    .kv { grid-template-columns: minmax(0, 1fr); gap: 4px; }
    .kv > div:nth-child(even) { margin-bottom: 10px; }
    header { flex-direction: column; gap: 10px; padding: 12px; }
  }

  /* Syntax Highlighting for JSON values */
  .hl-key { color: #f43f5e; }
  .hl-string { color: #34d399; }
  .hl-number { color: #fbbf24; }
  .hl-boolean { color: #60a5fa; }
  .hl-null { color: #a78bfa; }
`;

export type LayoutOptions = {
  wide?: boolean;
  activeNav?: "home" | "live" | "setup" | "ai";
};

export function layout(title: string, body: string, opts: LayoutOptions = {}): string {
  const mainClass = opts.wide ? "wide" : "";
  const navItem = (href: string, label: string, key: string) =>
    `<a href="${href}"${opts.activeNav === key ? ' class="active"' : ""}>${escape(label)}</a>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="view-transition" content="same-origin" />
  <title>${escape(title)} · Peek</title>
  <link rel="icon" type="image/png" href="/logo.png" />
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <header>
    <h1>
      <img src="/logo.png" width="26" height="26" alt="" style="border-radius:7px;display:block;" />
      <span class="brand">peek<i>.</i></span>
    </h1>
    <nav>
      ${navItem("/", "Home", "home")}
      ${navItem("/live", "Live debug", "live")}
      ${navItem("/setup", "Device setup", "setup")}
      ${navItem("/ai", "AI Validate", "ai")}
    </nav>
  </header>

  <main class="${mainClass}">${body}</main>

  <div id="toast-container"></div>
  <div id="popup-root"></div>

  <!-- Global Command Palette overlay -->
  <div id="cmd-palette" class="cmd-overlay" style="display: none;">
    <div class="cmd-box">
      <div class="cmd-search-wrapper">
        <svg class="cmd-search-icon" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2.5" fill="none"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
        <input id="cmd-input" type="text" placeholder="Search commands (e.g. 'Start Proxy', 'Live', 'Setup')..." autocomplete="off" />
      </div>
      <div id="cmd-results" class="cmd-list"></div>
      <div class="cmd-footer">
        <span>↑↓ to navigate</span>
        <span>↵ to select</span>
        <span>esc to close</span>
      </div>
    </div>
  </div>

  <script>
    // Copy to clipboard helper with Toast
    window.copyText = function(text, label = 'Content') {
      // Phones open this page over plain http, where navigator.clipboard is missing.
      const fallback = () => {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed; top:0; left:0; opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (!ok) throw new Error('copy failed');
      };
      const job = navigator.clipboard ? navigator.clipboard.writeText(text).catch(fallback) : Promise.resolve().then(fallback);
      job.then(() => showToast(label + ' copied', 'success')).catch(() => showToast('Could not copy', 'error'));
    };

    // Modal popup for warnings that need a decision / a way out (unlike a
    // toast, it stays until dismissed and can carry action buttons).
    // opts: { title, message, icon, actions: [{ label, href, primary, onClick }] }
    window.showPopup = function(opts) {
      const root = document.getElementById('popup-root');
      if (!root) return;
      const overlay = document.createElement('div');
      overlay.className = 'popup-overlay';
      const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
      const actions = (opts.actions && opts.actions.length ? opts.actions : [{ label: 'OK', primary: true }]);
      overlay.innerHTML =
        '<div class="popup-box" role="dialog" aria-modal="true">' +
          (opts.icon ? '<div class="popup-icon">' + opts.icon + '</div>' : '') +
          '<h3>' + esc(opts.title || 'Notice') + '</h3>' +
          '<p>' + esc(opts.message || '') + '</p>' +
          '<div class="popup-actions">' +
            actions.map((a, i) => '<button class="btn ' + (a.primary ? '' : 'secondary') + '" data-i="' + i + '">' + esc(a.label) + '</button>').join('') +
          '</div>' +
        '</div>';
      function close() {
        overlay.classList.remove('show');
        setTimeout(() => overlay.remove(), 180);
      }
      overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
      overlay.querySelectorAll('.popup-actions .btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const a = actions[Number(btn.dataset.i)];
          close();
          if (a && a.onClick) a.onClick();
          if (a && a.href) window.location.href = a.href;
        });
      });
      document.addEventListener('keydown', function onEsc(e) {
        if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onEsc); }
      });
      root.appendChild(overlay);
      requestAnimationFrame(() => overlay.classList.add('show'));
    };

    function showToast(message, type = 'success') {
      const container = document.getElementById('toast-container');
      const toast = document.createElement('div');
      toast.className = 'toast ' + type;
      // The message can contain captured or device text: never treat it as HTML.
      toast.innerHTML = (type === 'success' 
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>') 
        + ' ';
      toast.appendChild(document.createTextNode(message));
      container.appendChild(toast);
      setTimeout(() => toast.classList.add('show'), 10);
      setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
      }, 3000);
    }

    // Attach click listener to everything with class "copy"
    document.addEventListener('click', function(e) {
      const copyEl = e.target.closest('.copy');
      if (copyEl) {
        // Extract text content, stripping inline elements
        const text = copyEl.innerText || copyEl.textContent;
        window.copyText(text.trim(), 'Value');
      }
    });

    // Command Palette Logic
    const commands = [
      { name: 'Go to Home', action: () => window.location.href = '/', category: 'Navigation' },
      { name: 'Open Live debug', action: () => window.location.href = '/live', category: 'Navigation' },
      { name: 'Go to Device Setup', action: () => window.location.href = '/setup', category: 'Navigation' },
      { name: 'View Android Setup Instructions', action: () => window.location.href = '/setup/android', category: 'Navigation' },
      { name: 'View iOS Setup Instructions', action: () => window.location.href = '/setup/ios', category: 'Navigation' },
      { name: 'Start Proxy Server', action: () => proxyAction('start'), category: 'Proxy Operations' },
      { name: 'Stop Proxy Server', action: () => proxyAction('stop'), category: 'Proxy Operations' },
      { name: 'Clear Live Stream Events', action: () => {
          if (window.clearBuffer) window.clearBuffer();
          else fetch('/api/live/clear', { method: 'POST' }).then(() => showToast('Events cleared', 'success'));
        }, category: 'Data Operations'
      },
      { name: 'Export Live Events to CSV', action: () => {
          if (window.exportSample) window.exportSample();
          else window.location.href = '/api/live/sample.csv';
        }, category: 'Data Operations'
      },
      { name: 'Set Android Emulator Proxy', action: () => triggerAutoAdbProxy(), category: 'Device Operations' }
    ];

    let activeCmdIndex = 0;
    let filteredCmds = [...commands];

    function toggleCmdPalette(show) {
      const palette = document.getElementById('cmd-palette');
      const input = document.getElementById('cmd-input');
      if (show) {
        palette.style.display = 'flex';
        input.value = '';
        filteredCmds = [...commands];
        activeCmdIndex = 0;
        input.focus();
        renderCmds();
      } else {
        palette.style.display = 'none';
      }
    }

    function renderCmds() {
      const resultsContainer = document.getElementById('cmd-results');
      if (filteredCmds.length === 0) {
        resultsContainer.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-muted);font-size:13px;">No commands match your query</div>';
        return;
      }
      resultsContainer.innerHTML = filteredCmds.map((cmd, idx) => {
        const isActive = idx === activeCmdIndex ? ' active' : '';
        return '<div class="cmd-item' + isActive + '" onclick="runCmd(' + idx + ')">' +
          '<div class="cmd-item-label">' +
            '<span style="font-size:11px;opacity:0.6;">' + cmd.category + '</span>' +
            '<strong>' + cmd.name + '</strong>' +
          '</div>' +
          '<span class="cmd-shortcut">⏎</span>' +
        '</div>';
      }).join('');
    }

    window.runCmd = function(idx) {
      const cmd = filteredCmds[idx];
      if (cmd) {
        toggleCmdPalette(false);
        cmd.action();
      }
    };

    let proxyBusy = false;
    async function proxyAction(act) {
      if (proxyBusy) return;
      proxyBusy = true;
      showToast(act === 'start' ? 'Starting proxy…' : 'Stopping proxy…', 'success');
      try {
        const r = await fetch('/api/proxy/' + act, { method: 'POST' });
        const d = await r.json().catch(function(){ return {}; });
        if (act === 'start' && d && d.ok === false) {
          // e.g. mitmdump not installed — show the actionable reason, not silence.
          if (window.showPopup) {
            window.showPopup({ title: 'Could not start the proxy', message: d.error || 'Unknown error',
              actions: [{ label: 'OK', primary: true }] });
          } else {
            showToast(d.error || 'Could not start the proxy', 'error');
          }
        } else {
          showToast('Proxy ' + (act === 'start' ? 'started' : 'stopped'), 'success');
        }
        if (window.refresh) window.refresh();
        if (window.refreshStatus) window.refreshStatus();
      } catch(e) {
        showToast('Could not ' + act + ' the proxy: ' + e, 'error');
      } finally {
        proxyBusy = false;
      }
    }

    // Re-detect the machine's LAN IP and update the address the phone uses to
    // reach the proxy / setup server. Needed when the user switches Wi-Fi (the
    // IP captured at launch goes stale and the phone can no longer connect, so
    // events silently stop). On a changed IP we reload so the QR + all
    // server-rendered addresses regenerate.
    window.refreshNetwork = async function() {
      showToast('Refreshing IP…', 'success');
      try {
        const r = await fetch('/api/network/refresh', { method: 'POST' });
        const d = await r.json();
        if (!d.ok) {
          if (window.showPopup) {
            window.showPopup({ title: 'Could not refresh the IP', message: d.error || 'Unknown error' });
          } else {
            showToast(d.error || 'Could not refresh the IP', 'error');
          }
          return;
        }
        if (d.changed) {
          showToast('LAN IP updated: ' + d.lanIp + ' — reloading', 'success');
          setTimeout(() => window.location.reload(), 600);
        } else {
          showToast('IP unchanged: ' + d.lanIp, 'success');
          if (window.refresh) window.refresh();
          if (typeof refreshStatus === 'function') refreshStatus();
        }
      } catch (e) {
        showToast('Request failed: ' + e, 'error');
      }
    };

    async function triggerAutoAdbProxy() {
      showToast('Configuring emulator proxy...', 'success');
      try {
        const r = await fetch('/api/adb/set-proxy', { method: 'POST' });
        const d = await r.json();
        if (d.ok) {
          showToast('Emulator ' + d.serial + ' proxy configured successfully!', 'success');
        } else {
          showToast('ADB Proxy Error: ' + d.error, 'error');
        }
      } catch (e) {
        showToast('Connection failed: check ADB devices', 'error');
      }
    }

    // Event listeners
    document.addEventListener('keydown', function(e) {
      // Toggle palette
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        const isVisible = document.getElementById('cmd-palette').style.display === 'flex';
        toggleCmdPalette(!isVisible);
      }
      
      // Close on Esc
      if (e.key === 'Escape') {
        toggleCmdPalette(false);
      }

      const paletteVisible = document.getElementById('cmd-palette').style.display === 'flex';
      if (paletteVisible) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          activeCmdIndex = (activeCmdIndex + 1) % filteredCmds.length;
          renderCmds();
          document.querySelectorAll('.cmd-item')[activeCmdIndex]?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          activeCmdIndex = (activeCmdIndex - 1 + filteredCmds.length) % filteredCmds.length;
          renderCmds();
          document.querySelectorAll('.cmd-item')[activeCmdIndex]?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter') {
          e.preventDefault();
          window.runCmd(activeCmdIndex);
        }
      }
    });

    document.getElementById('cmd-input').addEventListener('input', function(e) {
      const q = e.target.value.toLowerCase();
      filteredCmds = commands.filter(c => c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q));
      activeCmdIndex = 0;
      renderCmds();
    });

    // Close on click outside
    document.getElementById('cmd-palette').addEventListener('click', function(e) {
      if (e.target === this) toggleCmdPalette(false);
    });
  </script>
</body>
</html>`;
}

export function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
