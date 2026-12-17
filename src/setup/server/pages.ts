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
  /** Default Android package name to prefill the Firebase logcat capture form. */
  androidPackageName?: string;
};

const STATUS_SCRIPT = `
// Bank mode: only analytics hosts are decrypted; the app's own (pinned) API
// traffic is tunnelled untouched so it keeps working behind the proxy.
// Every host the phone opened through the proxy, so SDKs on unexpected or
// self-hosted domains (e.g. on-prem Dataroid) can be found and captured.
function renderConnections(list) {
  const box = document.getElementById('conn-list');
  if (!box) return;
  const filterEl = document.getElementById('conn-filter');
  const q = filterEl ? filterEl.value.trim().toLowerCase() : '';
  const rows = (list || []).filter(function (c) { return !q || c.host.indexOf(q) !== -1; });
  setText('conn-count', String((list || []).length));
  box.replaceChildren();
  if (rows.length === 0) {
    const empty = document.createElement('div');
    empty.style.opacity = '.6';
    empty.textContent = (list || []).length ? 'Filtreye uyan adres yok' : 'Henüz bağlantı yok — telefonda uygulamayı kullan';
    box.appendChild(empty);
    return;
  }
  rows.forEach(function (c) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex; align-items:center; gap:8px; padding:5px 0; border-bottom:1px solid var(--border-color);';
    const host = document.createElement('code');
    host.textContent = c.host;
    host.style.cssText = 'flex:1; word-break:break-all;' + (c.host.indexOf('dataroid') !== -1 ? ' color:#fbbf24; font-weight:600;' : '');
    const count = document.createElement('span');
    count.textContent = '×' + c.count;
    count.style.opacity = '.6';
    const pill = document.createElement('span');
    if (c.tlsFailed) { pill.className = 'pill fail'; pill.textContent = 'sabitleme — çözülemiyor'; }
    else if (c.intercepted) { pill.className = 'pill ok'; pill.textContent = 'yakalanıyor'; }
    else { pill.className = 'pill idle'; pill.textContent = 'dokunulmuyor'; }
    row.append(host, count, pill);
    if (c.watched || !c.intercepted) {
      const btn = document.createElement('button');
      btn.textContent = c.watched ? 'Bırak' : 'Yakala';
      btn.style.cssText = 'padding:3px 10px; font-size:12px;';
      btn.onclick = function () { watchHost(c.host, !c.watched, btn); };
      row.appendChild(btn);
    }
    box.appendChild(row);
  });
}

async function watchHost(host, enabled, btn) {
  btn.disabled = true;
  try {
    const r = await (await fetch('/api/proxy/watch-host', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ host: host, enabled: enabled })
    })).json();
    if (r.ok === false) { if (typeof showToast === 'function') showToast('Olmadı: ' + (r.error || ''), 'error'); return; }
    if (typeof showToast === 'function') showToast(enabled
      ? host + ' yakalanıyor — uygulamayı kapatıp yeniden aç, istekler Other sekmesinde'
      : host + ' artık dokunulmadan geçiyor', 'success');
    lastConnections = r.connections; renderConnections(lastConnections);
  } finally { btn.disabled = false; }
}
var lastConnections = [];

async function toggleBankMode(el) {
  el.dataset.busy = '1';
  el.disabled = true;
  try {
    const r = await (await fetch('/api/proxy/analytics-only', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: el.checked })
    })).json();
    if (r.ok === false) {
      el.checked = !el.checked;
      if (typeof showToast === 'function') showToast('Banka modu değiştirilemedi: ' + (r.error || ''), 'error');
    } else if (typeof showToast === 'function') {
      showToast(el.checked
        ? 'Banka modu açık — uygulamayı tamamen kapatıp yeniden aç'
        : 'Banka modu kapalı — tüm trafik çözülüyor', 'success');
    }
  } catch (e) {
    el.checked = !el.checked;
  } finally {
    el.disabled = false;
    delete el.dataset.busy;
  }
}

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
    
    // Show the address the PHONE connects to (LAN IP), not the bind host.
    const phoneHost = (d.setup && d.setup.proxyHost) ? d.setup.proxyHost : d.proxy.host;
    setText('proxy-host', phoneHost + ':' + d.proxy.port);
    setText('captured-count', String(d.proxy.capturedCount));
    lastConnections = d.connections || [];
    renderConnections(lastConnections);
    const bankToggle = document.getElementById('bank-mode');
    if (bankToggle && !bankToggle.dataset.busy) bankToggle.checked = !!d.proxy.analyticsOnly;
    // Keep any proxy-host / lan-ip / setup-url fields on the page in sync so a
    // Wi-Fi change is reflected after an "IP yenile".
    if (d.setup) {
      document.querySelectorAll('[data-conn="proxy-host"]').forEach(function(el){ el.textContent = d.setup.proxyHost; });
      document.querySelectorAll('[data-conn="lan-ip"]').forEach(function(el){ el.textContent = d.setup.lanIp; });
    }
    
    const lastEvText = d.proxy.lastEvent
      ? (d.proxy.lastEvent.vendor + '.' + d.proxy.lastEvent.event + ' @ ' + new Date(d.proxy.lastEvent.receivedAt).toLocaleTimeString())
      : 'no events yet';
    setText('last-event', lastEvText);

    // Android Firebase logcat capture status
    const fb = d.firebaseLogcat || { running: false, eventCount: 0 };
    const fbPill = document.getElementById('pill-firebase');
    if (fbPill) {
      fbPill.className = 'pill ' + (fb.running ? 'ok' : 'idle');
      fbPill.textContent = fb.running ? (fb.discovery ? 'capturing · keşif modu' : 'capturing · sadece firebase') : 'stopped';
    }
    setText('fb-count', String(fb.eventCount || 0));
    if (fb.packageName) setText('fb-package', fb.packageName);
    const fbStartBtn = document.getElementById('fb-start-btn');
    const fbStopBtn = document.getElementById('fb-stop-btn');
    if (fbStartBtn) fbStartBtn.style.display = fb.running ? 'none' : 'inline-flex';
    if (fbStopBtn) fbStopBtn.style.display = fb.running ? 'inline-flex' : 'none';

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
      populateDeviceSelect(d.devices);
      // Auto-load installed packages once a usable device is connected, so the
      // package picker fills without a manual click.
      const hasUsable = d.devices.some(function (x) { return x.state === 'device'; });
      if (hasUsable && typeof loadPackages === 'function' && packagesLoadedFor === '') {
        loadPackages(true);
      }
    }
  } catch (e) {
    console.warn('status fetch failed', e);
  }
}

// Populate the device dropdown from usable (state==='device') devices,
// preserving the current selection. Prefer an ip:port serial as the default
// (cleaner handle than the mDNS *._adb-tls-connect._tcp name for the same phone).
function populateDeviceSelect(devices) {
  const sel = document.getElementById('device-select');
  if (!sel || !Array.isArray(devices)) return;
  const usable = devices.filter(function (d) { return d.state === 'device'; });
  const prev = sel.value;
  if (usable.length === 0) {
    sel.innerHTML = '<option value="">— cihaz yok —</option>';
    return;
  }
  sel.innerHTML = usable.map(function (d) {
    const label = d.serial + (d.model ? (' (' + d.model + ')') : '');
    return '<option value="' + d.serial + '">' + label + '</option>';
  }).join('');
  const stillThere = usable.some(function (d) { return d.serial === prev; });
  if (prev && stillThere) {
    sel.value = prev;
  } else {
    const ipPort = usable.find(function (d) { return /^[0-9.]+:\\d+$/.test(d.serial); });
    sel.value = (ipPort ? ipPort.serial : usable[0].serial);
  }
}

function selectedSerial() {
  const sel = document.getElementById('device-select');
  return sel && sel.value ? sel.value : '';
}

function onPackagePick() {
  const sel = document.getElementById('fb-package-select');
  const input = document.getElementById('fb-package-input');
  if (sel && input && sel.value) input.value = sel.value;
}

async function scanLogcat() {
  const out = document.getElementById('logcat-scan-result');
  if (out) out.textContent = 'Taranıyor…';
  try {
    const serial = selectedSerial();
    const url = '/api/android/logcat-scan' + (serial ? ('?serial=' + encodeURIComponent(serial)) : '');
    const r = await fetch(url, { cache: 'no-store' });
    const d = await r.json();
    if (!d.ok) { if (out) out.textContent = 'Hata: ' + (d.error || ''); return; }
    let txt = 'Son ~4000 logcat satırında:\\n'
      + '  Firebase (FA): ' + d.firebase + '\\n'
      + '  Adjust: ' + d.adjust + '\\n'
      + '  AppsFlyer: ' + d.appsflyer + '\\n';
    if (d.adjust === 0 && d.appsflyer === 0) {
      txt += '\\n→ Adjust/AppsFlyer logu YOK. Bu uygulamanın SDK\\'sı verbose loglamıyor (Firebase gibi global açma yok). Yakalanamaz.';
    } else {
      if ((d.adjustSamples || []).length) txt += '\\nAdjust örnekleri:\\n' + d.adjustSamples.join('\\n');
      if ((d.appsflyerSamples || []).length) txt += '\\nAppsFlyer örnekleri:\\n' + d.appsflyerSamples.join('\\n');
      txt += '\\n\\n(Bu örnekleri bana yapıştır → parser yazayım.)';
    }
    if (out) out.textContent = txt;
  } catch (e) { if (out) out.textContent = 'İstek başarısız: ' + e; }
}

// Persist the "Keşif modu" checkbox across navigation (the page reloads when
// you visit /live and come back, which would otherwise reset it). Also: if
// capture is already running, toggling restarts it in the new mode so the
// change actually takes effect instead of silently doing nothing.
(function initDiscoveryToggle() {
  const cb = document.getElementById('fb-discovery');
  if (!cb) return;
  cb.checked = localStorage.getItem('fb-discovery') === '1';
  cb.addEventListener('change', async function () {
    localStorage.setItem('fb-discovery', cb.checked ? '1' : '0');
    try {
      const r = await fetch('/api/status', { cache: 'no-store' });
      const d = await r.json();
      if (d.firebaseLogcat && d.firebaseLogcat.running) {
        await fetch('/api/android/firebase/stop', { method: 'POST' });
        await startFirebaseCapture();
        showToast(cb.checked ? 'Keşif modu açıldı — yakalama yeniden başladı' : 'Keşif modu kapandı — yakalama yeniden başladı', 'success');
      } else {
        showToast(cb.checked ? 'Keşif modu seçildi (başlatınca etkin olur)' : 'Keşif modu kapatıldı', 'success');
      }
    } catch (e) { /* ignore */ }
  });
})();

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

// Android Firebase/GA4 logcat capture (no proxy/cert)
async function startFirebaseCapture() {
  const btn = document.getElementById('fb-start-btn');
  const input = document.getElementById('fb-package-input');
  if (!btn) return;
  const packageName = input ? input.value.trim() : '';
  if (!packageName) { showToast('Önce uygulamanın paket adını gir', 'error'); return; }
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="border-width:2px; width:12px; height:12px; margin-right:6px;"></span>Başlatılıyor...';
  try {
    const r = await fetch('/api/android/firebase/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packageName: packageName,
        serial: selectedSerial(),
        discovery: !!(document.getElementById('fb-discovery') && document.getElementById('fb-discovery').checked)
      })
    });
    const d = await r.json();
    if (d.ok) {
      showToast('Firebase yakalama başladı: ' + (d.serial || '') + ' · ' + packageName, 'success');
    } else {
      showToast('Başlatılamadı: ' + (d.error || 'bilinmeyen hata'), 'error');
    }
  } catch (e) {
    showToast('İstek başarısız: ' + e, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'Firebase yakalamayı başlat';
    refreshStatus();
  }
}

async function stopFirebaseCapture() {
  const btn = document.getElementById('fb-stop-btn');
  if (btn) { btn.disabled = true; }
  try {
    await fetch('/api/android/firebase/stop', { method: 'POST' });
    showToast('Firebase yakalama durduruldu', 'success');
  } catch (e) {
    showToast('Durdurulamadı: ' + e, 'error');
  } finally {
    if (btn) btn.disabled = false;
    refreshStatus();
  }
}

// Android wireless-debugging QR pairing
let pairPoll = null;
async function startPairing() {
  const btn = document.getElementById('pair-start-btn');
  const qrBox = document.getElementById('pair-qr');
  const statusBox = document.getElementById('pair-status');
  if (!btn) return;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="border-width:2px; width:12px; height:12px; margin-right:6px;"></span>QR hazırlanıyor...';
  try {
    const r = await fetch('/api/android/pair/start', { method: 'POST' });
    const d = await r.json();
    if (!d.ok) { showToast('Eşleştirme başlatılamadı: ' + (d.error || ''), 'error'); return; }
    if (qrBox) {
      qrBox.style.display = 'block';
      // Use the PNG data-URL in an <img> with explicit size — reliably renders
      // on the dark UI, unlike a width-less inline SVG which can collapse to 0.
      const src = d.qrDataUrl || '';
      qrBox.innerHTML = '<img alt="pairing QR" src="' + src + '" style="width:220px; height:220px; display:block; background:#fff; padding:10px; border-radius:8px;" />';
    }
    if (statusBox) statusBox.textContent = d.message || 'QR\\'ı telefonla okut.';
    if (pairPoll) clearInterval(pairPoll);
    pairPoll = setInterval(pollPairing, 1500);
  } catch (e) {
    showToast('İstek başarısız: ' + e, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'QR ile eşleştir';
  }
}

async function pollPairing() {
  const statusBox = document.getElementById('pair-status');
  const qrBox = document.getElementById('pair-qr');
  try {
    const r = await fetch('/api/android/pair/status', { cache: 'no-store' });
    const d = await r.json();
    if (statusBox) statusBox.textContent = stateLabel(d.state) + (d.message ? (' — ' + d.message) : '');
    if (d.state === 'connected') {
      if (pairPoll) { clearInterval(pairPoll); pairPoll = null; }
      if (qrBox) qrBox.style.display = 'none';
      showToast('Cihaz bağlandı' + (d.serial ? (': ' + d.serial) : ''), 'success');
      refreshStatus();
    } else if (d.state === 'failed') {
      if (pairPoll) { clearInterval(pairPoll); pairPoll = null; }
      showToast('Eşleştirme başarısız: ' + (d.message || ''), 'error');
    }
  } catch (e) { /* transient */ }
}

function stateLabel(s) {
  return ({ idle: 'Hazır', waiting_scan: 'QR bekleniyor', pairing: 'Eşleştiriliyor', connecting: 'Bağlanılıyor', connected: 'Bağlandı', failed: 'Başarısız' })[s] || s;
}

async function manualConnect() {
  const input = document.getElementById('manual-connect-input');
  const hostPort = input ? input.value.trim() : '';
  if (!hostPort) { showToast('IP:port gir (örn. 192.168.1.50:37015)', 'error'); return; }
  try {
    const r = await fetch('/api/android/connect', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hostPort })
    });
    const d = await r.json();
    if (d.ok) { showToast('Bağlandı: ' + hostPort, 'success'); loadPackages(); }
    else showToast('Bağlanamadı: ' + (d.error || d.output || ''), 'error');
  } catch (e) { showToast('İstek başarısız: ' + e, 'error'); }
  finally { refreshStatus(); }
}

// Install our CA into the device's SYSTEM trust store (rooted devices). This
// is what lets the proxy decrypt Adjust / Firebase / other SDK HTTPS — those
// apps ignore user-installed certs on Android 7+, so nothing is captured
// without a system cert (the reason traffic shows in HTTP Toolkit but not
// here on a rooted phone).
async function installSystemCert() {
  const btn = document.getElementById('install-cert-btn');
  const out = document.getElementById('install-cert-result');
  if (!btn) return;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="border-width:2px; width:12px; height:12px; margin-right:6px;"></span>Kuruluyor...';
  if (out) { out.style.display = 'block'; out.textContent = 'Cihaza push ediliyor, root isteniyor…'; }
  try {
    const r = await fetch('/api/android/install-cert', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ serial: selectedSerial() })
    });
    const d = await r.json();
    if (d.ok) {
      showToast('CA sistem sertifikası olarak kuruldu ✓', 'success');
    } else {
      showToast('Kurulamadı: ' + (d.error || 'root alınamadı'), 'error');
    }
    if (out) {
      let txt = (d.ok ? '✓ BAŞARILI' : '✗ BAŞARISIZ') + '\\n';
      if (d.androidRelease) txt += 'Android sürümü: ' + d.androidRelease + '\\n';
      if (d.method) txt += 'Yöntem: ' + d.method + '\\n';
      if (d.hash) txt += 'Sertifika dosyası: ' + d.hash + '.0\\n';
      txt += '\\n' + (d.output || d.error || '');
      if (d.ok) {
        txt += '\\n\\n→ Uygulamayı TAMAMEN kapatıp yeniden aç (arka plandan da çıkar). ' +
               'Proxy\\'yi ayarlamayı unutma. Android 14+ ise sistem store APEX\\'e taşındı; ' +
               'çalışmazsa Magisk cert modülü gerekebilir.';
      }
      out.textContent = txt;
    }
  } catch (e) {
    showToast('İstek başarısız: ' + e, 'error');
    if (out) out.textContent = 'İstek başarısız: ' + e;
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'CA\\'yı sisteme kur (root)';
    refreshStatus();
  }
}

// One-click emulator prep: everything the PROXY path needs so ALL vendors
// (Adjust, AppsFlyer, Facebook, …) come through — not just Firebase (which
// arrives via logcat). Runs: start proxy → set emulator proxy → install
// system CA. Emulators are userdebug, so 'adb root' + system cert works.
async function prepareEmulator() {
  const btn = document.getElementById('prep-emu-btn');
  const out = document.getElementById('install-cert-result');
  if (!btn) return;
  btn.disabled = true;
  const orig = btn.innerHTML;
  btn.innerHTML = '<span class="spinner" style="border-width:2px; width:12px; height:12px; margin-right:6px;"></span>Hazırlanıyor...';
  if (out) { out.style.display = 'block'; out.textContent = ''; }
  const log = function (line) { if (out) out.textContent += line + '\\n'; };
  try {
    // 1. Proxy
    log('1/3 Proxy başlatılıyor…');
    try {
      const pr = await (await fetch('/api/proxy/start', { method: 'POST' })).json();
      log(pr.ok === false ? ('   ⚠ ' + (pr.error || 'başlatılamadı')) : ('   ✓ proxy ' + (pr.host || '') + ':' + (pr.port || '')));
    } catch (e) { log('   ⚠ ' + e); }
    // 2. Emulator proxy
    log('2/3 Emülatör proxy ayarı (10.0.2.2)…');
    try {
      const sp = await (await fetch('/api/adb/set-proxy', { method: 'POST' })).json();
      log(sp.ok ? ('   ✓ ' + (sp.serial || '')) : ('   ⚠ ' + (sp.error || 'ayarlanamadı')));
    } catch (e) { log('   ⚠ ' + e); }
    // 3. System CA
    log('3/3 Sistem CA sertifikası kuruluyor…');
    try {
      const ci = await (await fetch('/api/android/install-cert', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ serial: selectedSerial() })
      })).json();
      if (ci.ok) log('   ✓ kuruldu (' + (ci.method || '') + ', Android ' + (ci.androidRelease || '?') + ')');
      else log('   ⚠ ' + (ci.error || 'root alınamadı') + '\\n' + (ci.output || ''));
      log('\\n→ Şimdi test ettiğin uygulamayı TAMAMEN kapatıp yeniden aç. ' +
          'Live debug\\'de Adjust / AppsFlyer / Facebook sekmelerine bak.');
      showToast(ci.ok ? 'Emülatör hazır — uygulamayı yeniden başlat' : 'CA kurulamadı, çıktıya bak', ci.ok ? 'success' : 'error');
    } catch (e) { log('   ⚠ ' + e); }
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
    refreshStatus();
  }
}

var packagesLoadedFor = '';
async function loadPackages(silent) {
  const dl = document.getElementById('fb-package-list');
  const sel = document.getElementById('fb-package-select');
  try {
    const serial = selectedSerial();
    const url = '/api/android/packages' + (serial ? ('?serial=' + encodeURIComponent(serial)) : '');
    const r = await fetch(url, { cache: 'no-store' });
    const d = await r.json();
    if (!d.ok) { if (!silent) showToast('Uygulamalar alınamadı: ' + (d.error || ''), 'error'); return; }
    const pkgs = d.packages || [];
    if (dl) dl.innerHTML = pkgs.map(function (p) { return '<option value="' + p + '"></option>'; }).join('');
    if (sel) {
      const cur = document.getElementById('fb-package-input');
      sel.innerHTML = '<option value="">— uygulama seç (' + pkgs.length + ') —</option>' +
        pkgs.map(function (p) { return '<option value="' + p + '"' + ((cur && cur.value === p) ? ' selected' : '') + '>' + p + '</option>'; }).join('');
    }
    packagesLoadedFor = d.serial || 'x';
    if (!silent) showToast(pkgs.length + ' uygulama listelendi', 'success');
  } catch (e) { if (!silent) showToast('İstek başarısız: ' + e, 'error'); }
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
          <div style="margin-top:12px;">
            <button class="btn secondary" onclick="window.refreshNetwork()" style="padding:6px 12px; font-size:12px;" title="Wi-Fi değiştiyse IP'yi yenile">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
              IP yenile (Wi-Fi değiştiysen)
            </button>
          </div>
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
  const pkg = ctx.androidPackageName && ctx.androidPackageName !== "com.example.app" ? ctx.androidPackageName : "";

  const body = `
    <style>${SETUP_STYLES}</style>

    <div class="card" style="padding-bottom:16px;">
      <h2 style="margin-bottom:6px;">Android — Firebase / GA4 yakalama</h2>
      <p style="color:var(--text-muted); font-size:12px; margin-bottom:16px;">Proxy ve sertifika <strong>gerekmez</strong>. adb ile cihaza bağlanıp Firebase'in kendi debug loglarını okuruz — her Android sürümünde, Play Store'daki release uygulamalarda dahi çalışır. (Sadece Firebase/GA4; diğer vendor'lar release app'lerde bu yolla yakalanamaz.)</p>
      <div class="progress-track"><div class="progress-bar" id="stepper-progress"></div></div>

      <div class="stepper">
        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">1 · Cihazı QR ile eşleştir (kablosuz)</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 12px; line-height:1.5;">Telefonda <strong>Geliştirici Seçenekleri → Kablosuz hata ayıklama → QR kod ile cihaz eşleştir</strong>'i aç. Aşağıdaki butona bas, ekrandaki QR'ı telefonla okut — gerisini biz hallederiz (eşleştirme + bağlantı). USB de kullanabilirsin.</p>
          <div style="display:flex; flex-wrap:wrap; gap:20px; align-items:flex-start;">
            <div>
              <button id="pair-start-btn" onclick="startPairing()">QR ile eşleştir</button>
              <div id="pair-qr" style="margin-top:12px; display:none;"></div>
              <div id="pair-status" style="margin-top:10px; font-size:12px; color:var(--text-muted);"></div>
              <div style="margin-top:12px; display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
                <input id="manual-connect-input" type="text" placeholder="192.168.1.50:37015"
                  style="background:#0b0b0e; border:1px solid var(--border-color); color:#f3f4f6; padding:7px 10px; border-radius:6px; font-size:12px; font-family:monospace; width:170px;" />
                <button class="btn" onclick="manualConnect()" style="font-size:12px;">Elle bağlan</button>
              </div>
              <div style="font-size:11px; color:var(--text-muted); margin-top:4px;">Otomatik bağlanmazsa: telefonda <strong>Kablosuz hata ayıklama</strong> ekranındaki <strong>IP adresi ve Bağlantı Noktası</strong>'nı buraya gir.</div>
            </div>
            <div style="flex:1; min-width:240px;">
              <div style="font-size:12px; color:var(--text-muted); margin-bottom:6px;">Bağlı cihazlar:</div>
              <ul id="devices-list" style="list-style:none; padding:0; margin:0;"><li class="pill idle" style="font-size:11px;">kontrol ediliyor…</li></ul>
            </div>
          </div>
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">2 · Uygulamanın paket adını gir ve yakalamayı başlat</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 12px; line-height:1.5;">Test edeceğin uygulamanın paket adını yaz (örn. <code>com.sirket.uygulama</code>). Başlat'a basınca Firebase debug modu açılır ve event'ler aşağıda canlı akar.</p>
          <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:8px;">
            <label style="font-size:12px; color:var(--text-muted);">Cihaz</label>
            <select id="device-select" onchange="loadPackages()" style="background:#0b0b0e; border:1px solid var(--border-color); color:#f3f4f6; padding:8px 10px; border-radius:6px; font-size:12px; font-family:monospace; min-width:200px;">
              <option value="">— cihaz yok —</option>
            </select>
            <label style="font-size:12px; color:var(--text-muted);">Uygulama</label>
            <select id="fb-package-select" onchange="onPackagePick()" style="background:#0b0b0e; border:1px solid var(--border-color); color:#f3f4f6; padding:8px 10px; border-radius:6px; font-size:12px; font-family:monospace; min-width:240px; flex:1;">
              <option value="">— önce cihaz bağla / Listele'ye bas —</option>
            </select>
            <button class="btn" onclick="loadPackages()" style="font-size:12px;">Listele / Yenile</button>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:8px;">
            <input id="fb-package-input" list="fb-package-list" type="text" placeholder="com.sirket.uygulama (veya yukarıdan seç)" value="${escape(pkg)}"
              style="flex:1; min-width:260px; background:#0b0b0e; border:1px solid var(--border-color); color:#f3f4f6; padding:9px 12px; border-radius:6px; font-size:13px; font-family:monospace;" />
            <datalist id="fb-package-list"></datalist>
            <button id="fb-start-btn" onclick="startFirebaseCapture()">Firebase yakalamayı başlat</button>
            <button id="fb-stop-btn" class="btn" onclick="stopFirebaseCapture()" style="display:none; background:#7f1d1d;">Durdur</button>
          </div>
          <label style="display:flex; align-items:center; gap:8px; font-size:12px; color:var(--text-muted); margin-bottom:8px; cursor:pointer;">
            <input type="checkbox" id="fb-discovery" />
            <span><strong>Keşif modu</strong> — tüm logcat'i tarar (Firebase yapısal + Adjust/AppsFlyer ham olarak "Other"da). Adjust loglarını bulmak için. Daha gürültülü.</span>
          </label>
          <div style="margin-bottom:6px;">
            <button class="btn" onclick="scanLogcat()" style="font-size:12px;">Logcat tara (Adjust/AppsFlyer var mı?)</button>
            <div id="logcat-scan-result" style="font-size:12px; color:var(--text-muted); margin-top:8px; white-space:pre-wrap; font-family:monospace;"></div>
          </div>
          <div class="kv" style="margin-top:8px;">
            <div>Durum</div><div><span class="pill idle" id="pill-firebase">stopped</span> <code id="fb-package">${escape(pkg || "—")}</code></div>
            <div>Yakalanan event</div><div><code id="fb-count">0</code></div>
          </div>
        </div>

        <div class="step-node">
          <div class="step-dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
          <h3 style="margin:0 0 8px; font-size:14px; color:#fff;">3 · Uygulamayı kullan ve event'leri gör</h3>
          <p style="color:var(--text-muted); font-size:13px; margin:0 0 4px; line-height:1.5;">Telefonda uygulamayı aç, birkaç ekran gezin. Event'ler aşağıdaki sayaçta artmalı; detay için <a href="/live">Live debug</a>'a bak (Firebase sekmesi).</p>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
        Rootlu cihaz — tüm SDK'ları proxy ile yakala
      </h2>
      <p style="color:var(--text-muted); font-size:13px; line-height:1.6; margin:0 0 12px;">
        Yukarıdaki Firebase yöntemi sadece Firebase/GA4'ü logcat'ten okur. <strong>Adjust, AppsFlyer, Facebook</strong> vb. için proxy şart — ama Android 7+ uygulamaları <strong>kullanıcı</strong> sertifikasına güvenmez, o yüzden HTTP Toolkit'te gelip burada gelmiyordu. Cihazın rootluysa CA'mızı <strong>sistem</strong> sertifikası olarak kurarsak (HTTP Toolkit'in yaptığı gibi) tüm SDK HTTPS'i çözülür.
      </p>
      <ol style="color:#cbd5e1; font-size:13px; padding-left:18px; line-height:1.7; margin:0 0 14px;">
        <li>Cihazı yukarıdan bağla (USB / kablosuz), rootlu olmalı.</li>
        <li><strong>CA'yı sisteme kur</strong>'a bas (adb root veya Magisk su kullanır).</li>
        <li>Proxy'yi ayarla: emülatörde otomatik, fiziksel cihazda Wi-Fi proxy <code>${escape(ctx.proxyHost)}:${escape(String(ctx.proxyPort))}</code>.</li>
        <li>Uygulamayı tamamen kapatıp aç → <a href="/live">Live debug</a>'da Adjust/AppsFlyer sekmelerine bak.</li>
      </ol>
      <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
        <button id="prep-emu-btn" onclick="prepareEmulator()">⚡ Emülatörü tam hazırla (proxy + sistem CA)</button>
      </div>
      <div style="font-size:11px; color:var(--text-muted); margin:8px 0 4px;">Tek tık: proxy başlat + emülatör proxy'si + sistem CA. Emülatör (userdebug) için en pratiği bu. Fiziksel rootlu cihazda ayrı ayrı da yapabilirsin:</div>
      <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
        <button class="btn secondary" id="install-cert-btn" onclick="installSystemCert()" style="font-size:12px;">CA'yı sisteme kur (root)</button>
        <button class="btn secondary" onclick="runAutoAdbProxy()" style="font-size:12px;">Emülatör proxy'sini ayarla</button>
        <a class="btn secondary" href="${escape(ctx.caCertUrl)}" download style="font-size:12px; padding:8px 12px;">CA .cer indir</a>
      </div>
      <div id="install-cert-result" style="display:none; font-size:12px; color:var(--text-muted); margin-top:12px; white-space:pre-wrap; font-family:monospace; background:rgba(0,0,0,0.2); border:1px solid var(--border-color); border-radius:6px; padding:12px;"></div>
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
              <div>LAN IP</div><div><code data-conn="lan-ip">${escape(ctx.lanIp)}</code></div>
              <div>Proxy Host</div><div class="copy" data-conn="proxy-host">${escape(ctx.proxyHost)}</div>
              <div>Proxy Port</div><div class="copy">${escape(String(ctx.proxyPort))}</div>
            </div>
          </div>
          <div style="margin-top:14px;">
            <button class="btn secondary" onclick="window.refreshNetwork()" style="padding:6px 12px; font-size:12px;" title="Wi-Fi değiştiyse IP'yi yenile">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
              IP yenile
            </button>
            <span style="font-size:11px; color:var(--text-muted); margin-left:8px;">Wi-Fi değiştirdiysen bas — proxy adresi ve QR güncellenir.</span>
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
            <li>Server: <span class="copy" data-conn="proxy-host">${escape(ctx.proxyHost)}</span></li>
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
      <div>Banka modu</div><div>
        <label style="display:flex; gap:8px; align-items:flex-start; cursor:pointer;">
          <input type="checkbox" id="bank-mode" onchange="toggleBankMode(this)" style="margin-top:3px;">
          <span>Sadece analitik trafiğini çöz<br><span style="opacity:.65; font-size:12px;">Banka gibi sertifika sabitleyen (SSL pinning) uygulamalar "internet yok" / "güncelle" diyorsa aç. Firebase, Adjust, Insider… yakalanır; uygulamanın kendi trafiğine dokunulmaz.</span></span>
        </label>
      </div>
      <div>Captured Requests</div><div><strong id="captured-count" style="font-size:14px; color:#a5b4fc;">0</strong></div>
      <div>Last Event</div><div><code id="last-event">no events yet</code></div>
      <div>CA Certificate</div><div><span class="pill idle" id="pill-cert">checking…</span></div>
      <div>ADB Devices</div><div><ul id="devices-list" style="margin:0; padding:0; list-style:none;"></ul></div>
    </div>
    <details style="margin-top:18px;" open>
      <summary style="cursor:pointer; font-weight:600;">Uygulamanın bağlandığı adresler (<span id="conn-count">0</span>)</summary>
      <p style="opacity:.7; font-size:12px; margin:8px 0;">Listede olmayan bir analitik SDK'sını (ör. bankanın kendi sunucusundaki Dataroid) burada bul ve <b>Yakala</b>'ya bas; istekleri Other sekmesine düşer. "dataroid" geçen adresler otomatik yakalanır.</p>
      <input id="conn-filter" placeholder="Filtrele (ör. dataroid, analytics, event)" oninput="renderConnections(lastConnections)" style="width:100%; margin-bottom:8px;">
      <div id="conn-list" style="max-height:340px; overflow:auto; font-size:13px;"></div>
    </details>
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

