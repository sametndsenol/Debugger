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
    document.getElementById('btn-start').style.display = running ? 'none' : '';
    document.getElementById('btn-stop').style.display = running ? '' : 'none';
    if (running) {
      indicator.className = 'status-indicator active';
      statusText.textContent = 'Running';
      statusText.style.color = '#34d399';
    } else {
      indicator.className = 'status-indicator';
      statusText.textContent = 'Stopped';
      statusText.style.color = '#f87171';
    }

    // Show the address the PHONE uses (LAN IP), not the bind host (0.0.0.0).
    const phoneHost = (s.setup && s.setup.proxyHost) ? s.setup.proxyHost : s.proxy.host;
    setText('proxy-host', phoneHost + ':' + s.proxy.port);
    setText('captured-count', String(s.proxy.capturedCount));

    // Keep the Connection card in sync (IP can change when Wi-Fi changes).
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
      certPill.textContent = s.cert.present ? 'ready' : 'missing';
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
  .intro { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
  .intro p { margin: 0; font-size: 15px; color: var(--text-main); }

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

`;

export function renderHome(ctx: HomeContext): string {
  const body = `
    <style>${HOME_STYLES}</style>
    
    <div class="intro">
      <p>See the analytics events your app sends, as it sends them.</p>
      <div class="row">
        <a class="btn" href="/live">Open Live debug</a>
        <a class="btn secondary" href="/setup">Set up a device</a>
      </div>
    </div>

    <div class="grid2">
      <div class="card" style="display:flex; flex-direction:column; justify-content:space-between;">
        <div>
          <h2>
            Proxy
          </h2>
          <div class="status-indicator-wrapper">
            <div class="status-indicator" id="proxy-indicator"></div>
            <span style="font-weight:600; font-size:14px;" id="proxy-status-text">Checking…</span>
          </div>
          <div class="kv">
            <div>Listening on</div><div><code id="proxy-host">--</code></div>
            <div>Captured requests</div><div><strong id="captured-count" style="font-size:15px;">0</strong></div>
            <div>Last event</div><div><code id="last-event">no events yet</code></div>
            <div>CA cert</div><div><span class="pill idle" id="pill-cert">checking…</span></div>
          </div>
        </div>
        <p style="margin-top:24px; margin-bottom:0; display:flex; gap:10px;">
          <button id="btn-start" onclick="proxyAction('start')">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
            Start Proxy
          </button>
          <button id="btn-stop" class="btn secondary" style="display:none;" onclick="proxyAction('stop')">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><rect x="4" y="4" width="16" height="16" rx="2"></rect></svg>
            Stop Proxy
          </button>
        </p>
      </div>

      <div class="card" id="distribution-card" style="display:none;">
        <h2>
          Events by vendor
        </h2>
        <div id="distribution-bars" style="margin-top:14px;"></div>
      </div>

      <div class="card">
        <h2 style="justify-content:space-between;">
          <span style="display:flex; align-items:center; gap:8px;">
            Connection
          </span>
          <button class="btn secondary" onclick="window.refreshNetwork()" style="padding:5px 10px; font-size:12px;" title="Refresh the IP if your Wi-Fi changed">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
            Refresh IP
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
