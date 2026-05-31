import { layout } from "./styles.js";

export type AiPageContext = {
  tier: "free" | "pro" | "ai";
  settings: { provider: string; hasKey: boolean; model: string; baseUrl?: string; source: string };
};

function escape(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function renderAi(ctx: AiPageContext): string {
  const body = ctx.tier === "ai" ? unlockedBody(ctx) : lockedBody();
  return layout("AI Validate", body, { activeNav: "ai" });
}

function lockedBody(): string {
  return `
    <div class="card" style="max-width:640px; margin:0 auto; text-align:center; padding:32px;">
      <div style="font-size:34px; margin-bottom:8px;">✨</div>
      <h2 style="margin:0 0 10px;">AI Spec Validation — AI lisansı gerekli</h2>
      <p style="color:var(--text-muted); font-size:14px; line-height:1.6; margin:0 auto 20px; max-width:480px;">
        Test case dökümanını (Swift / Kotlin / JS / tablo / serbest metin — ne olursa) yapıştır;
        AI bunu yapısal bir spec'e çevirsin, sen onayla, sonra yakalanan event'leri otomatik
        doğrulayalım. Hangi event eksik, hangi parametre yanlış tipte veya kuralı bozuyor — sana söylesin.
      </p>
      <a class="btn" href="/license">AI lisansını aç →</a>
    </div>
  `;
}

function unlockedBody(ctx: AiPageContext): string {
  const keyState = ctx.settings.hasKey
    ? `<span class="pill ok" style="font-size:10px;">kayıtlı (${escape(ctx.settings.source)})</span>`
    : `<span class="pill warn" style="font-size:10px;">eksik</span>`;

  return `
    <style>
      .ai-grid { display:grid; grid-template-columns: 1fr; gap:16px; }
      .ai-row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
      .ai-row input, .ai-row select { background:#0b0e14; color:#fff; border:1px solid var(--border-color); border-radius:8px; padding:8px 10px; font-size:13px; }
      #ai-doc { width:100%; min-height:240px; background:#0b0e14; color:#e5e7eb; border:1px solid var(--border-color); border-radius:8px; padding:12px; font-family:'JetBrains Mono',monospace; font-size:12px; line-height:1.5; resize:vertical; }
      .spec-event { border:1px solid var(--border-color); border-radius:10px; margin-bottom:12px; overflow:hidden; }
      .spec-event > summary { cursor:pointer; padding:12px 14px; display:flex; align-items:center; gap:10px; background:rgba(255,255,255,0.02); }
      .spec-event .ev-name { font-weight:700; color:#fff; }
      .spec-tbl { width:100%; border-collapse:collapse; font-size:12px; }
      .spec-tbl th, .spec-tbl td { text-align:left; padding:7px 12px; border-top:1px solid rgba(255,255,255,0.05); vertical-align:top; }
      .spec-tbl th { color:var(--text-muted); font-size:10px; text-transform:uppercase; letter-spacing:0.04em; }
      .tag { display:inline-block; padding:1px 6px; border-radius:5px; font-size:10px; font-weight:600; }
      .tag.item { background:rgba(96,165,250,0.12); color:#93c5fd; }
      .tag.event { background:rgba(167,139,250,0.12); color:#c4b5fd; }
      .tag.fixed { background:rgba(52,211,153,0.12); color:#6ee7b7; }
      .tag.dynamic { background:rgba(148,163,184,0.12); color:#cbd5e1; }
      .tag.req { background:rgba(248,113,113,0.12); color:#fca5a5; }
      .rule-li { font-size:12px; color:#fcd34d; padding:3px 0; }
      .muted { color:var(--text-muted); }
      .vf-bar { display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:12px; }
      .cov-track { flex:1; min-width:160px; height:8px; background:rgba(255,255,255,0.06); border-radius:99px; overflow:hidden; }
      .cov-fill { height:100%; background:#34d399; border-radius:99px; transition:width .3s ease; }
      .vf-step { display:flex; align-items:flex-start; gap:10px; padding:10px 12px; border:1px solid rgba(255,255,255,0.06); border-radius:8px; margin-bottom:8px; }
      .vf-step.pass { border-color:rgba(52,211,153,0.3); }
      .vf-step.fail { border-color:rgba(248,113,113,0.3); }
      .vf-step.wait { opacity:0.65; }
      .vf-checks { margin:6px 0 0; padding:0; list-style:none; font-size:12px; }
      .vf-checks li.failed { color:#f87171; padding:2px 0; }
    </style>

    <h2 style="margin:0 0 4px;">AI Spec Validation</h2>
    <p class="muted" style="margin:0 0 18px; font-size:13px;">Faz 1: dökümanı spec'e çevir ve gözden geçir. (Canlı karşılaştırma + rapor sonraki adım.)</p>

    <div class="card" style="margin-bottom:16px;">
      <h3 style="margin:0 0 12px; font-size:13px;">AI sağlayıcı (kendi anahtarın · BYOK) ${keyState}</h3>
      <div class="ai-row" style="margin-bottom:8px;">
        <select id="ai-provider" title="sağlayıcı">
          <option value="gemini" ${ctx.settings.provider === "gemini" ? "selected" : ""}>Gemini (Google AI Studio)</option>
          <option value="openai" ${ctx.settings.provider === "openai" ? "selected" : ""}>OpenAI-uyumlu (OpenRouter / gateway)</option>
          <option value="anthropic" ${ctx.settings.provider === "anthropic" ? "selected" : ""}>Anthropic (Claude)</option>
        </select>
        <input id="ai-model" type="text" value="${escape(ctx.settings.model)}" style="width:240px;" title="model" placeholder="model" />
      </div>
      <div class="ai-row" id="ai-base-row" style="margin-bottom:8px; ${ctx.settings.provider === "openai" ? "" : "display:none;"}">
        <input id="ai-base" type="text" value="${escape(ctx.settings.baseUrl ?? "")}" placeholder="base URL — örn. https://openrouter.ai/api/v1" style="flex:1; min-width:320px;" />
      </div>
      <div class="ai-row">
        <input id="ai-key" type="password" placeholder="API anahtarını yapıştır" style="flex:1; min-width:260px;" />
        <button class="btn" id="ai-save">Kaydet</button>
      </div>
      <p class="muted" style="font-size:11px; margin:10px 0 0;">
        Anahtar yalnızca senin makinende saklanır (<code>~/.analytics-test/ai-settings.json</code>) ve doküman çevirisi için
        <b>doküman başına bir kez</b> kullanılır. Event karşılaştırması tamamen yerel/bedava çalışır.
        Gemini anahtarı <code>AIza…</code>, OpenRouter/gateway <code>sk-…</code> + base URL, Anthropic <code>sk-ant-…</code>.
      </p>
    </div>

    <div class="card">
      <h3 style="margin:0 0 12px; font-size:13px;">Case dökümanı</h3>
      <textarea id="ai-doc" placeholder="Swift / Kotlin / JS snippet, tablo veya serbest metin — neyse yapıştır..."></textarea>
      <div class="ai-row" style="margin-top:12px;">
        <button class="btn" id="ai-parse">Spec'e çevir</button>
        <span id="ai-state" class="muted" style="font-size:12px;"></span>
      </div>
    </div>

    <div id="ai-result" style="margin-top:16px;"></div>

    <script>${SCRIPT}</script>
  `;
}

const SCRIPT = `
(function () {
  function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  var currentSpec = null;
  var vfSince = null, vfTimer = null;

  var providerSel = document.getElementById('ai-provider');
  if (providerSel) providerSel.addEventListener('change', function () {
    var row = document.getElementById('ai-base-row');
    if (row) row.style.display = providerSel.value === 'openai' ? '' : 'none';
  });

  var saveBtn = document.getElementById('ai-save');
  if (saveBtn) saveBtn.addEventListener('click', function () {
    var apiKey = document.getElementById('ai-key').value.trim();
    var model = document.getElementById('ai-model').value.trim();
    var provider = document.getElementById('ai-provider').value;
    var baseEl = document.getElementById('ai-base');
    var baseUrl = baseEl ? baseEl.value.trim() : '';
    fetch('/api/ai/settings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: provider, apiKey: apiKey || undefined, model: model || undefined, baseUrl: baseUrl })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.ok) { showToast('Ayarlar kaydedildi', 'success'); document.getElementById('ai-key').value = ''; }
      else showToast('Kaydedilemedi', 'error');
    }).catch(function (e) { showToast('Hata: ' + e, 'error'); });
  });

  // --- live verification (deterministic engine, no AI) ---
  function renderEval(ev) {
    var box = document.getElementById('ai-verify-result');
    if (!box) return;
    var cov = ev.coverage;
    var pct = cov.specced ? Math.round(cov.fired / cov.specced * 100) : 0;
    var summary = '<div class="vf-bar"><div class="cov-track"><div class="cov-fill" style="width:' + pct + '%"></div></div>' +
      '<span class="muted" style="font-size:12px;">' + cov.fired + '/' + cov.specced + ' event türü geldi · ' +
      '<span style="color:#34d399;">' + ev.totals.passed + ' ✓</span> · ' +
      '<span style="color:#f87171;">' + ev.totals.failed + ' ✗</span> · ' +
      '<span>' + ev.totals.missing + ' bekliyor</span></span></div>';
    var rows = ev.results.map(function (r) {
      var cls = r.status === 'pass' ? 'pass' : (r.status === 'missing' ? 'wait' : 'fail');
      var icon = r.status === 'pass' ? '✅' : (r.status === 'missing' ? '⏳' : '❌');
      var seen = {}; var list = '';
      (r.occurrences || []).forEach(function (o) {
        (o.failedChecks || []).forEach(function (c) {
          var label = (c.scope === 'item' ? 'item.' : '') + c.key;
          var line = '✗ ' + label + ': ' + c.message;
          if (!seen[line]) { seen[line] = 1; list += '<li class="failed">' + esc(line) + '</li>'; }
        });
      });
      return '<div class="vf-step ' + cls + '"><span>' + icon + '</span>' +
        '<div style="flex:1;"><b>' + esc(r.event) + '</b> ' +
        (r.vendor ? '<span class="evt-vendor v-' + esc(r.vendor) + '">' + esc(r.vendor) + '</span> ' : '') +
        '<span class="muted" style="font-size:11px;">' + (r.status === 'missing' ? 'henüz gelmedi' : (r.firedCount + ' kez')) + '</span>' +
        (list ? '<ul class="vf-checks">' + list + '</ul>' : '') + '</div></div>';
    }).join('');
    box.innerHTML = summary + rows;
  }

  function pollEval() {
    if (!currentSpec || !vfSince) return;
    fetch('/api/ai/evaluate', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ spec: currentSpec, since: vfSince })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.ok) renderEval(d.evaluation);
    }).catch(function () {});
  }

  window.__aiStartVerify = function () {
    if (!currentSpec) return;
    vfSince = new Date().toISOString();
    document.getElementById('ai-vf-state').textContent = 'İzleniyor — telefonda case\\'leri dene…';
    document.getElementById('ai-vf-start').disabled = true;
    document.getElementById('ai-vf-stop').disabled = false;
    pollEval();
    vfTimer = setInterval(pollEval, 2000);
  };
  window.__aiStopVerify = function () {
    if (vfTimer) clearInterval(vfTimer); vfTimer = null;
    document.getElementById('ai-vf-start').disabled = false;
    document.getElementById('ai-vf-stop').disabled = true;
    document.getElementById('ai-vf-state').textContent = 'Durduruldu.';
  };

  window.__aiDownload = function (format) {
    if (!currentSpec) { showToast('Önce bir spec çıkar', 'error'); return; }
    fetch('/api/ai/report?format=' + format, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ spec: currentSpec, since: vfSince || undefined })
    }).then(function (res) {
      if (res.status === 402) {
        window.showPopup({ icon:'🔒', title:'AI lisansı gerekli', message:'Rapor AI lisansında açılır.', actions:[{label:'Lisansı Aç', primary:true, href:'/license'},{label:'Kapat'}] });
        return null;
      }
      if (!res.ok) { showToast('Rapor üretilemedi (' + res.status + ')', 'error'); return null; }
      return res.blob();
    }).then(function (blob) {
      if (!blob) return;
      var href = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = href;
      a.download = 'spec-report-' + new Date().toISOString().replace(/[:.]/g,'-') + (format === 'csv' ? '.csv' : '.html');
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(href); }, 2000);
      showToast((format === 'csv' ? 'CSV' : 'Rapor') + ' indirildi', 'success');
    }).catch(function (e) { showToast('Hata: ' + e, 'error'); });
  };

  function renderSpec(spec) {
    currentSpec = spec;
    var verify = '<div class="card" style="margin-bottom:12px;">' +
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">' +
      '<h3 style="margin:0; font-size:13px;">Canlı doğrulama</h3>' +
      '<a class="btn secondary" href="/live" style="padding:4px 10px; font-size:11px;">Live debug →</a></div>' +
      '<div class="vf-bar"><button class="btn" id="ai-vf-start" onclick="__aiStartVerify()">Doğrulamayı Başlat</button>' +
      '<button class="btn secondary" id="ai-vf-stop" onclick="__aiStopVerify()" disabled>Durdur</button>' +
      '<button class="btn secondary" onclick="__aiDownload(\\'html\\')">Rapor (HTML)</button>' +
      '<button class="btn secondary" onclick="__aiDownload(\\'csv\\')">CSV indir</button>' +
      '<span id="ai-vf-state" class="muted" style="font-size:12px;"></span></div>' +
      '<p class="muted" style="font-size:11px; margin:8px 0 0;">Başlat\\'a bas, sonra telefonda case\\'leri elle dene. Araç yakalanan event\\'leri spec\\'le karşılaştırıp ✅/❌ gösterir. (Karşılaştırma yerel/bedava.)</p>' +
      '<div id="ai-verify-result" style="margin-top:12px;"></div></div>';

    var head = verify + '<div class="card" style="margin-bottom:12px;"><div style="display:flex; justify-content:space-between; align-items:center;">' +
      '<h3 style="margin:0; font-size:13px;">Çıkarılan spec — gözden geçir</h3>' +
      '<span class="muted" style="font-size:11px;">' + (spec.app ? esc(spec.app) + ' · ' : '') + spec.events.length + ' event</span></div>' +
      (spec.notes ? '<p class="muted" style="font-size:12px; margin:10px 0 0;">' + esc(spec.notes) + '</p>' : '') + '</div>';

    var events = spec.events.map(function (ev) {
      var rows = (ev.params || []).map(function (p) {
        var matchTag = p.match === 'fixed'
          ? '<span class="tag fixed">fixed' + (p.equals !== undefined ? '=' + esc(p.equals) : '') + '</span>'
          : '<span class="tag dynamic">dynamic</span>';
        return '<tr>' +
          '<td><code>' + esc(p.key) + '</code></td>' +
          '<td><span class="tag ' + (p.scope || 'event') + '">' + (p.scope || 'event') + '</span></td>' +
          '<td>' + esc(p.type || '—') + '</td>' +
          '<td>' + (p.required ? '<span class="tag req">zorunlu</span>' : 'opsiyonel') + '</td>' +
          '<td>' + matchTag + '</td>' +
          '<td class="muted">' + esc(p.note || '') + '</td>' +
        '</tr>';
      }).join('');
      var rules = (ev.rules || []).map(function (r) {
        var rhs = r.right !== undefined ? (r.rightKind === 'param' ? '<code>' + esc(r.right) + '</code>' : esc(r.right)) : '';
        return '<li class="rule-li">⚖ <code>' + esc(r.left) + '</code> ' + esc(r.op) + ' ' + rhs +
          (r.scope === 'item' ? ' <span class="tag item">item</span>' : '') +
          (r.note ? ' <span class="muted">— ' + esc(r.note) + '</span>' : '') + '</li>';
      }).join('');
      return '<details class="spec-event" open>' +
        '<summary><span class="ev-name">' + esc(ev.event) + '</span>' +
          (ev.vendor ? '<span class="evt-vendor v-' + esc(ev.vendor) + '">' + esc(ev.vendor) + '</span>' : '') +
          '<span class="muted" style="font-size:11px;">' + (ev.params ? ev.params.length : 0) + ' param' +
          (ev.rules && ev.rules.length ? ' · ' + ev.rules.length + ' kural' : '') + '</span></summary>' +
        '<table class="spec-tbl"><thead><tr><th>key</th><th>scope</th><th>tip</th><th>zorunlu</th><th>eşleşme</th><th>not</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table>' +
        (rules ? '<ul style="margin:0; padding:10px 14px; list-style:none; border-top:1px solid rgba(255,255,255,0.05);">' + rules + '</ul>' : '') +
      '</details>';
    }).join('');

    document.getElementById('ai-result').innerHTML = head + events;
  }

  var parseBtn = document.getElementById('ai-parse');
  if (parseBtn) parseBtn.addEventListener('click', function () {
    var doc = document.getElementById('ai-doc').value;
    if (!doc.trim()) { showToast('Önce bir döküman yapıştır', 'error'); return; }
    parseBtn.disabled = true;
    document.getElementById('ai-state').textContent = 'AI çeviriyor…';
    fetch('/api/ai/parse', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ doc: doc })
    }).then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); })
      .then(function (res) {
        parseBtn.disabled = false;
        document.getElementById('ai-state').textContent = '';
        if (res.status === 402) {
          window.showPopup({ icon:'🔒', title:'AI lisansı gerekli', message: res.body.error || 'Bu özellik AI lisansında açılır.', actions:[{label:'Lisansı Aç', primary:true, href:'/license'},{label:'Kapat'}] });
          return;
        }
        if (!res.body || !res.body.ok) {
          window.showPopup({ icon:'⚠️', title:'Çevrilemedi', message: (res.body && res.body.error) || 'Bilinmeyen hata' });
          return;
        }
        renderSpec(res.body.spec);
        showToast('Spec çıkarıldı', 'success');
      }).catch(function (e) {
        parseBtn.disabled = false;
        document.getElementById('ai-state').textContent = '';
        window.showPopup({ icon:'⚠️', title:'Hata', message: String(e) });
      });
  });
})();
`;
