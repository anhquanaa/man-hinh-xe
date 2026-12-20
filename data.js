{
'use strict';
/* Road data: speed limit of the current road, speed cameras and signs ahead.
   Sources: OpenStreetMap (Overpass, free, no key), optional TomTom and Mapillary keys
   that the user enters in Settings (stored only on this device). */
const $ = id => document.getElementById(id);
const CD = window.CD;
const { toast, store, S, saveS, beep, setAutoLimit, getLast, getHeading, getSpeed } = CD;

function say(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text); u.lang = 'vi-VN';
    const v = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith('vi')); if (v) u.voice = v;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch {}
}

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

/* ---------- geometry ---------- */
const rad = d => d * Math.PI / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(x));
}
function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
const angDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; };
// distance (m) from point p to segment a-b, using a local flat projection (fine for < 1 km)
function segDist(p, a, b) {
  const k = Math.cos(rad(p.lat)) * 111320, m = 110540;
  const ax = (a.lng - p.lng) * k, ay = (a.lat - p.lat) * m, bx = (b.lng - p.lng) * k, by = (b.lat - p.lat) * m;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
const fmtD = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';

async function overpass(q) {
  let err;
  for (const ep of OVERPASS) {
    try {
      const r = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (r.ok) return await r.json();
      err = new Error('HTTP ' + r.status);
    } catch (e) { err = e; }
  }
  throw err;
}

const state = { roads: 'chưa tải', poi: 'chưa tải', tomtom: '', mapillary: '' };
function showState() {
  const el = $('dataState'); if (!el) return;
  el.textContent = 'Đường: ' + state.roads + ' · Camera/biển báo: ' + state.poi + (state.tomtom ? ' · TomTom: ' + state.tomtom : '') + (state.mapillary ? ' · Mapillary: ' + state.mapillary : '');
}

/* ---------- 1. roads around the car (speed limit) ---------- */
const ROAD_RE = '^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$';
let roads = [], roadsAt = null, roadsBusy = false, roadsFail = 0;
async function loadRoads(here) {
  if (roadsBusy) return; roadsBusy = true;
  try {
    const q = `[out:json][timeout:15];way(around:200,${here.lat},${here.lng})[highway~"${ROAD_RE}"];out tags geom;`;
    const j = await overpass(q);
    roads = j.elements.filter(e => e.geometry).map(e => ({ id: e.id, tags: e.tags || {}, pts: e.geometry.map(g => ({ lat: g.lat, lng: g.lon })) }));
    roadsAt = here; roadsFail = 0; state.roads = roads.length + ' đoạn đường quanh xe';
  } catch { roadsFail++; state.roads = 'lỗi mạng, sẽ thử lại'; }
  roadsBusy = false; showState();
}

function matchRoad(here, heading, kmh) {
  let best = null, bestScore = Infinity;
  for (const r of roads) {
    for (let i = 1; i < r.pts.length; i++) {
      const d = segDist(here, r.pts[i - 1], r.pts[i]);
      if (d > 40) continue;
      let score = d;
      if (kmh > 8) { const b = bearing(r.pts[i - 1], r.pts[i]); score += Math.min(angDiff(b, heading), angDiff(b, heading + 180)) * 0.4; }
      if (r.tags.highway === 'service') score += 8; // prefer real roads over parking aisles
      if (score < bestScore) { bestScore = score; best = r; }
    }
  }
  return best;
}

function parseMax(v) {
  if (!v) return null;
  const m = String(v).match(/^(\d+)\s*(mph)?/i);
  if (m) return m[2] ? Math.round(+m[1] * 1.609) : +m[1];
  if (/urban/i.test(v)) return 50;
  if (/rural/i.test(v)) return 80;
  if (/motorway/i.test(v)) return 120;
  return null;
}
// Estimate for passenger cars from Circular 38/2024/TT-BGTVT when the road has no tagged limit.
function estimate(r) {
  const t = r.tags, h = (t.highway || '').replace('_link', ''), link = /_link$/.test(t.highway || '');
  if (h === 'motorway') return link ? 60 : 100;
  const lanes = parseInt(t.lanes, 10) || 0;
  const dual = (t.oneway === 'yes' && /^(trunk|primary|secondary)$/.test(h)) || lanes >= 4 || t.dual_carriageway === 'yes';
  const urban = roads.length >= 10 || /^(Phố|Ngõ|Hẻm|Kiệt)\s/i.test(t.name || '') || /^(residential|living_street|service)$/.test(h);
  if (urban) return dual ? 60 : 50;
  return dual ? 90 : 80;
}

/* ---------- 2. TomTom speed limit (optional key) ---------- */
const ttCache = new Map(); let ttBusy = false, ttLast = 0, ttAt = null;
async function tomtom(here, heading, road) {
  if (!S.keyTomTom || ttBusy) return;
  const key = road ? 'w' + road.id : null;
  if (key && ttCache.has(key)) return;
  if (Date.now() - ttLast < 10000 && ttAt && dist(ttAt, here) < 150) return;
  ttBusy = true; ttLast = Date.now(); ttAt = here;
  try {
    const u = `https://api.tomtom.com/search/2/reverseGeocode/${here.lat},${here.lng}.json?key=${encodeURIComponent(S.keyTomTom)}&returnSpeedLimit=true&radius=40&heading=${Math.round(heading)}`;
    const r = await fetch(u);
    if (r.status === 403 || r.status === 401) { state.tomtom = 'key sai hoặc hết hạn'; }
    else {
      const j = await r.json();
      const sl = j.addresses?.[0]?.address?.speedLimit; // e.g. "50.00KPH"
      const m = sl && sl.match(/([\d.]+)\s*(KPH|MPH)/i);
      const v = m ? Math.round(+m[1] * (m[2].toUpperCase() === 'MPH' ? 1.609 : 1)) : null;
      if (key) ttCache.set(key, v);
      state.tomtom = v ? 'có dữ liệu' : 'không có dữ liệu đoạn này';
    }
  } catch { state.tomtom = 'lỗi mạng'; }
  ttBusy = false; showState();
}

/* ---------- 3. cameras & signs from OpenStreetMap ---------- */
let pois = [], poiAt = null, poiBusy = false;
const R_POI = 2500;
function classifyOsm(n, devices) {
  const t = n.tags || {};
  const ms = parseMax(t.maxspeed);
  if (t.highway === 'speed_camera' || devices.has(n.id) || /speed_camera/.test(t.enforcement || ''))
    return { kind: 'cam', label: 'Camera tốc độ' + (ms ? ' · ' + ms : ''), prio: 0 };
  const ts = t.traffic_sign || '';
  const sm = ts.match(/P\.?127\D*(\d+)/i) || ts.match(/maxspeed\D*(\d+)/i);
  if (sm) return { kind: 'speed', label: 'Tốc độ tối đa', val: +sm[1], prio: 1 };
  if (t.highway === 'stop' || /stop/i.test(ts)) return { kind: 'reg', label: 'Dừng lại', prio: 1 };
  if (t.highway === 'give_way') return { kind: 'warn', label: 'Nhường đường', prio: 2 };
  if (t.hazard) return { kind: 'warn', label: /school|child/.test(t.hazard) ? 'Khu vực trường học' : 'Đoạn đường nguy hiểm', prio: 2 };
  if (t.traffic_calming) return { kind: 'warn', label: 'Gờ giảm tốc', prio: 2 };
  if (t.highway === 'traffic_signals') return { kind: 'light', label: 'Đèn giao thông', prio: 3 };
  if (/P\./i.test(ts)) return { kind: 'reg', label: 'Biển cấm ' + (ts.match(/P\.\d+[a-z]?/i) || [''])[0], prio: 2 };
  if (/W\./i.test(ts)) return { kind: 'warn', label: 'Biển cảnh báo ' + (ts.match(/W\.\d+[a-z]?/i) || [''])[0], prio: 3 };
  if (t.highway === 'crossing') return { kind: 'walk', label: 'Vạch người đi bộ', prio: 4 };
  return null;
}
async function loadPois(here) {
  if (poiBusy) return; poiBusy = true;
  const A = `(around:${R_POI},${here.lat},${here.lng})`;
  const q = `[out:json][timeout:25];(node${A}[highway~"^(speed_camera|traffic_signals|stop|give_way|crossing)$"];node${A}[traffic_calming];node${A}[hazard];node${A}[traffic_sign];)->.n;rel${A}[enforcement~"maxspeed|traffic_signals"]->.e;node(r.e:"device")->.d;(.n;.d;.e;);out;`;
  try {
    const j = await overpass(q);
    const devices = new Set();
    j.elements.filter(e => e.type === 'relation').forEach(r => (r.members || []).forEach(m => { if (m.type === 'node' && m.role === 'device') devices.add(m.ref); }));
    const osm = [];
    j.elements.filter(e => e.type === 'node').forEach(n => { const c = classifyOsm(n, devices); if (c) osm.push({ id: 'o' + n.id, lat: n.lat, lng: n.lon, ...c }); });
    pois = osm.concat(pois.filter(p => p.src === 'mly'));
    poiAt = here;
    const cams = osm.filter(p => p.kind === 'cam').length;
    state.poi = cams + ' camera, ' + (osm.length - cams) + ' biển/đèn trong 2,5 km';
  } catch { state.poi = 'lỗi mạng, sẽ thử lại'; }
  poiBusy = false; showState();
}

/* ---------- 4. Mapillary traffic signs (optional token) ---------- */
const MLY = {
  'regulatory--stop': ['reg', 'Dừng lại', 1], 'regulatory--no-entry': ['reg', 'Cấm đi ngược chiều', 1],
  'regulatory--no-left-turn': ['reg', 'Cấm rẽ trái', 2], 'regulatory--no-right-turn': ['reg', 'Cấm rẽ phải', 2],
  'regulatory--no-u-turn': ['reg', 'Cấm quay đầu', 2], 'regulatory--no-parking': ['reg', 'Cấm đỗ xe', 3],
  'regulatory--no-stopping': ['reg', 'Cấm dừng đỗ', 3], 'regulatory--no-overtaking': ['reg', 'Cấm vượt', 2],
  'regulatory--yield': ['warn', 'Nhường đường', 2], 'regulatory--one-way': ['reg', 'Đường một chiều', 3],
  'warning--pedestrians-crossing': ['walk', 'Người đi bộ cắt ngang', 3], 'warning--children': ['warn', 'Trẻ em', 2],
  'warning--school-zone': ['warn', 'Khu vực trường học', 2], 'warning--traffic-signals': ['light', 'Đèn giao thông', 3],
  'warning--road-bump': ['warn', 'Gờ giảm tốc', 2], 'warning--uneven-road': ['warn', 'Đường gồ ghề', 2],
  'warning--slippery-road-surface': ['warn', 'Đường trơn', 2], 'warning--road-narrows': ['warn', 'Đường hẹp', 2],
  'warning--roadworks': ['warn', 'Công trường', 2], 'warning--railroad-crossing': ['warn', 'Giao đường sắt', 1],
  'warning--curve-left': ['warn', 'Chỗ ngoặt trái', 2], 'warning--curve-right': ['warn', 'Chỗ ngoặt phải', 2],
  'warning--double-curve-first-left': ['warn', 'Nhiều chỗ ngoặt', 2], 'warning--double-curve-first-right': ['warn', 'Nhiều chỗ ngoặt', 2],
  'warning--other-danger': ['warn', 'Nguy hiểm khác', 2], 'warning--junction': ['warn', 'Giao nhau', 3]
};
function classifyMly(v) {
  const sp = v.match(/^regulatory--maximum-speed-limit-(\d+)/);
  if (sp) return { kind: 'speed', label: 'Tốc độ tối đa', val: +sp[1], prio: 1 };
  const base = v.replace(/--g\d+$/, '');
  const hit = MLY[base];
  if (hit) return { kind: hit[0], label: hit[1], prio: hit[2] };
  if (v.startsWith('warning--')) return { kind: 'warn', label: 'Biển cảnh báo', prio: 3 };
  if (v.startsWith('regulatory--')) return { kind: 'reg', label: 'Biển cấm / hiệu lệnh', prio: 3 };
  return null;
}
let mlyAt = null, mlyBusy = false;
async function loadMapillary(here) {
  if (!S.keyMapillary || mlyBusy) return; mlyBusy = true;
  const d = 0.005; // ~550 m each way
  const bbox = [here.lng - d, here.lat - d, here.lng + d, here.lat + d].map(x => x.toFixed(6)).join(',');
  try {
    const r = await fetch(`https://graph.mapillary.com/map_features?access_token=${encodeURIComponent(S.keyMapillary)}&fields=id,object_value,geometry&bbox=${bbox}&limit=1000`);
    if (r.status === 401 || r.status === 403) { state.mapillary = 'token sai hoặc hết hạn'; }
    else {
      const j = await r.json();
      const list = [];
      (j.data || []).forEach(f => {
        const c = f.object_value && classifyMly(f.object_value);
        if (c && f.geometry?.coordinates) list.push({ id: 'm' + f.id, src: 'mly', lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], ...c });
      });
      pois = pois.filter(p => p.src !== 'mly').concat(list);
      mlyAt = here; state.mapillary = list.length + ' biển quanh xe';
    }
  } catch { state.mapillary = 'lỗi mạng'; }
  mlyBusy = false; showState();
}

/* ---------- speed limit decision ---------- */
let curRoad = null;
function speedSignOnRoad(here, heading, road) {
  // most relevant posted speed sign (Mapillary/OSM) standing on the current road, already passed
  let best = null, bd = Infinity;
  for (const p of pois) {
    if (p.kind !== 'speed') continue;
    const d = dist(here, p); if (d > 1500 || d >= bd) continue;
    let near = false;
    for (let i = 1; i < road.pts.length && !near; i++) near = segDist(p, road.pts[i - 1], road.pts[i]) < 20;
    if (!near) continue;
    if (d > 30 && angDiff(bearing(here, p), heading) < 90) continue; // still ahead of us
    best = p; bd = d;
  }
  return best;
}
function decideLimit(here, heading, kmh) {
  const road = matchRoad(here, heading, kmh);
  if (!road) { if (roadsAt) setAutoLimit(null); return; }
  curRoad = road;
  const tagged = parseMax(road.tags.maxspeed) || parseMax(road.tags['maxspeed:forward']);
  if (tagged) return setAutoLimit({ value: tagged, est: false, src: 'OpenStreetMap' });
  const sign = speedSignOnRoad(here, heading, road);
  if (sign) return setAutoLimit({ value: sign.val, est: false, src: 'biển báo' });
  const tt = ttCache.get('w' + road.id);
  if (tt) return setAutoLimit({ value: tt, est: false, src: 'TomTom' });
  tomtom(here, heading, road);
  setAutoLimit({ value: estimate(road), est: true, src: 'ước tính theo loại đường' });
}

/* ---------- alerts ahead ---------- */
const told = new Set();
const ICON = {
  cam: '<svg viewBox="0 0 24 24"><rect x="2" y="7" width="15" height="10" rx="2" class="fill"/><path d="M17 10l5-3v10l-5-3z" class="fill"/></svg>',
  speed: '', reg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>',
  light: '<svg viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="20" rx="3"/><circle cx="12" cy="7" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="12" cy="17" r="1.6" class="fill"/></svg>',
  walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="2" class="fill"/><path d="M9 21l3-7 3 3v5M12 14l-1-5 4 2 3 1M11 9l-4 2v3"/></svg>'
};
function renderAlerts(here, heading, kmh) {
  const box = $('alerts');
  if (!here || kmh < 5) { box.textContent = ''; return; }
  const ahead = [];
  for (const p of pois) {
    if (p.kind !== 'cam' && !S.signs) continue;
    if (p.kind === 'cam' && !S.camWarn) continue;
    const range = p.kind === 'cam' ? 600 : 250;
    const d = dist(here, p); if (d > range || d < 8) continue;
    if (angDiff(bearing(here, p), heading) > 35) continue;
    ahead.push({ p, d });
  }
  ahead.sort((a, b) => a.p.prio - b.p.prio || a.d - b.d);
  const seen = new Set(), show = [];
  for (const a of ahead) { const k = a.p.kind + a.p.label; if (seen.has(k)) continue; seen.add(k); show.push(a); if (show.length === 2) break; }
  box.textContent = '';
  show.forEach(({ p, d }) => {
    const c = document.createElement('div'); c.className = 'alert ' + p.kind;
    const ic = document.createElement('span'); ic.className = 'ai';
    if (p.kind === 'speed') { ic.textContent = p.val; } else ic.innerHTML = ICON[p.kind] || ICON.warn;
    const t = document.createElement('span'); t.className = 'at';
    const b = document.createElement('b'); b.textContent = fmtD(d);
    const l = document.createElement('span'); l.textContent = p.label;
    t.append(b, l); c.append(ic, t); box.appendChild(c);
    if (p.kind === 'cam' && !told.has(p.id)) {
      told.add(p.id); beep();
      if (!CD.isNavigating?.() || d > 300) say('Phía trước có camera tốc độ');
    }
  });
}

/* ---------- main loop ---------- */
const tries = { roads: 0, poi: 0, mly: 0 };
addEventListener('cd:pos', e => {
  const { ll, kmh, acc } = e.detail; const heading = getHeading();
  if (acc > 80) return;
  const now = Date.now();
  // fetch new data when the car leaves the loaded area; after a failure wait before retrying
  if ((!roadsAt || dist(roadsAt, ll) > 120) && now - tries.roads > (roadsFail ? 15000 : 3000)) { tries.roads = now; loadRoads(ll); }
  if ((!poiAt || dist(poiAt, ll) > R_POI * 0.6) && now - tries.poi > 20000) { tries.poi = now; loadPois(ll); }
  if (S.keyMapillary && (!mlyAt || dist(mlyAt, ll) > 300) && now - tries.mly > 20000) { tries.mly = now; loadMapillary(ll); }
  if (roads.length) decideLimit(ll, heading, kmh);
  renderAlerts(ll, heading, kmh);
});

/* ---------- settings ---------- */
[['optCamWarn', 'camWarn'], ['optSigns', 'signs']].forEach(([id, k]) => {
  $(id).checked = S[k]; $(id).addEventListener('change', e => { S[k] = e.target.checked; saveS(); });
});
['keyTomTom', 'keyMapillary', 'keyGoong'].forEach(k => {
  $(k).value = S[k] || '';
  $(k).addEventListener('change', e => {
    S[k] = e.target.value.trim(); saveS();
    if (k === 'keyTomTom') { ttCache.clear(); state.tomtom = S[k] ? 'đang thử' : ''; }
    if (k === 'keyMapillary') { mlyAt = null; state.mapillary = S[k] ? 'đang thử' : ''; if (!S[k]) pois = pois.filter(p => p.src !== 'mly'); }
    showState(); toast(S[k] ? 'Đã lưu key' : 'Đã xóa key');
  });
});
showState();
}
