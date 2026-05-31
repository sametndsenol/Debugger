import { layout, escape } from "./styles.js";
import { renderQr } from "../qr.js";

export type SetupContext = {
  lanIp: string;
  proxyHost: string;
  proxyPort: number;
  webPort: number;
  setupUrl: string;
  deepLinkUrl: string;
  caCertUrl: string;
  certPresent: boolean;
  certFingerprint?: string;
};

const STATUS_SCRIPT = `
async function refreshStatus() {
  try {
    const r = await fetch('/api/status', { cache: 'no-store' });
    const d = await r.json();
    
    // Update proxy pills
    const proxyPill = document.getElementById('pill-proxy');
    if (proxyPill) {
      proxyPill.className = 'pill ' + (d.proxy.running ? 'ok' : 'fail');
      proxyPill.textContent = d.proxy.running ? 'running' : 'stopped';
    }
    
    setText('proxy-host', d.proxy.host + ':' + d.proxy.port);
    setText('captured-count', String(d.proxy.capturedCount));
    
    const lastEvText = d.proxy.lastEvent 
      ? (d.proxy.lastEvent.vendor + '.' + d.proxy.lastEvent.event + ' @ ' + new Date(d.proxy.lastEvent.receivedAt).toLocaleTimeString()) 
      : 'no events yet';
    setText('last-event', lastEvText);

    // Update CA Cert Pill
    const certPill = document.getElementById('pill-cert');
    if (certPill) {
      certPill.className = d.cert.present ? 'pill ok' : 'pill warn';
      certPill.textContent = d.cert.present ? 'installed (host)' : 'missing';
    }
    
    if (d.cert.fingerprint) setText('cert-fp', d.cert.fingerprint);
    
    // Update ADB devices list & auto proxy section
    const dl = document.getElementById('devices-list');
    const adbCard = document.getElementById('adb-auto-card');
    if (dl && Array.isArray(d.devices)) {
      if (d.devices.length === 0) {
        dl.innerHTML = '<li class="pill idle" style="font-size:11px;">no adb devices online</li>';
        if (adbCard) adbCard.style.display = 'none';
      } else {
        dl.innerHTML = d.devices.map(x => {
          const isDev = x.state === 'device';
          const indicator = isDev 
            ? '<span class="status-indicator active" style="width:8px; height:8px; display:inline-block; margin-right:6px;"></span>' 
            : '<span class="status-indicator" style="width:8px; height:8px; display:inline-block; margin-right:6px;"></span>';
          return '<li style="display:flex; align-items:center; margin-bottom:6px; color:#f3f4f6; font-size:12px;">' + 
            indicator + ' <code style="margin-right:8px; font-weight:700;">' + x.serial + '</code> ' + (x.model ? ('(' + x.model + ')') : '') + 
            ' · <span class="pill ' + (isDev ? 'ok' : 'warn') + '" style="font-size:9px; padding:1px 6px;">' + x.state + '</span>' + 
          '</li>';
        }).join('');
        
        if (adbCard) adbCard.style.display = 'block';
      }
    }
  } catch (e) {
    console.warn('status fetch failed', e);
  }
}

function setText(id, t) { const el = document.getElementById(id); if (el) el.textContent = t; }

refreshStatus();
setInterval(refreshStatus, 2500);

async function testConnection() {
  const btn = document.getElementById('test-btn');
  const out = document.getElementById('test-result');
  if (!btn || !out) return;
  btn.disabled = true; 
  btn.innerHTML = '<span class="spinner" style="border-width:2px; width:12px; height:12px; margin-right:8px;"></span>Testing...';
  try {
    const r = await fetch('/api/test-connection', { method: 'POST' });
    const d = await r.json();
    out.innerHTML = '<div class="pill ' + (d.ready ? 'ok' : 'warn') + '" style="margin-bottom:12px; font-size:12px;">' + 
      (d.ready ? '✓ Device is Ready' : '⚠️ ' + d.missing.length + ' check(s) pending') + '</div>' +
      '<ul style="margin:0; padding-left:16px; font-size:13px; color:#cbd5e1; list-style:none;">' + 
        d.checks.map(c => '<li style="margin-bottom:6px; display:flex; align-items:center; gap:8px;">' + 
          '<span class="pill ' + (c.status === 'pass' ? 'ok' : 'fail') + '" style="font-size:9px; padding:2px 6px; width:45px; justify-content:center;">' + c.status + '</span> ' + 
          '<span>' + c.label + (c.detail ? ' — <em style="color:var(--text-muted); font-size:12px;">' + c.detail + '</em>' : '') + '</span>' + 
        '</li>').join('') + 
      '</ul>';
  } catch (e) {
    out.textContent = 'test failed: ' + e;
  } finally {
    btn.disabled = false; 
    btn.textContent = 'Test connection';
  }
}

// Stepper checklist state persistence
document.addEventListener('DOMContentLoaded', () => {
  const path = window.location.pathname;
  const platform = path.includes('android') ? 'android' : path.includes('ios') ? 'ios' : null;
  if (!platform) return;

  const stepper = document.querySelector('.stepper');
  if (!stepper) return;

  // Only the numbered checklist steps count toward progress. The dynamic
  // "emulator detected" card (#adb-auto-card) is not a checklist step and is
  // hidden until an emulator shows up, so it is excluded here.
  const steps = Array.prototype.filter.call(
    stepper.querySelectorAll('.step-node'),
    (n) => n.id !== 'adb-auto-card'
  );
  const progressBar = document.getElementById('stepper-progress');

  function updateProgress() {
    let completedCount = 0;
    steps.forEach((step, idx) => {
      const isCompleted = localStorage.getItem(platform + '-step-' + idx) === 'true';
      step.classList.toggle('completed', isCompleted);
      if (isCompleted) completedCount++;
    });
    if (progressBar && steps.length > 0) {
      const pct = Math.round((completedCount / steps.length) * 100);
      progressBar.style.width = pct + '%';
    }
  }

  steps.forEach((step, idx) => {
    const dot = step.querySelector('.step-dot');
    if (dot) {
      dot.addEventListener('click', () => {
        const wasCompleted = step.classList.contains('completed');
        localStorage.setItem(platform + '-step-' + idx, !wasCompleted);
        updateProgress();
        showToast(wasCompleted ? 'Step marked incomplete' : 'Step completed!', 'success');
      });
    }
  });

  updateProgress();
});

// Auto-configure ADB proxy
async function runAutoAdbProxy() {
  const btn = document.getElementById('auto-adb-btn');
  if (!btn) return;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="border-width:2px; width:12px; height:12px;"></span> Configuring...';
  try {
    const r = await fetch('/api/adb/set-proxy', { method: 'POST' });
    const d = await r.json();
    if (d.ok) {
      showToast('Successfully configured HTTP proxy for ' + d.serial, 'success');
      btn.innerHTML = '✓ Proxy Configured';
      btn.style.background = '#10b981';
    } else {
      showToast('Error configuring proxy: ' + d.error, 'error');
      btn.innerHTML = 'Auto-configure Proxy';
    }
  } catch (e) {
    showToast('Failed to connect to device', 'error');
    btn.innerHTML = 'Auto-configure Proxy';
  } finally {
    btn.disabled = false;
  }
}
`;

const SETUP_STYLES = `
  .platform-card {
    background: #18181b;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    padding: 24px;
    text-align: center;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .platform-card:hover {
    border-color: var(--border-hover);
    background: rgba(255, 255, 255, 0.02);
  }
  .platform-card svg {
    margin-bottom: 16px;
  }
  .platform-title {
    font-size: 15px;
    font-weight: 600;
    color: #fff;
    margin-bottom: 8px;
  }
  .platform-desc {
    font-size: 13px;
    color: var(--text-muted);
    line-height: 1.5;
  }
  
  .progress-track {
    background: rgba(255, 255, 255, 0.05);
    height: 4px;
    border-radius: 99px;
    margin-bottom: 24px;
    overflow: hidden;
  }
  .progress-bar {
    background: #10b981;
    height: 100%;
    width: 0%;
    border-radius: 99px;
    transition: width 0.3s ease;
  }

  .spinner {
    display: inline-block;
    width: 16px;
    height: 16px;
    border: 2px solid rgba(255,255,255,0.2);
    border-radius: 50%;
    border-top-color: #fff;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  .status-indicator {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: #ef4444;
    display: inline-block;
  }
  .status-indicator.active {
    background: #10b981;
  }

  /* Dynamic emulator action card inside the stepper (not a checklist step). */
  .step-node.adb-card {
    background: rgba(16, 185, 129, 0.06);
    border: 1px solid rgba(16, 185, 129, 0.25);
    border-radius: 8px;
    padding: 14px 16px;
  }
`;

export async function renderPicker(ctx: SetupContext): Promise<string> {
  const qr = await renderQr(ctx.setupUrl);
  const body = `
    <style>${SETUP_STYLES}</style>
    <div class="grid2" style="margin-bottom: 24px;">
      <a href="/setup/android" style="text-decoration:none;">
        <div class="platform-card">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>
          <div class="platform-title">Android Setup</div>
          <div class="platform-desc">3 adım: aynı Wi-Fi + proxy, CA sertifikasını kur, bağlantıyı test et.</div>
        </div>
      </a>
      <a href="/setup/ios" style="text-decoration:none;">
        <div class="platform-card">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2"><path d="M12 2a10 10 0 0 1 10 10c0 5.523-4.477 10-10 10S2 17.523 2 12c0-2.4 1.35-4.4 2.5-5.5"></path><path d="M12 6V2M16.5 7.5L19.5 4.5M7.5 7.5L4.5 4.5"></path></svg>
          <div class="platform-title">iOS Setup</div>
          <div class="platform-desc">Profili kur, sertifikaya tam güven ver, Wi-Fi proxy'sini elle ayarla.</div>
        </div>
      </a>
    </div>

    <div class="grid2">
      <div class="card">
        <h2>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22 6 12 13 2 6"></polyline></svg>
          Phone QR Onboarding
        </h2>
        <p style="color:var(--text-muted); font-size:13px; margin-bottom:20px; line-height:1.6;">Scan this QR with your mobile camera to load instructions and cert installation flows directly on the phone. Make sure both computer and phone are on the same Wi-Fi network.</p>
        <div style="display:flex; justify-content:center; margin-bottom:14px;">
          <div class="qr-container">${qr.svg}</div>
        </div>
        <div style="text-align:center;">
          <div class="copy">${escape(ctx.setupUrl)}</div>
        </div>
      </div>

      <div class="card">
        <h2>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
          Live Status
        </h2>
        ${renderStatusBlock()}
      </div>
    </div>
    <script>${STATUS_SCRIPT}</script>`;
  return layout("Pick a device", body, { activeNav: "setup" });
}

export async function renderAndroidPage(ctx: SetupContext): Promise<string> {
  const setupQr = await renderQr(ctx.setupUrl + "android");

  const body = `
    <style>${SETUP_STYLES}</style>
    
    <div class="card" style="padding-bottom:16px;">
      <h2 style="margin-bottom:6px;">Android Setup checklist</h2>
      <p style="color:var(--text-muted); font-size:12px; margin-bottom:16px;">Click on step nodes to mark them completed. Progress is saved locally.</p>
      <div class="progress-track"><div class="progress-bar" id="stepper-progress"></div></div>
      
      <div class="stepper">
        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">1 · Telefonu aynı Wi-Fi'ye bağla ve proxy'yi gir</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">Telefon ile bu bilgisayar <strong>aynı Wi-Fi ağında</strong> olmalı. Telefonda <strong>Ayarlar → Wi-Fi → (ağına uzun bas) → Ağı değiştir → Gelişmiş → Proxy → Manuel</strong> yolundan aşağıdaki değerleri gir. (QR'ı kamerayla okutursan bu sayfa telefonda da açılır.)</p>
          <div style="display:flex; flex-wrap:wrap; gap:20px; align-items:center;">
            <div class="qr-container">${setupQr.svg}</div>
            <div class="kv" style="flex:1; min-width:240px;">
              <div>Proxy Host (Sunucu)</div><div class="copy">${escape(ctx.proxyHost)}</div>
              <div>Proxy Port</div><div class="copy">${escape(String(ctx.proxyPort))}</div>
              <div>Setup URL</div><div class="copy">${escape(ctx.setupUrl + "android")}</div>
            </div>
          </div>
        </div>

        <div class="step-node adb-card" id="adb-auto-card" style="display:none;">
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">Emülatör algılandı — proxy'yi otomatik ayarla</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">Çalışan bir Android emülatörü bulundu. Sistem HTTP proxy ayarını senin için otomatik yapabiliriz (fiziksel telefonda gerekmez).</p>
          <button id="auto-adb-btn" onclick="runAutoAdbProxy()">Emülatör proxy'sini otomatik ayarla</button>
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">2 · Sertifikayı indir, kur ve güven</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">HTTPS trafiğini okuyabilmek için CA sertifikasını telefona kur: <strong>Ayarlar → Güvenlik → Şifreleme ve kimlik bilgileri → Sertifika yükle → CA sertifikası</strong> ve indirdiğin dosyayı seç.</p>
          <div style="display:flex; align-items:center; gap:12px; margin-bottom:8px;">
            <a class="btn" href="${escape(ctx.caCertUrl)}" download>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              Sertifikayı indir
            </a>
            <span class="pill ${ctx.certPresent ? "ok" : "warn"}" id="pill-cert">${ctx.certPresent ? "ready" : "missing"}</span>
          </div>
          ${ctx.certFingerprint ? `<div style="font-size:12px; color:var(--text-muted); margin-top:8px;">SHA-1: <code id="cert-fp">${escape(ctx.certFingerprint)}</code></div>` : ""}
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">3 · Uygulamayı aç ve bağlantıyı test et</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 4px; line-height:1.5;">Test edeceğin uygulamayı telefonda aç ve birkaç ekran gezin. Aşağıdaki <strong>Live Connection Checker</strong>'da event'lerin geldiğini gör, sonra <a href="/live">Live debug</a>'da incele.</p>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
        Live Connection Checker
      </h2>
      ${renderStatusBlock(true)}
    </div>
    <script>${STATUS_SCRIPT}</script>`;

  return layout("Android setup", body, { activeNav: "setup" });
}

export async function renderIosPage(ctx: SetupContext): Promise<string> {
  const setupQr = await renderQr(ctx.setupUrl + "ios");
  const body = `
    <style>${SETUP_STYLES}</style>
    
    <div class="card" style="padding-bottom:16px;">
      <h2 style="margin-bottom:6px;">iOS Setup checklist</h2>
      <p style="color:var(--text-muted); font-size:12px; margin-bottom:16px;">Click on step nodes to mark them completed. Progress is saved locally.</p>
      <div class="progress-track"><div class="progress-bar" id="stepper-progress"></div></div>
      
      <div class="stepper">
        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">1 · Load onboarding on iOS</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">Scan this QR with your iPhone camera to load the cert installation setup on Safari.</p>
          <div style="display:flex; flex-wrap:wrap; gap:20px; align-items:center;">
            <div class="qr-container">${setupQr.svg}</div>
            <div class="kv" style="flex:1; min-width:240px;">
              <div>Setup URL</div><div class="copy">${escape(ctx.setupUrl + "ios")}</div>
              <div>LAN IP</div><div><code>${escape(ctx.lanIp)}</code></div>
              <div>Proxy Host</div><div class="copy">${escape(ctx.proxyHost)}</div>
              <div>Proxy Port</div><div class="copy">${escape(String(ctx.proxyPort))}</div>
            </div>
          </div>
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">2 · Download mitmproxy CA Profile</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">Tap the download button inside iOS Safari. Safari will request permission to download a Configuration Profile.</p>
          <div style="display:flex; align-items:center; gap:12px; margin-bottom:8px;">
            <a class="btn" href="${escape(ctx.caCertUrl)}" download>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              Download Profile
            </a>
            <span class="pill ${ctx.certPresent ? "ok" : "warn"}" id="pill-cert">${ctx.certPresent ? "ready" : "missing"}</span>
          </div>
          ${ctx.certFingerprint ? `<div style="font-size:12px; color:var(--text-muted); margin-top:8px;">SHA-1 fingerprint: <code id="cert-fp">${escape(ctx.certFingerprint)}</code></div>` : ""}
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">3 · Install iOS Profile</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">Open <strong>Settings → General → VPN & Device Management</strong>. Select the downloaded <em>mitmproxy</em> certificate profile and follow prompts to install.</p>
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">4 · Enable Full Trust</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">Navigate to <strong>Settings → General → About → Certificate Trust Settings</strong>. Toggle the <em>mitmproxy</em> root certificate option to ON. (Applies to HTTPS decryptions).</p>
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">5 · Configure Manual Wi-Fi Proxy</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 14px; line-height:1.5;">iOS requires manual configuration to route network traffic to mitmproxy.</p>
          <ol style="color:#cbd5e1; font-size:13px; padding-left:18px; line-height:1.6;">
            <li>Go to <strong>Settings → Wi-Fi</strong>. Tap the (i) info button next to your Wi-Fi name.</li>
            <li>Scroll down and select <strong>HTTP Proxy → Configure Proxy → Manual</strong>.</li>
            <li>Server: <span class="copy">${escape(ctx.proxyHost)}</span></li>
            <li>Port: <span class="copy">${escape(String(ctx.proxyPort))}</span></li>
            <li>Leave authentication <strong>OFF</strong>. Tap Save.</li>
          </ol>
        </div>

      </div>
    </div>

    <div class="card">
      <h2>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
        Live Connection Checker
      </h2>
      ${renderStatusBlock(true)}
    </div>
    <script>${STATUS_SCRIPT}</script>`;

  return layout("iOS setup", body, { activeNav: "setup" });
}

function renderStatusBlock(showTestBtn = false): string {
  return `
    <div class="kv">
      <div>Proxy Status</div><div><span class="pill idle" id="pill-proxy">checking…</span> <code id="proxy-host">--</code></div>
      <div>Captured Requests</div><div><strong id="captured-count" style="font-size:14px; color:#a5b4fc;">0</strong></div>
      <div>Last Event</div><div><code id="last-event">no events yet</code></div>
      <div>CA Certificate</div><div><span class="pill idle" id="pill-cert">checking…</span></div>
      <div>ADB Devices</div><div><ul id="devices-list" style="margin:0; padding:0; list-style:none;"></ul></div>
    </div>
    ${showTestBtn ? `
      <p style="margin-top:20px; display:flex; gap:12px;">
        <button id="test-btn" onclick="testConnection()">Test connection</button>
      </p>
      <div id="test-result" style="margin-top:16px; background:rgba(255,255,255,0.02); border:1px solid var(--border-color); border-radius:10px; padding:14px; display:none;"></div>
      <script>
        // Reveal result panel once loaded
        const observer = new MutationObserver(function() {
          const res = document.getElementById('test-result');
          if(res && res.innerHTML.trim() !== '') {
            res.style.display = 'block';
          }
        });
        document.addEventListener('DOMContentLoaded', () => {
          const res = document.getElementById('test-result');
          if(res) observer.observe(res, { childList: true });
        });
      </script>
    ` : ""}`;
}

