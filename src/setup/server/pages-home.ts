import { layout, escape } from "./styles.js";
import type { SetupContext } from "./pages.js";

export type HomeContext = SetupContext;

const HOME_SCRIPT = `
async function refresh() {
  try {
    const [s, live] = await Promise.all([
      fetch('/api/status', { cache: 'no-store' }).then(x => x.json()),
      fetch('/api/live/events?limit=500', { cache: 'no-store' }).then(x => x.json())
    ]);

    // Update Proxy Status Card
    const running = s.proxy.running;
    const indicator = document.getElementById('proxy-indicator');
    const statusText = document.getElementById('proxy-status-text');
    if (running) {
      indicator.className = 'status-indicator active';
      statusText.textContent = 'RUNNING';
      statusText.style.color = '#34d399';
    } else {
      indicator.className = 'status-indicator';
      statusText.textContent = 'STOPPED';
      statusText.style.color = '#f87171';
    }

    // Show the address the PHONE uses (LAN IP), not the bind host (0.0.0.0).
    const phoneHost = (s.setup && s.setup.proxyHost) ? s.setup.proxyHost : s.proxy.host;
    setText('proxy-host', phoneHost + ':' + s.proxy.port);
    setText('captured-count', String(s.proxy.capturedCount));

    // Keep the Connection Info card in sync (IP can change when Wi-Fi changes).
    if (s.setup) {
      setText('conn-lan-ip', s.setup.lanIp);
      setText('conn-proxy-host', s.setup.proxyHost);
      setText('conn-setup-url', 'http://' + s.setup.lanIp + ':' + s.setup.webPort + '/setup/');
    }
    
    const lastEvText = s.proxy.lastEvent 
      ? (s.proxy.lastEvent.vendor + '.' + s.proxy.lastEvent.event) 
      : 'no events yet';
    setText('last-event', lastEvText);

    // Update CA Cert Pill
    const certPill = document.getElementById('pill-cert');
    if (certPill) {
      certPill.className = s.cert.present ? 'pill ok' : 'pill warn';
      certPill.textContent = s.cert.present ? 'installed' : 'missing';
    }

    // Render Distribution Chart
    const distCard = document.getElementById('distribution-card');
    const distBars = document.getElementById('distribution-bars');
    if (live && Array.isArray(live.events) && live.events.length > 0) {
      distCard.style.display = 'block';
      const counts = {};
      let total = 0;
      live.events.forEach(e => {
        counts[e.vendor] = (counts[e.vendor] || 0) + 1;
        total++;
      });
      
      distBars.innerHTML = Object.entries(counts).map(([vendor, count]) => {
        const pct = Math.round((count / total) * 100);
        let color = 'var(--primary)';
        if (vendor === 'firebase') color = '#fb923c';
        else if (vendor === 'ga4') color = '#60a5fa';
        else if (vendor === 'adjust') color = '#a78bfa';
        else if (vendor === 'appsflyer') color = '#f472b6';
        else if (vendor === 'facebook') color = '#60a5fa';
        else if (vendor === 'tiktok') color = '#00f2ea';
        else if (vendor === 'insider') color = '#facc15';
        else if (vendor === 'amplitude') color = '#2dd4bf';
        else if (vendor === 'dataroid') color = '#f87171';
        else if (vendor === 'insider') color = '#facc15';
        
        return '<div style="display:flex; align-items:center; gap:12px; font-size:12px; margin-bottom:8px;">' +
          '<span class="evt-vendor v-' + vendor + '" style="width:75px; text-align:center;">' + vendor + '</span>' +
          '<div style="flex:1; background:rgba(255,255,255,0.04); height:8px; border-radius:4px; overflow:hidden;">' +
            '<div style="background:' + color + '; height:100%; width:' + pct + '%; border-radius:4px; transition: width 0.3s ease;"></div>' +
          '</div>' +
          '<span style="font-weight:600; width:30px; text-align:right; color:#fff;">' + count + '</span>' +
        '</div>';
      }).join('');
    } else {
      distCard.style.display = 'none';
    }
  } catch (e) { console.warn(e); }
}

function setText(id, t) { var el = document.getElementById(id); if (el) el.textContent = t; }

// Expose refresh() so the global proxyAction() helper (defined in styles.ts)
// can re-poll status immediately after start/stop.
window.refresh = refresh;

refresh();
setInterval(refresh, 2500);
`;

const HOME_STYLES = `
  .hero {
    background: var(--bg-card);
    border: 1px solid var(--border-color);
  }
  .hero h1 {
    font-size: 24px;
    font-weight: 700;
    margin: 0 0 10px;
    letter-spacing: -0.02em;
    color: #ffffff;
  }
  .hero p {
    font-size: 14px;
    color: var(--text-muted);
    margin: 0 0 20px;
    line-height: 1.6;
  }
  
  /* Status Indicator */
  .status-indicator-wrapper {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 20px;
  }
  .status-indicator {
    position: relative;
    width: 10px;
    height: 10px;
    border-radius: 999px;
    background: #ef4444;
  }
  .status-indicator.active {
    background: #10b981;
  }

  .evt-vendor { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.02em; }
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
`;

export function renderHome(ctx: HomeContext): string {
  const body = `
    <style>${HOME_STYLES}</style>
    
    <div class="card hero">
      <h1>Automated Analytics Debugger</h1>
      <p>A local console to capture network traffic from iOS or Android devices, auto-normalize analytics events, and inspect them live as they arrive.</p>
      <div class="row">
        <a class="btn" href="/live">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
          Open live debug
        </a>
        <a class="btn secondary" href="/setup">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
          Setup wizard
        </a>
      </div>
    </div>

    <div class="grid2">
      <div class="card" style="display:flex; flex-direction:column; justify-content:space-between;">
        <div>
          <h2>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="2" y="2" width="20" height="20" rx="4"></rect><path d="M9 22V12h6v10"></path></svg>
            Local Capture Proxy
          </h2>
          <div class="status-indicator-wrapper">
            <div class="status-indicator" id="proxy-indicator"></div>
            <span style="font-weight:700; font-size:14px; letter-spacing:0.05em;" id="proxy-status-text">CHECKING…</span>
          </div>
          <div class="kv">
            <div>Listening on</div><div><code id="proxy-host">--</code></div>
            <div>Captured Requests</div><div><strong id="captured-count" style="font-size:15px; color:#a5b4fc;">0</strong></div>
            <div>Last Event</div><div><code id="last-event" style="color:#f472b6;">no events yet</code></div>
            <div>CA cert</div><div><span class="pill idle" id="pill-cert">checking…</span></div>
          </div>
        </div>
        <p style="margin-top:24px; margin-bottom:0; display:flex; gap:10px;">
          <button id="btn-start" onclick="proxyAction('start')">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
            Start Proxy
          </button>
          <button id="btn-stop" class="btn secondary" onclick="proxyAction('stop')">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><rect x="4" y="4" width="16" height="16" rx="2"></rect></svg>
            Stop Proxy
          </button>
        </p>
      </div>

      <div class="card" id="distribution-card" style="display:none;">
        <h2>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>
          Event Distribution
        </h2>
        <div id="distribution-bars" style="margin-top:14px;"></div>
      </div>

      <div class="card">
        <h2 style="justify-content:space-between;">
          <span style="display:flex; align-items:center; gap:8px;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
            Connection Info
          </span>
          <button class="btn secondary" onclick="window.refreshNetwork()" style="padding:5px 10px; font-size:12px;" title="Wi-Fi değiştiyse IP'yi yenile">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
            IP yenile
          </button>
        </h2>
        <div class="kv">
          <div>LAN IP</div><div class="copy" id="conn-lan-ip">${escape(ctx.lanIp)}</div>
          <div>Proxy Host</div><div class="copy" id="conn-proxy-host">${escape(ctx.proxyHost)}</div>
          <div>Proxy Port</div><div class="copy">${escape(String(ctx.proxyPort))}</div>
          <div>Setup URL</div><div class="copy" id="conn-setup-url">${escape(ctx.setupUrl)}</div>
          <div>CA Cert</div>
          <div>
            <a class="btn secondary" style="padding: 6px 12px; font-size:12px;" href="${escape(ctx.caCertUrl)}" download>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              Download Certificate
            </a>
          </div>
        </div>
      </div>
    </div>
    <script>${HOME_SCRIPT}</script>`;
  return layout("Home", body, { activeNav: "home" });
}
