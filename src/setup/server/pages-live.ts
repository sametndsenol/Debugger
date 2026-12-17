import { layout } from "./styles.js";

const LIVE_SCRIPT = `
const state = {
  vendorsByTab: {
    analytics: ['firebase', 'ga4'],
    adjust:    ['adjust'],
    appsflyer: ['appsflyer'],
    facebook:  ['facebook'],
    tiktok:    ['tiktok'],
    insider:   ['insider'],
    amplitude: ['amplitude'],
    dataroid:  ['dataroid'],
    other:     ['unknown']
  },
  activeTab: 'analytics',
  // Dataroid ships performance (apm:httpCall) + config fetches alongside real
  // events; hidden by default so the tab reads like an event stream.
  hideDataroidNoise: true,
  paramSearch: '',
  events: [],         // newest first, capped at 500 client-side
  selectedId: null,
  lastSeen: null,
  paused: false,
  search: '',
  soundEnabled: false,
  lastCount: 0,
  velocityBuckets: Array(30).fill(0)
};

function $(id) { return document.getElementById(id); }

function activeVendors() {
  return state.vendorsByTab[state.activeTab];
}

function switchTab(tab) {
  state.activeTab = tab;
  state.events = [];
  state.lastSeen = null;
  state.selectedId = null;
  document.querySelectorAll('.tab-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  const noise = $('dataroid-noise-wrap');
  if (noise) noise.style.display = tab === 'dataroid' ? 'flex' : 'none';
  const adj = $('adjust-csv-wrap');
  if (adj) adj.style.display = tab === 'adjust' ? 'flex' : 'none';
  render();
  void poll();
}

async function poll() {
  if (state.paused) return;
  const vendors = activeVendors().join(',');
  const url = '/api/live/events?vendors=' + encodeURIComponent(vendors) +
              '&limit=200' +
              (state.lastSeen ? '&since=' + encodeURIComponent(state.lastSeen) : '');
  try {
    const r = await fetch(url, { cache: 'no-store' });
    const d = await r.json();
    if (Array.isArray(d.events) && d.events.length > 0) {
      // Audio Chime on new event
      if (state.lastSeen && state.soundEnabled) {
        playBeep();
      }

      // Add a 'new-arrival' flag to newly received events for entrance animations
      const animatedEvents = d.events.map(ev => ({ ...ev, isNew: true }));

      // Prepends new events and caps at 500
      state.events = animatedEvents.concat(state.events).slice(0, 500);
      
      const newest = state.events[0];
      if (newest && newest.receivedAt) state.lastSeen = newest.receivedAt;
      
      render();

      // Clear the isNew flag shortly after rendering to prevent animation repeating
      setTimeout(() => {
        state.events.forEach(ev => ev.isNew = false);
      }, 500);
    } else if (state.events.length === 0) {
      render();
    }
  } catch (e) {
    console.warn('poll failed', e);
  }
}

// Synth beep using Web Audio API
function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    
    osc.type = 'sine';
    osc.frequency.setValueAtTime(600, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(300, ctx.currentTime + 0.12);
    
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
    
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch(e) {
    console.warn('Audio context blocked or unsupported', e);
  }
}

// --- Adjust token -> event name (from the dashboard's CSV export) ---------
// Stored in localStorage so the mapping survives restarts.
var ADJUST_KEY = 'adjustTokenNames';
function loadAdjustNames() {
  try { return JSON.parse(localStorage.getItem(ADJUST_KEY) || '{}') || {}; } catch (e) { return {}; }
}
var adjustNames = loadAdjustNames();

function adjustTokenOf(evt) {
  if (!evt || evt.vendor !== 'adjust') return null;
  var p = evt.params || {};
  var t = p.token || p.event_token;
  if (!t && evt.event && evt.event.indexOf('event:') === 0) t = evt.event.slice(6);
  return t ? String(t) : null;
}
function adjustNameOf(evt) {
  var t = adjustTokenOf(evt);
  return t ? (adjustNames[t] || null) : null;
}

// Minimal CSV parser (quoted fields, "" escapes, comma/semicolon).
function parseCsv(text) {
  var NL = String.fromCharCode(10), CR = String.fromCharCode(13);
  var firstLine = text.split(NL)[0] || '';
  var sep = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  var rows = [], row = [], cell = '', q = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else { q = false; } }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === NL) { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== CR) cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
}

function importAdjustCsv(file) {
  var reader = new FileReader();
  reader.onload = function () {
    var text = String(reader.result || '');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    var rows = parseCsv(text);
    if (!rows.length) { showToast('CSV boş görünüyor', 'error'); return; }
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    var ti = head.indexOf('token'), ni = head.indexOf('name');
    var start = 1;
    if (ti === -1 || ni === -1) { ti = 0; ni = 1; start = 0; }
    var added = 0;
    for (var i = start; i < rows.length; i++) {
      var tok = (rows[i][ti] || '').trim(), name = (rows[i][ni] || '').trim();
      if (tok && name) { adjustNames[tok] = name; added++; }
    }
    localStorage.setItem(ADJUST_KEY, JSON.stringify(adjustNames));
    updateAdjustStatus();
    render();
    showToast(added + ' Adjust event adı yüklendi', added ? 'success' : 'error');
  };
  reader.readAsText(file);
}

function clearAdjustNames() {
  adjustNames = {};
  localStorage.removeItem(ADJUST_KEY);
  updateAdjustStatus();
  render();
  showToast('Adjust event adları temizlendi', 'success');
}

function updateAdjustStatus() {
  var n = Object.keys(adjustNames).length;
  var el = $('adjust-csv-status');
  if (el) el.textContent = n ? (n + ' token eşleşmesi') : 'eşleşme yok';
  var clr = $('adjust-csv-clear');
  if (clr) clr.style.display = n ? '' : 'none';
}

// --- Search inside the selected event's parameters ----------------------
function applyParamSearch() {
  var q = (state.paramSearch || '').trim().toLowerCase();
  var root = $('detail');
  if (!root) return;
  var shown = 0;
  root.querySelectorAll('details.param-group').forEach(function (g) {
    var any = false;
    g.querySelectorAll('tbody > tr').forEach(function (tr) {
      var hit = !q || tr.textContent.toLowerCase().indexOf(q) !== -1;
      tr.style.display = hit ? '' : 'none';
      if (hit) { any = true; shown++; }
    });
    g.style.display = any || !q ? '' : 'none';
    if (q && any) g.open = true;
  });
  var info = $('param-search-info');
  if (info) info.textContent = q ? (shown + ' eşleşme') : '';
}

// --- Drag-to-reorder vendor tabs (order kept in localStorage) ----------
var TAB_ORDER_KEY = 'liveTabOrder';
function applySavedTabOrder() {
  var bar = document.querySelector('.tab-bar');
  if (!bar) return;
  var saved;
  try { saved = JSON.parse(localStorage.getItem(TAB_ORDER_KEY) || '[]'); } catch (e) { saved = []; }
  if (!Array.isArray(saved)) return;
  saved.forEach(function (tab) {
    var b = bar.querySelector('.tab-btn[data-tab="' + tab + '"]');
    if (b) bar.appendChild(b);
  });
  // tabs added in newer versions (not in the saved order) keep their place at the end
  bar.querySelectorAll('.tab-btn').forEach(function (b) {
    if (saved.indexOf(b.dataset.tab) === -1) bar.appendChild(b);
  });
}
function saveTabOrder() {
  var order = Array.prototype.map.call(document.querySelectorAll('.tab-bar .tab-btn'), function (b) { return b.dataset.tab; });
  localStorage.setItem(TAB_ORDER_KEY, JSON.stringify(order));
}
function setupTabDrag() {
  var bar = document.querySelector('.tab-bar');
  if (!bar) return;
  var dragging = null;
  bar.querySelectorAll('.tab-btn').forEach(function (b) {
    b.setAttribute('draggable', 'true');
    b.addEventListener('dragstart', function (e) {
      dragging = b;
      b.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', b.dataset.tab); } catch (err) {}
    });
    b.addEventListener('dragend', function () {
      b.classList.remove('dragging');
      bar.querySelectorAll('.drop-before,.drop-after').forEach(function (x) { x.classList.remove('drop-before', 'drop-after'); });
      dragging = null;
      saveTabOrder();
    });
    b.addEventListener('dragover', function (e) {
      if (!dragging || dragging === b) return;
      e.preventDefault();
      var rect = b.getBoundingClientRect();
      var after = e.clientX > rect.left + rect.width / 2;
      bar.querySelectorAll('.drop-before,.drop-after').forEach(function (x) { x.classList.remove('drop-before', 'drop-after'); });
      b.classList.add(after ? 'drop-after' : 'drop-before');
    });
    b.addEventListener('drop', function (e) {
      if (!dragging || dragging === b) return;
      e.preventDefault();
      var rect = b.getBoundingClientRect();
      var after = e.clientX > rect.left + rect.width / 2;
      bar.insertBefore(dragging, after ? b.nextSibling : b);
    });
  });
}

function matchesSearch(evt) {
  if (state.hideDataroidNoise && evt.vendor === 'dataroid' && /^(apm:|config:|collect:)/.test(evt.event || '')) return false;
  if (!state.search) return true;
  const q = state.search.toLowerCase();
  if (evt.event && evt.event.toLowerCase().includes(q)) return true;
  var adjName = adjustNameOf(evt);
  if (adjName && adjName.toLowerCase().includes(q)) return true;
  if (evt.vendor && evt.vendor.toLowerCase().includes(q)) return true;
  try {
    if (JSON.stringify(evt.params).toLowerCase().includes(q)) return true;
  } catch (e) { /* skip */ }
  return false;
}

// Custom JSON syntax highlighter
function highlightJson(jsonObj) {
  const jsonStr = JSON.stringify(jsonObj, null, 2);
  return jsonStr.replace(/("(\\\\u[a-zA-Z0-9]{4}|\\\\[^u]|[^\\\\"])*"(\\s*:)?|\\b(true|false|null)\\b|-?\\d+(?:\\.\\d*)?(?:[eE][+-]?\\d+)?)/g, function (match) {
    let cls = 'number';
    if (/^"/.test(match)) {
      if (/:$/.test(match)) {
        cls = 'key';
        return '<span class="hl-' + cls + '">' + match.replace(/:$/, '') + '</span>:';
      } else {
        cls = 'string';
      }
    } else if (/true|false/.test(match)) {
      cls = 'boolean';
    } else if (/null/.test(match)) {
      cls = 'null';
    }
    return '<span class="hl-' + cls + '">' + match + '</span>';
  });
}

// --- Parameter grouping (per vendor) -------------------------------------
// Splits a flat params bag into ordered semantic sections so the detail
// panel reads like a data-person spec sheet, not a JSON dump.

const FIREBASE_ECOM_KEYS = new Set([
  'items','currency','value','transaction_id','affiliation','tax','shipping','coupon',
  'payment_type','shipping_tier','item_list_id','item_list_name',
  'referrer_item_list_id','referrer_item_list_name',
  'promotion_id','promotion_name','creative_name','creative_slot',
  'location_id','index','quantity'
]);
const FIREBASE_SCREEN_KEYS = new Set([
  'screen_name','screen_class','_sn','_sc','_pn','_pc'
]);

const ADJUST_ATTRIBUTION_KEYS = new Set([
  'attribution','tracker_token','tracker_name','network','campaign','adgroup',
  'creative','click_label','adid','deeplink','referrer','raw_referrer','click_time'
]);
const ADJUST_REVENUE_KEYS = new Set([
  'revenue','currency','event_token','token','partner_params_parsed','callback_params','partner_params','event_count'
]);
const ADJUST_IDENTITY_KEYS = new Set([
  'gps_adid','idfa','idfv','android_uuid','web_uuid','adid','android_id','imei','persistent_ios_uuid','attribution_id','google_ad_id'
]);
const ADJUST_DEVICE_KEYS = new Set([
  'os_name','os_version','os_build','device_name','device_type','device_manufacturer',
  'package_name','app_version','app_version_short','app_token','bundle_id',
  'country','language','region','environment','sdk_version','platform',
  'cpu_type','display_width','display_height','hardware_name','tracking_enabled','timezone'
]);
function isAdjustTimestampKey(k) {
  return k.endsWith('_at') || k.startsWith('session_') || k === 'last_interval' || k === 'time_spent' || k === 'queue_size';
}

function groupParams(vendor, params) {
  const remaining = Object.assign({}, params || {});
  const groups = [];
  function pull(predicate) {
    const out = {};
    for (const k of Object.keys(remaining)) {
      if (predicate(k)) { out[k] = remaining[k]; delete remaining[k]; }
    }
    return out;
  }
  function push(title, icon, entries, opts) {
    if (Object.keys(entries).length === 0) return;
    groups.push({ title: title, icon: icon, entries: entries,
      highlight: !!(opts && opts.highlight), collapsed: !!(opts && opts.collapsed) });
  }

  if (vendor === 'firebase' || vendor === 'ga4') {
    const ecom    = pull(function(k){ return FIREBASE_ECOM_KEYS.has(k); });
    const user    = pull(function(k){ return k === '_uid' || k.indexOf('cd_') === 0 || k.indexOf('user_') === 0; });
    const screen  = pull(function(k){ return FIREBASE_SCREEN_KEYS.has(k); });
    const internals = pull(function(k){ return k.charAt(0) === '_'; });
    push('Ecommerce',       '🛒', ecom,      { highlight: true });
    push('User Properties', '👤', user);
    push('Screen / Context','📺', screen);
    push('Other',           '📦', remaining);
    push('SDK Internals',   '🔧', internals, { collapsed: true });
    return groups;
  }

  if (vendor === 'adjust') {
    const attribution = pull(function(k){ return ADJUST_ATTRIBUTION_KEYS.has(k); });
    const revenue    = pull(function(k){ return ADJUST_REVENUE_KEYS.has(k); });
    const identity   = pull(function(k){ return ADJUST_IDENTITY_KEYS.has(k); });
    const device     = pull(function(k){ return ADJUST_DEVICE_KEYS.has(k); });
    const timestamps = pull(isAdjustTimestampKey);
    push('Attribution',     '🎯', attribution, { highlight: true });
    push('Revenue / Event', '🛒', revenue, { highlight: true });
    push('Identity',        '👤', identity);
    push('Device & App',    '📱', device);
    push('Other',           '📦', remaining);
    push('Timestamps',      '⏱️', timestamps, { collapsed: true });
    return groups;
  }

  if (vendor === 'facebook') {
    const ecom = pull(function(k){
      return k === '_valueToSum' || k === 'fb_currency' || k === 'currency' ||
             k === 'fb_content_type' || k === 'fb_content_id' || k === 'fb_content' ||
             k === 'fb_num_items' || k === 'fb_order_id' || k === 'fb_description' ||
             k === 'value_to_sum' || k === 'content_type' || k === 'content_id';
    });
    const identity = pull(function(k){
      return k === 'advertiser_id' || k === 'anon_id' || k === 'app_user_id' ||
             k === 'attribution' || k === 'advertiser_tracking_enabled' ||
             k === 'application_tracking_enabled' || k === 'limit_event_usage';
    });
    const device = pull(function(k){
      return k === 'extinfo' || k === 'bundle_short_version' || k === 'bundle_id' ||
             k === 'platform' || k === 'sdk_version' || k === 'os' || k === 'device';
    });
    const meta = pull(function(k){
      return k === 'event' || k === 'event_log_em' || k === 'event_log_ec' ||
             k === 'access_token' || k === 'format' || k === 'sdk' || k === 'endpoint_path' ||
             k === 'kind' || k === 'note' || k === 'decoded' || k === 'body_bytes' ||
             k === 'content_encoding' || k === 'content_type';
    });
    push('Revenue / Event', '🛒', ecom, { highlight: true });
    push('Identity',        '👤', identity);
    push('Device & App',    '📱', device);
    push('Other',           '📦', remaining);
    push('SDK Meta',        '🔧', meta, { collapsed: true });
    return groups;
  }

  if (vendor === 'appsflyer') {
    const ecom = pull(function(k){
      return k === 'af_revenue' || k === 'revenue' || k === 'af_currency' || k === 'currency' ||
             k === 'af_price' || k === 'price' || k === 'af_quantity' || k === 'quantity' ||
             k === 'af_content_id' || k === 'af_content_type' || k === 'af_content' ||
             k === 'af_order_id' || k === 'af_receipt_id' || k === 'af_coupon_code' ||
             k === 'af_tax' || k === 'af_shipping' || k === 'af_param_1' || k === 'af_param_2';
    });
    const identity = pull(function(k){
      return k === 'uid' || k === 'appsflyerUID' || k === 'appsflyer_uid' || k === 'idfa' ||
             k === 'idfv' || k === 'advertisingId' || k === 'android_id' || k === 'cuid' ||
             k === 'customerUserId' || k === 'customer_user_id' || k === 'imei' ||
             k === 'appsflyerKey' || k === 'app_id' || k === 'appid' || k === 'devkey';
    });
    const device = pull(function(k){
      return k === 'device_data' || k === 'deviceData' || k === 'model' || k === 'brand' ||
             k === 'manufacturer' || k === 'sdk' || k === 'sdk_version' || k === 'platform' ||
             k === 'platformextension' || k === 'lang' || k === 'lang_code' || k === 'country' ||
             k === 'carrier' || k === 'operator' || k === 'network' || k === 'firstLaunchDate' ||
             k === 'appVersionName' || k === 'app_version_code' || k === 'app_version' ||
             k === 'operator_carrier' || k === 'cpu_abi' || k === 'screen_size';
    });
    const timestamps = pull(function(k){
      return k === 'eventTime' || k === 'event_time' || k === 'timestamp' ||
             k === 'installTime' || k === 'install_time' || k === 'firstLaunchDate' ||
             k === 'sessionStartTime' || k.endsWith('_at');
    });
    const meta = pull(function(k){
      return k === 'af_events_api' || k === 'af_v' || k === 'af_v2' || k === 'event_session' ||
             k === 'session_id' || k === 'counter' || k === 'iaecounter' || k === 'launch_counter' ||
             k === 'endpoint_path' || k === 'decoded' || k === 'body_bytes';
    });
    push('Revenue / Event', '🛒', ecom, { highlight: true });
    push('Identity',        '👤', identity);
    push('Device & App',    '📱', device);
    push('Other',           '📦', remaining);
    push('Timestamps',      '⏱️', timestamps, { collapsed: true });
    push('SDK Meta',        '🔧', meta, { collapsed: true });
    return groups;
  }

  if (vendor === 'tiktok') {
    const ecom = pull(function(k){
      return k === 'value' || k === 'currency' || k === 'price' || k === 'quantity' ||
             k === 'content_id' || k === 'content_type' || k === 'content_name' ||
             k === 'content_category' || k === 'order_id' || k === 'contents' || k === 'description';
    });
    const identity = pull(function(k){
      return k === 'idfa' || k === 'idfv' || k === 'gaid' || k === 'advertising_id' ||
             k === 'external_id' || k === 'anonymous_id' || k === 'app_id' || k === 'access_token';
    });
    const device = pull(function(k){
      return k === 'platform' || k === 'os' || k === 'os_version' || k === 'device_model' ||
             k === 'device_brand' || k === 'app_version' || k === 'sdk_version' ||
             k === 'country' || k === 'language' || k === 'timezone';
    });
    push('Revenue / Event', '🛒', ecom, { highlight: true });
    push('Identity',        '👤', identity);
    push('Device & App',    '📱', device);
    push('Other',           '📦', remaining);
    return groups;
  }

  if (vendor === 'amplitude') {
    const ecom = pull(function(k){
      return k === 'revenue' || k === '$revenue' || k === 'price' || k === 'quantity' ||
             k === 'productId' || k === 'revenueType' || k === 'currency' || k === '$currency' ||
             k === 'value' || k === 'order_id' || k === 'product_id';
    });
    const userprops = pull(function(k){ return k === 'user_properties'; });
    const meta = pull(function(k){
      return k === 'session_id' || k === 'event_id' || k === 'insert_id' || k === 'library' ||
             k === 'sequence_number' || k === 'endpoint_path' || k === 'decoded' || k === 'body_bytes';
    });
    push('Revenue / Event', '🛒', ecom, { highlight: true });
    push('User Properties', '👤', userprops);
    push('Event Properties','📦', remaining);
    push('SDK Meta',        '🔧', meta, { collapsed: true });
    return groups;
  }

  if (vendor === 'insider') {
    const ecom = pull(function(k){
      return k === 'amount' || k === 'revenue' || k === 'currency' || k === 'currency_code' ||
             k === 'unit_price' || k === 'unit_sale_price' || k === 'price' || k === 'total' ||
             k === 'quantity' || k === 'product_id' || k === 'product_name' || k === 'taxonomy' ||
             k === 'event_group_id' || k === 'order_id' || k === 'cart' || k === 'products';
    });
    const identity = pull(function(k){
      return k === 'uuid' || k === 'insider_id' || k === 'identifiers' || k === 'udid' ||
             k === 'ios_ifa' || k === 'ios_ifv' || k === 'gaid' || k === 'android_id' ||
             k === 'advertising_id' || k === 'idfa' || k === 'user_id' || k === 'email' ||
             k === 'phone_number' || k === 'custom';
    });
    const device = pull(function(k){
      return k === 'platform' || k === 'os' || k === 'os_name' || k === 'os_version' ||
             k === 'device' || k === 'device_model' || k === 'model' || k === 'brand' ||
             k === 'carrier' || k === 'locale' || k === 'language' || k === 'timezone' ||
             k === 'app_version' || k === 'sdk_version' || k === 'app_name';
    });
    push('Revenue / Event', '🛒', ecom, { highlight: true });
    push('Identity',        '👤', identity);
    push('Device & App',    '📱', device);
    push('Other',           '📦', remaining);
    return groups;
  }

  if (vendor === 'dataroid') {
    const superProps = pull(function(k){ return k === 'super_properties'; });
    const session = pull(function(k){
      return k === 'session_id' || k === 'session_duration_ms' || k === 'event_id';
    });
    const app = pull(function(k){
      return k === 'app_package' || k === 'app_version' || k === 'app_build' || k === 'sdk_version' ||
             k === 'language' || k === 'country' || k === 'timezone';
    });
    push('Event Attributes', '📦', remaining, { highlight: true });
    push('Super Properties', '👤', superProps);
    push('Session',          '⏱', session);
    push('App & SDK',        '📱', app, { collapsed: true });
    return groups;
  }

  if (vendor === 'unknown') {
    const meta = pull(function(k){
      return k === 'method' || k === 'path' || k === 'contentType' || k === 'bodyBytes';
    });
    push('Request Meta',    '🔧', meta);
    push('Other',           '📦', remaining);
    return groups;
  }

  push('Parameters', '📦', remaining);
  return groups;
}

// Stash key + value on the row so a right-click can copy them. The value is
// JSON-encoded (strings become quoted JSON) and HTML-attribute-escaped.
function rowCopyAttrs(key, val) {
  var enc;
  try { enc = JSON.stringify(val); } catch (e) { enc = '""'; }
  return 'data-pk="' + escapeHtml(key) + '" data-pv="' + escapeHtml(enc) + '"';
}

function renderValueCell(val) {
  if (val == null) return '<span class="hl-null">null</span>';
  if (Array.isArray(val) || typeof val === 'object') return '<pre class="json-pre">' + highlightJson(val) + '</pre>';
  if (typeof val === 'string') return '<span class="hl-string">"' + escapeHtml(val) + '"</span>';
  if (typeof val === 'number') return '<span class="hl-number">' + val + '</span>';
  if (typeof val === 'boolean') return '<span class="hl-boolean">' + val + '</span>';
  return escapeHtml(String(val));
}

function renderItemsArray(items) {
  if (!Array.isArray(items)) return renderValueCell(items);
  return '<div class="items-list">' + items.map(function (it, idx) {
    if (!it || typeof it !== 'object') return '<div class="item-card">' + renderValueCell(it) + '</div>';
    const head = (it.item_id || it.item_name)
      ? '<span class="item-head-id">' + escapeHtml(String(it.item_id || '')) + '</span>' +
        (it.item_name ? ' <span class="item-head-name">' + escapeHtml(String(it.item_name)) + '</span>' : '')
      : '<span class="item-head-id">item ' + (idx + 1) + '</span>';
    const rows = Object.entries(it).map(function (kv) {
      return '<tr ' + rowCopyAttrs(kv[0], kv[1]) + '><td><code>' + escapeHtml(kv[0]) + '</code></td><td>' + renderValueCell(kv[1]) + '</td></tr>';
    }).join('');
    return '<details class="item-card" open>' +
      '<summary><span class="item-idx">#' + (idx + 1) + '</span> ' + head + '</summary>' +
      '<table class="param-table"><tbody>' + rows + '</tbody></table>' +
    '</details>';
  }).join('') + '</div>';
}

function renderGroup(group) {
  const count = Object.keys(group.entries).length;
  const rows = Object.entries(group.entries).map(function (kv) {
    const key = kv[0];
    const val = kv[1];
    if (key === 'items' && Array.isArray(val)) {
      return '<tr class="row-items"><td colspan="2">' +
        '<div class="row-items-label">items <span class="badge-count">' + val.length + '</span></div>' +
        renderItemsArray(val) +
      '</td></tr>';
    }
    return '<tr ' + rowCopyAttrs(key, val) + '><td><code>' + escapeHtml(key) + '</code></td><td>' + renderValueCell(val) + '</td></tr>';
  }).join('');
  return '<details class="param-group' + (group.highlight ? ' highlight' : '') + '"' +
    (group.collapsed ? '' : ' open') + '>' +
    '<summary><span class="group-icon">' + group.icon + '</span>' +
      '<span class="group-title">' + escapeHtml(group.title) + '</span>' +
      '<span class="badge-count">' + count + '</span>' +
    '</summary>' +
    '<table class="param-table"><tbody>' + rows + '</tbody></table>' +
  '</details>';
}

// --- Raw request body (so normal POSTs show their payload) ---------------
function decodeB64Utf8(b64) {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch (e) { return null; }
}
function looksBinary(s) {
  const n = Math.min(s.length, 512);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const c = s.charCodeAt(i);
    if (c === 0xfffd) bad++;
    else if (c < 9 || (c > 13 && c < 32)) bad++;
  }
  return n > 0 && bad / n > 0.05;
}
function renderBodyRows(text) {
  const t = text.trim();
  // JSON?
  if (t.charAt(0) === '{' || t.charAt(0) === '[') {
    try { return { kind: 'json', html: '<pre class="json-pre">' + highlightJson(JSON.parse(t)) + '</pre>' }; }
    catch (e) { /* not JSON */ }
  }
  // form-urlencoded (key=value&key=value)?
  if (t.indexOf('=') > -1 && /^[^\\s]+=[^\\s]*(&[^\\s]+=[^\\s]*)*$/.test(t)) {
    const rows = t.split('&').map(function (p) {
      const i = p.indexOf('=');
      let k = i < 0 ? p : p.slice(0, i);
      let v = i < 0 ? '' : p.slice(i + 1);
      try { k = decodeURIComponent(k.replace(/\\+/g, ' ')); } catch (e) {}
      try { v = decodeURIComponent(v.replace(/\\+/g, ' ')); } catch (e) {}
      return '<tr ' + rowCopyAttrs(k, v) + '><td><code>' + escapeHtml(k) + '</code></td><td>' + renderValueCell(v) + '</td></tr>';
    }).join('');
    return { kind: 'form', html: '<table class="param-table"><tbody>' + rows + '</tbody></table>' };
  }
  return { kind: 'text', html: '<pre class="json-pre">' + escapeHtml(text) + '</pre>' };
}
function renderRawBody(evt) {
  const raw = evt.raw || {};
  let text = raw.bodyText;
  if (!text && raw.bodyBase64) text = decodeB64Utf8(raw.bodyBase64);
  const approxBytes = raw.bodyBase64 ? Math.floor(raw.bodyBase64.length * 3 / 4) : (text ? text.length : 0);
  if (!text) return '';
  let inner, label;
  if (looksBinary(text)) {
    label = 'ikili';
    inner = '<div style="color:var(--text-muted); font-size:12px; padding:8px 12px;">[ikili veri · ~' + approxBytes + ' bayt] — yapısal parametreler yukarıda çözüldü.</div>';
  } else {
    const b = renderBodyRows(text);
    label = b.kind;
    inner = b.html;
  }
  return '<details class="param-group" open>' +
    '<summary><span class="group-icon">📄</span>' +
      '<span class="group-title">Ham İstek Gövdesi</span>' +
      '<span class="badge-count">' + label + '</span>' +
    '</summary>' + inner +
  '</details>';
}

function render() {
  const activeEl = document.activeElement;
  const paramSearchFocus = activeEl && activeEl.id === 'param-search'
    ? { start: activeEl.selectionStart, end: activeEl.selectionEnd } : null;
  const list = $('event-list');
  const filtered = state.events.filter(matchesSearch);
  const counts = state.events.reduce(function (acc, e) {
    acc[e.event] = (acc[e.event] || 0) + 1;
    return acc;
  }, {});
  
  $('event-count').textContent = String(state.events.length);
  $('event-unique').textContent = String(Object.keys(counts).length);

  if (filtered.length === 0) {
    list.innerHTML = '<li class="pill idle" style="margin:20px;">' +
      (state.events.length === 0
        ? 'No events yet — start your app and trigger some actions.'
        : 'No events match the search filter.') +
      '</li>';
    $('detail').innerHTML = '<div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--text-muted); text-align:center; padding:40px;">' +
      '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity:0.3; margin-bottom:12px;"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="9" x2="15" y2="15"></line><line x1="15" y1="9" x2="9" y2="15"></line></svg>' +
      '<p>Select an event from the stream to inspect its keys and values.</p></div>';
    return;
  }

  list.innerHTML = filtered.map(function (evt) {
    const isSel = evt.id === state.selectedId;
    const isNew = evt.isNew ? ' new-arrival' : '';
    const time = evt.receivedAt ? new Date(evt.receivedAt).toLocaleTimeString() : '';
    return '<li class="evt' + (isSel ? ' sel' : '') + isNew + '" data-id="' + evt.id + '">' +
      '<div class="evt-row1">' +
        '<span class="evt-vendor v-' + evt.vendor + '">' + evt.vendor + '</span>' +
        '<span class="evt-name">' + escapeHtml(evt.event) +
          (adjustNameOf(evt) ? ' <span class="adj-name">' + escapeHtml(adjustNameOf(evt)) + '</span>' : '') +
        '</span>' +
        '<span class="evt-time">' + time + '</span>' +
      '</div>' +
      (evt.user && evt.user.id ? '<div class="evt-row2">user_id: <code>' + evt.user.id + '</code></div>' : '') +
    '</li>';
  }).join('');

  list.querySelectorAll('li.evt').forEach(function (li) {
    li.addEventListener('click', function () {
      if (state.selectedId !== li.dataset.id) state.paramSearch = '';
      state.selectedId = li.dataset.id;
      render();
    });
  });

  if (state.selectedId) {
    const evt = state.events.find(function (e) { return e.id === state.selectedId; });
    if (evt) {
      const groups = groupParams(evt.vendor, evt.params || {});
      const groupsHtml = groups.map(renderGroup).join('');
      const totalParams = Object.keys(evt.params || {}).length;
      const method = (evt.raw && evt.raw.method) || '';
      const rawBodyHtml = renderRawBody(evt);

      $('detail').innerHTML =
        '<div class="kv" style="border-bottom:1px solid rgba(255,255,255,0.05); padding-bottom:16px; margin-bottom:16px;">' +
          '<div>Vendor</div><div><span class="evt-vendor v-' + evt.vendor + '">' + evt.vendor + '</span></div>' +
          '<div>Event Name</div><div style="font-size:15px; font-weight:700; color:#fff;">' + escapeHtml(evt.event) +
            (adjustNameOf(evt) ? '<div class="adj-name" style="font-size:13px; margin-top:4px;">' + escapeHtml(adjustNameOf(evt)) + '</div>' : '') +
          '</div>' +
          '<div>Received At</div><div>' + (evt.receivedAt ? new Date(evt.receivedAt).toLocaleString() : '') + '</div>' +
          '<div>Host</div><div><code>' + escapeHtml((evt.raw && evt.raw.host) || '') + '</code></div>' +
          '<div>Path</div><div><code style="word-break:break-all; color:#93c5fd;">' + (method ? escapeHtml(method) + ' ' : '') + escapeHtml((evt.raw && evt.raw.path) || '') + '</code></div>' +
          (evt.user && evt.user.id ? '<div>User ID</div><div><code>' + escapeHtml(evt.user.id) + '</code></div>' : '') +
          (evt.revenue && evt.revenue.value != null ? '<div>Revenue</div><div style="color:#34d399; font-weight:600;">' + evt.revenue.value + ' ' + (evt.revenue.currency || '') + '</div>' : '') +
        '</div>' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-top:18px; margin-bottom:10px;">' +
          '<h3 style="margin:0; border:0; padding:0; font-size:12px;">Parameters (' + totalParams + ')</h3>' +
          '<button class="btn secondary" style="padding:4px 8px; font-size:11px;" data-json="' + escapeHtml(JSON.stringify(evt.params)) + '" onclick="copyParams(this)">Copy JSON</button>' +
        '</div>' +
        '<div style="display:flex; align-items:center; gap:8px; margin-bottom:10px;">' +
          '<input id="param-search" placeholder="Parametrelerde ara (anahtar veya değer)…" autocomplete="off" style="flex:1;" value="' + escapeHtml(state.paramSearch) + '">' +
          '<span id="param-search-info" style="font-size:11px; color:var(--text-muted); white-space:nowrap;"></span>' +
        '</div>' +
        '<div class="param-groups">' + groupsHtml + rawBodyHtml + '</div>';
      // The detail pane is rebuilt on every poll: keep typing focus/caret.
      const ps = $('param-search');
      if (ps) {
        ps.addEventListener('input', function () { state.paramSearch = ps.value; applyParamSearch(); });
        if (paramSearchFocus) {
          ps.focus();
          try { ps.setSelectionRange(paramSearchFocus.start, paramSearchFocus.end); } catch (e) {}
        }
      }
      applyParamSearch();
    }
  }
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function togglePause() {
  state.paused = !state.paused;
  $('btn-pause').innerHTML = state.paused 
    ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg> Resume' 
    : '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg> Pause';
  $('btn-pause').className = state.paused ? 'btn' : 'btn secondary';
  showToast(state.paused ? 'Stream paused' : 'Stream resumed', 'success');
}

function toggleSound() {
  state.soundEnabled = !state.soundEnabled;
  const btn = $('btn-sound');
  btn.className = state.soundEnabled ? 'btn' : 'btn secondary';
  btn.innerHTML = state.soundEnabled 
    ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg> Sound ON' 
    : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg> Muted';
  showToast(state.soundEnabled ? 'Sound alert enabled' : 'Sound alert muted', 'success');
}

function copyParams(btn) {
  try {
    const raw = btn.dataset.json;
    const parsed = JSON.parse(raw);
    window.copyText(JSON.stringify(parsed, null, 2), 'Event parameters');
  } catch (e) {
    console.warn('Failed to parse params json', e);
  }
}

// --- Right-click "copy" context menu on parameter rows ------------------
function valueToText(pv) {
  var parsed;
  try { parsed = JSON.parse(pv); } catch (e) { return pv; }
  if (typeof parsed === 'string') return parsed;
  if (parsed === null) return 'null';
  if (typeof parsed === 'object') return JSON.stringify(parsed, null, 2);
  return String(parsed);
}

function setupParamContextMenu() {
  var menu = document.createElement('div');
  menu.id = 'param-ctx-menu';
  menu.style.display = 'none';
  document.body.appendChild(menu);
  var current = { key: '', pv: '""' };

  function hide() { menu.style.display = 'none'; }

  menu.addEventListener('click', function (e) {
    var act = e.target && e.target.getAttribute && e.target.getAttribute('data-act');
    if (!act) return;
    var val = valueToText(current.pv);
    if (act === 'value') window.copyText(val, 'Value');
    else if (act === 'key') window.copyText(current.key, 'Key');
    else if (act === 'pair') window.copyText(current.key + ': ' + val, 'Key & value');
    hide();
  });

  document.addEventListener('contextmenu', function (e) {
    var row = e.target.closest && e.target.closest('tr[data-pk]');
    if (!row || !document.getElementById('detail').contains(row)) { hide(); return; }
    e.preventDefault();
    current.key = row.getAttribute('data-pk') || '';
    current.pv = row.getAttribute('data-pv') || '""';
    menu.innerHTML =
      '<div class="ctx-item" data-act="value">Değeri kopyala</div>' +
      '<div class="ctx-item" data-act="key">Anahtarı kopyala</div>' +
      '<div class="ctx-item" data-act="pair">Anahtar: değer kopyala</div>';
    var mw = 190, mh = 108;
    var x = Math.min(e.clientX, window.innerWidth - mw - 8);
    var y = Math.min(e.clientY, window.innerHeight - mh - 8);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.style.display = 'block';
  });

  document.addEventListener('click', hide);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}

window.clearBuffer = function() {
  state.events = [];
  state.selectedId = null;
  state.lastSeen = null;
  void fetch('/api/live/clear', { method: 'POST' });
  render();
  showToast('Live stream buffer cleared', 'success');
};

window.exportSample = function() {
  const vendors = activeVendors().join(',');
  const url = '/api/live/sample.csv?vendors=' + encodeURIComponent(vendors);
  // Fetch + download via blob (a plain navigation to an error would dump a
  // bare page with no way back).
  fetch(url).then(function (res) {
    if (!res.ok) {
      showToast('Dışa aktarma başarısız (' + res.status + ')', 'error');
      return null;
    }
    return res.blob();
  }).then(function (blob) {
    if (!blob) return;
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'analytics-test-sample-' + new Date().toISOString().replace(/[:.]/g, '-') + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(href); }, 2000);
    showToast('CSV indirildi', 'success');
  }).catch(function (e) {
    showToast('Dışa aktarma hatası: ' + e, 'error');
  });
};

// Update velocity minimap graph
function updateMinimap() {
  const currentCount = state.events.length;
  // Calculate new events in this interval
  const countDiff = Math.max(0, currentCount - state.lastCount);
  state.lastCount = currentCount;
  
  // Slide buckets
  state.velocityBuckets.push(countDiff);
  state.velocityBuckets.shift();
  
  // Render bars
  const container = $('timeline-minimap');
  const max = Math.max(3, ...state.velocityBuckets); // scale base
  
  if (container) {
    container.innerHTML = state.velocityBuckets.map(val => {
      const heightPct = Math.round((val / max) * 100);
      const isActive = val > 0 ? 'background:var(--primary);' : 'background:rgba(255,255,255,0.06);';
      return '<div style="flex:1; height:' + heightPct + '%; ' + isActive + ' border-radius:1px; min-width:3px; transition: height 0.3s ease;"></div>';
    }).join('');
  }
  
  $('minimap-rate').textContent = countDiff + ' events/sec';
}

document.addEventListener('DOMContentLoaded', function () {
  applySavedTabOrder();
  setupTabDrag();
  document.querySelectorAll('.tab-btn').forEach(function (b) {
    b.addEventListener('click', function () { switchTab(b.dataset.tab); });
  });
  $('adjust-csv-input').addEventListener('change', function (e) {
    const f = e.target.files && e.target.files[0];
    if (f) importAdjustCsv(f);
    e.target.value = '';
  });
  $('adjust-csv-clear').addEventListener('click', clearAdjustNames);
  updateAdjustStatus();
  // Open on whichever tab the user dragged to the front.
  const firstTab = document.querySelector('.tab-bar .tab-btn');
  if (firstTab && firstTab.dataset.tab !== state.activeTab) switchTab(firstTab.dataset.tab);
  $('btn-pause').addEventListener('click', togglePause);
  $('btn-clear').addEventListener('click', window.clearBuffer);
  $('btn-export').addEventListener('click', window.exportSample);
  $('btn-sound').addEventListener('click', toggleSound);
  $('dataroid-noise').addEventListener('change', function (e) {
    state.hideDataroidNoise = e.target.checked;
    render();
  });
  $('search').addEventListener('input', function (e) {
    state.search = e.target.value;
    render();
  });
  
  setupParamContextMenu();

  poll();
  setInterval(poll, 1800);
  
  state.lastCount = state.events.length;
  setInterval(updateMinimap, 1000);
});
`;

const LIVE_STYLES = `
  .tab-bar { display: flex; gap: 4px; margin: 0 0 16px; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 0; }
  .tab-btn { background: transparent; color: var(--text-muted); border: 0; border-bottom: 2px solid transparent; padding: 10px 14px; border-radius: 0; cursor: pointer; font-size: 13px; font-weight: 500; margin-bottom: -1px; transition: all 0.15s; }
  .tab-btn:hover { color: #fff; }
  .tab-btn[draggable="true"] { cursor: grab; }
  .tab-btn.dragging { opacity: 0.4; }
  .tab-btn.drop-before { box-shadow: inset 2px 0 0 #a5b4fc; }
  .tab-btn.drop-after { box-shadow: inset -2px 0 0 #a5b4fc; }
  .adj-name { color: #c4b5fd; font-weight: 500; }
  .tab-btn.active { color: #fff; border-bottom-color: #fff; }
  
  .live-toolbar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
  .live-toolbar input#search { flex: 1; min-width: 240px; }
  .live-toolbar .stats { font-size: 12px; color: var(--text-muted); margin-left: auto; white-space: nowrap; font-weight: 500; }
  
  .live-grid { display: grid; grid-template-columns: minmax(0, 360px) minmax(0, 1fr); gap: 20px; align-items: start; }
  @media (max-width: 900px) { .live-grid { grid-template-columns: 1fr; } }
  
  #event-list { list-style: none; padding: 0; margin: 0; max-height: 70vh; min-height: 360px; overflow-y: auto; border: 1px solid var(--border-color); border-radius: 8px; background: #18181b; }
  
  /* Clean fade-in for events */
  @keyframes eventEntrance {
    from { opacity: 0; transform: translateY(2px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .evt.new-arrival {
    animation: eventEntrance 0.15s ease-out forwards;
  }
  
  .evt { padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.03); cursor: pointer; transition: background-color 0.1s ease; }
  .evt:last-child { border-bottom: 0; }
  .evt:hover { background: rgba(255,255,255,0.02); }
  .evt.sel { background: rgba(255, 255, 255, 0.04); border-left: 2px solid #ffffff; padding-left: 14px; }
  
  .evt-row1 { display: flex; gap: 10px; align-items: center; }
  .evt-row2 { font-size: 11px; color: var(--text-muted); margin-top: 6px; font-family: 'JetBrains Mono', monospace; word-break: break-all; }
  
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
  
  .evt-name { flex: 1; font-weight: 600; font-size: 13px; word-break: break-word; min-width: 0; color: #fff; }
  .evt-time { font-size: 11px; color: var(--text-muted); flex-shrink: 0; font-variant-numeric: tabular-nums; }
  
  #detail { background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 8px; padding: 20px; max-height: 70vh; min-height: 360px; overflow-y: auto; }
  #detail h3 { font-size: 11px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; margin: 20px 0 10px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.05); }
  
  .param-table { width: 100%; border-collapse: collapse; font-size: 12px; table-layout: fixed; }
  .param-table td { padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,0.03); vertical-align: top; word-break: break-all; }
  .param-table td:first-child { width: 35%; color: var(--text-muted); font-family: 'JetBrains Mono', monospace; font-size: 11px; }
  .param-table td:last-child { color: #f3f4f6; }
  .param-table td code { background: rgba(0, 0, 0, 0.2); border: 1px solid rgba(255,255,255,0.05); padding: 3px 8px; border-radius: 4px; font-family: 'JetBrains Mono', monospace; font-size: 11px; display: inline-block; max-width: 100%; word-break: break-all; white-space: pre-wrap; }

  /* Grouped parameter sections (Ecommerce / User / Screen / Internals …) */
  .param-groups { display: flex; flex-direction: column; gap: 8px; }
  .param-group { background: rgba(255,255,255,0.015); border: 1px solid rgba(255,255,255,0.06); border-radius: 6px; overflow: hidden; }
  .param-group > summary { list-style: none; cursor: pointer; padding: 10px 14px; display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; color: #e5e7eb; user-select: none; }
  .param-group > summary::-webkit-details-marker { display: none; }
  .param-group > summary::before { content: '▸'; display: inline-block; font-size: 10px; color: var(--text-muted); transition: transform 0.12s ease; width: 10px; }
  .param-group[open] > summary::before { transform: rotate(90deg); }
  .param-group > summary:hover { background: rgba(255,255,255,0.03); }
  .param-group .group-icon { font-size: 13px; }
  .param-group .group-title { flex: 1; letter-spacing: 0.01em; }
  .param-group .badge-count { background: rgba(255,255,255,0.06); color: var(--text-muted); padding: 1px 7px; border-radius: 10px; font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .param-group.highlight { border-color: rgba(52, 211, 153, 0.25); background: rgba(52, 211, 153, 0.04); }
  .param-group.highlight > summary { color: #6ee7b7; }
  .param-group.highlight .badge-count { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .param-group > .param-table { border-top: 1px solid rgba(255,255,255,0.05); }

  /* items[] rendered as cards */
  .row-items > td { padding: 12px !important; background: rgba(0,0,0,0.15); }
  .row-items-label { font-size: 11px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px; display: flex; align-items: center; gap: 8px; }
  .items-list { display: flex; flex-direction: column; gap: 6px; }
  .item-card { background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.06); border-radius: 5px; overflow: hidden; }
  .item-card > summary { list-style: none; cursor: pointer; padding: 8px 12px; display: flex; align-items: center; gap: 8px; font-size: 11px; user-select: none; }
  .item-card > summary::-webkit-details-marker { display: none; }
  .item-card > summary::before { content: '▸'; display: inline-block; font-size: 9px; color: var(--text-muted); transition: transform 0.12s ease; width: 9px; }
  .item-card[open] > summary::before { transform: rotate(90deg); }
  .item-card > summary:hover { background: rgba(255,255,255,0.03); }
  .item-idx { color: var(--text-muted); font-family: 'JetBrains Mono', monospace; font-size: 10px; }
  .item-head-id { color: #93c5fd; font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 600; }
  .item-head-name { color: #f3f4f6; font-size: 11px; }
  .item-card > .param-table { border-top: 1px solid rgba(255,255,255,0.05); }

  .json-pre { margin: 0; padding: 6px 8px; background: rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.05); border-radius: 4px; font-family: 'JetBrains Mono', monospace; font-size: 11px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; max-height: 240px; overflow: auto; }

  /* Right-click copy menu on parameter rows */
  .param-table tr[data-pk] { cursor: context-menu; }
  #param-ctx-menu { position: fixed; z-index: 9999; min-width: 180px; background: #1f1f23; border: 1px solid rgba(255,255,255,0.12); border-radius: 8px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,0.5); font-size: 12px; }
  #param-ctx-menu .ctx-item { padding: 8px 12px; border-radius: 5px; cursor: pointer; color: #e5e7eb; user-select: none; }
  #param-ctx-menu .ctx-item:hover { background: rgba(255,255,255,0.08); color: #fff; }
`;

export function renderLive(): string {
  const body = `
    <style>${LIVE_STYLES}</style>
    
    <div class="tab-bar">
      <button class="tab-btn active" data-tab="analytics">Analytics (Firebase + GA4)</button>
      <button class="tab-btn" data-tab="adjust">Adjust</button>
      <button class="tab-btn" data-tab="appsflyer">AppsFlyer</button>
      <button class="tab-btn" data-tab="facebook">Facebook</button>
      <button class="tab-btn" data-tab="tiktok">TikTok</button>
      <button class="tab-btn" data-tab="insider">Insider</button>
      <button class="tab-btn" data-tab="amplitude">Amplitude</button>
      <button class="tab-btn" data-tab="dataroid">Dataroid</button>
      <button class="tab-btn" data-tab="other">Other / Debug</button>
    </div>

    <!-- Velocity sparkline timeline -->
    <div class="minimap-container" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-color); border-radius:8px; padding:12px; margin-bottom:16px;">
      <div style="display:flex; justify-content:space-between; font-size:11px; color:var(--text-muted); margin-bottom:6px; font-weight:600; text-transform:uppercase; letter-spacing:0.04em;">
        <span style="display:flex; align-items:center; gap:6px;">
          <span class="status-indicator active" style="width:6px; height:6px;"></span>
          Event Flow Velocity
        </span>
        <span id="minimap-rate">0 events/sec</span>
      </div>
      <div id="timeline-minimap" style="display:flex; align-items:flex-end; gap:3px; height:32px; padding:4px 0;"></div>
    </div>

    <div class="live-toolbar">
      <input id="search" placeholder="Filter by event, parameter key or value..." autocomplete="off" />
      <div id="adjust-csv-wrap" style="display:none; align-items:center; gap:8px; font-size:12px; white-space:nowrap;">
        <label class="btn secondary" style="cursor:pointer; padding:6px 10px;" title="Adjust panelinden indirilen event listesi (token,name)">
          Adjust CSV yükle
          <input type="file" id="adjust-csv-input" accept=".csv,text/csv" style="display:none;">
        </label>
        <span id="adjust-csv-status" style="color:var(--text-muted);"></span>
        <button id="adjust-csv-clear" class="btn secondary" style="padding:4px 8px; font-size:11px; display:none;">Temizle</button>
      </div>
      <label id="dataroid-noise-wrap" style="display:none; align-items:center; gap:6px; font-size:12px; white-space:nowrap; cursor:pointer;">
        <input type="checkbox" id="dataroid-noise" checked> APM / config kayıtlarını gizle
      </label>
      <button id="btn-pause" class="btn secondary">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>
        Pause
      </button>
      <button id="btn-sound" class="btn secondary">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>
        Muted
      </button>
      <button id="btn-clear" class="btn secondary">Clear</button>
      <button id="btn-export" class="btn">Export CSV</button>
      <span class="stats"><strong id="event-count" style="color:#fff;">0</strong> events · <strong id="event-unique" style="color:#fff;">0</strong> unique</span>
    </div>

    <div class="live-grid">
      <ul id="event-list">
        <li class="pill idle" style="margin:20px;">waiting for events…</li>
      </ul>
      <div id="detail">
        <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--text-muted); text-align:center; padding:40px;">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity:0.3; margin-bottom:12px;"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="9" x2="15" y2="15"></line><line x1="15" y1="9" x2="9" y2="15"></line></svg>
          <p>Select an event from the stream to inspect its keys and values.</p>
        </div>
      </div>
    </div>
    <script>${LIVE_SCRIPT}</script>`;
  return layout("Live debug", body, { wide: true, activeNav: "live" });
}
