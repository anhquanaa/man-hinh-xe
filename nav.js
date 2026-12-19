{
'use strict';
const $ = id => document.getElementById(id);
const { map, toast, openSheet, store, getLast } = window.CD;
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';

/* ---------- helpers ---------- */
const rad = d => d * Math.PI / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(x));
}
const fmtDist = m => m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : (m >= 100 ? Math.round(m / 50) * 50 : Math.max(0, Math.round(m / 10) * 10)) + ' m';
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

/* ---------- voice ---------- */
function say(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text); u.lang = 'vi-VN'; u.rate = 1;
    const v = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith('vi')); if (v) u.voice = v;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch {}
}

/* ---------- search ---------- */
let searching = false;
async function search(q) {
  if (searching) return; searching = true;
  const box = $('results'); box.textContent = ''; box.appendChild(el('p', 'note', 'Đang tìm…'));
  const here = getLast();
  const params = { format: 'jsonv2', q, limit: '8', 'accept-language': 'vi', addressdetails: '0' };
  if (here) Object.assign(params, { viewbox: [here.lng - 0.5, here.lat + 0.5, here.lng + 0.5, here.lat - 0.5].join(',') });
  const S = window.CD.S;
  if (S.keyGoong) {
    try {
      const u = 'https://rsapi.goong.io/Place/AutoComplete?' + new URLSearchParams({ api_key: S.keyGoong, input: q, limit: '8', ...(here ? { location: here.lat + ',' + here.lng } : {}) });
      const j = await fetch(u).then(r => r.json());
      if (j.predictions?.length) {
        showResults(j.predictions.map(p => ({ name: p.structured_formatting?.main_text || p.description, addr: p.structured_formatting?.secondary_text || p.description, placeId: p.place_id })));
        searching = false; return;
      }
    } catch {}
  }
  try {
    let list = await fetch(NOMINATIM + '?' + new URLSearchParams({ ...params, countrycodes: 'vn' })).then(r => r.json());
    if (!list.length) list = await fetch(NOMINATIM + '?' + new URLSearchParams(params)).then(r => r.json());
    showResults(list.map(r => ({ name: r.name || r.display_name.split(',')[0], addr: r.display_name, lat: +r.lat, lng: +r.lon })));
  } catch {
    box.textContent = ''; box.appendChild(el('p', 'note', 'Không tìm được. Kiểm tra kết nối mạng rồi thử lại.'));
  } finally { searching = false; }
}
async function resolve(p) {
  if (p.lat != null) return p;
  const j = await fetch('https://rsapi.goong.io/Place/Detail?' + new URLSearchParams({ place_id: p.placeId, api_key: window.CD.S.keyGoong })).then(r => r.json());
  const loc = j.result?.geometry?.location;
  if (!loc) throw new Error('no location');
  p.lat = +loc.lat; p.lng = +loc.lng; return p;
}
function placeRow(p, onSave) {
  const row = el('div', 'place');
  const go = el('button', 'placeGo');
  go.appendChild(el('b', null, p.name));
  const here = getLast();
  go.appendChild(el('small', null, (here && p.lat != null ? fmtDist(dist(here, p)) + ' · ' : '') + (p.addr || '')));
  go.addEventListener('click', async () => {
    try { await resolve(p); } catch { toast('Không lấy được vị trí địa điểm này'); return; }
    $('searchSheet').classList.remove('open'); startRoute(p);
  });
  row.appendChild(go);
  const side = el('button', 'placeSide', onSave ? 'Lưu' : 'Xóa');
  side.setAttribute('aria-label', onSave ? 'Lưu địa điểm' : 'Xóa địa điểm');
  side.addEventListener('click', onSave || (() => {}));
  row.appendChild(side);
  return row;
}
function showResults(list) {
  const box = $('results'); box.textContent = '';
  if (!list.length) { box.appendChild(el('p', 'note', 'Không thấy địa điểm nào. Thử ghi rõ hơn, ví dụ thêm tên quận/thành phố.')); return; }
  list.forEach(p => box.appendChild(placeRow(p, async () => {
    try { await resolve(p); } catch { toast('Không lưu được địa điểm này'); return; }
    const saved = store.get('places', []);
    if (!saved.some(s => Math.abs(s.lat - p.lat) < 1e-5 && Math.abs(s.lng - p.lng) < 1e-5)) { saved.unshift(p); store.set('places', saved.slice(0, 20).map(({ name, addr, lat, lng }) => ({ name, addr, lat, lng }))); }
    drawSaved(); toast('Đã lưu ' + p.name);
  })));
}
function drawSaved() {
  const box = $('saved'); box.textContent = '';
  const saved = store.get('places', []);
  if (!saved.length) { box.appendChild(el('p', 'note', 'Chưa có. Bấm "Lưu" ở kết quả tìm kiếm để lưu nhà, công ty…')); return; }
  saved.forEach((p, i) => {
    const row = placeRow(p, null);
    row.querySelector('.placeSide').addEventListener('click', () => { saved.splice(i, 1); store.set('places', saved); drawSaved(); });
    box.appendChild(row);
  });
}
$('bSearch').addEventListener('click', () => { drawSaved(); openSheet('searchSheet'); });
$('searchForm').addEventListener('submit', e => { e.preventDefault(); const q = $('q').value.trim(); if (q) { $('q').blur(); search(q); } });

/* ---------- routing ---------- */
const destIcon = L.divIcon({ className: 'dest', iconSize: [34, 44], iconAnchor: [17, 42],
  html: '<svg viewBox="0 0 34 44"><path d="M17 2C9 2 3 8 3 16c0 10 14 26 14 26s14-16 14-26C31 8 25 2 17 2z" fill="#ff3b30" stroke="#fff" stroke-width="2.5"/><circle cx="17" cy="16" r="5" fill="#fff"/></svg>' });
let R = null; // active route state
const line = L.polyline([], { color: '#0a84ff', weight: 8, opacity: .9, lineCap: 'round', lineJoin: 'round' });
const lineDone = L.polyline([], { color: '#7f8a94', weight: 8, opacity: .6, lineCap: 'round', lineJoin: 'round' });
const destMarker = L.marker([0, 0], { icon: destIcon, interactive: false, keyboard: false });

const TURN = { left: 'rẽ trái', right: 'rẽ phải', 'slight left': 'chếch sang trái', 'slight right': 'chếch sang phải', 'sharp left': 'rẽ gắt sang trái', 'sharp right': 'rẽ gắt sang phải', uturn: 'quay đầu', straight: 'đi thẳng' };
const ANGLE = { straight: 0, 'slight right': 45, right: 90, 'sharp right': 135, uturn: 180, 'sharp left': -135, left: -90, 'slight left': -45 };
function instruction(s) {
  const m = s.maneuver, mod = m.modifier || 'straight', t = TURN[mod] || 'đi tiếp';
  const onto = s.name ? ' vào ' + s.name : '';
  switch (m.type) {
    case 'depart': return 'Xuất phát' + (s.name ? ' trên ' + s.name : '');
    case 'arrive': return 'Đến nơi';
    case 'roundabout': case 'rotary': case 'roundabout turn':
      return 'Vào vòng xuyến' + (m.exit ? ', ra lối thứ ' + m.exit : '') + onto;
    case 'merge': return 'Nhập làn' + onto;
    case 'on ramp': return 'Vào đường dẫn' + onto;
    case 'off ramp': return 'Rẽ ra đường dẫn' + onto;
    case 'fork': return 'Đi theo nhánh ' + (mod.includes('left') ? 'trái' : mod.includes('right') ? 'phải' : 'giữa') + onto;
    case 'end of road': return 'Cuối đường ' + t + onto;
    case 'continue': case 'new name': return (mod === 'straight' ? 'Đi tiếp' : t[0].toUpperCase() + t.slice(1)) + onto;
    default: return t[0].toUpperCase() + t.slice(1) + onto;
  }
}
function arrowSvg(s) {
  const m = s.maneuver;
  if (m.type === 'arrive') return '<svg viewBox="0 0 24 24"><path d="M12 2C8 2 5 5 5 9c0 5 7 13 7 13s7-8 7-13c0-4-3-7-7-7z" class="fill"/></svg>';
  if (m.type === 'roundabout' || m.type === 'rotary') return '<svg viewBox="0 0 24 24"><circle cx="12" cy="10" r="4.5"/><path d="M12 22v-7.5M16 6l3-3M19 3v4M19 3h-4"/></svg>';
  if ((m.modifier || '') === 'uturn') return '<svg viewBox="0 0 24 24"><path d="M8 21V9a4 4 0 0 1 8 0v4M12 10l4 4 4-4"/></svg>';
  const a = ANGLE[m.modifier] ?? 0;
  return `<svg viewBox="0 0 24 24" style="transform:rotate(${a}deg)"><path d="M12 21V5M6 11l6-6 6 6"/></svg>`;
}

async function fetchRoute(from, to) {
  const url = `${OSRM}${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
  const j = await fetch(url).then(r => r.json());
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.code || 'no route');
  return j.routes[0];
}
async function startRoute(dest, silent) {
  const from = getLast();
  if (!from) { toast('Chưa có vị trí GPS. Đợi GPS rồi thử lại.'); return; }
  if (!silent) toast('Đang tìm đường…');
  let r;
  try { r = await fetchRoute(from, dest); }
  catch { toast('Không tìm được đường. Kiểm tra mạng rồi thử lại.'); return; }
  const pts = r.geometry.coordinates.map(([lng, lat]) => L.latLng(lat, lng));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const steps = [];
  r.legs.forEach(leg => leg.steps.forEach(s => {
    if (s.maneuver.type === 'depart') return;
    const loc = L.latLng(s.maneuver.location[1], s.maneuver.location[0]);
    let bi = 0, bd = Infinity;
    pts.forEach((p, i) => { const d = dist(p, loc); if (d < bd) { bd = d; bi = i; } });
    steps.push({ s, at: cum[bi], text: instruction(s), told: 0 });
  }));
  R = { dest, pts, cum, steps, total: cum[cum.length - 1], dur: r.duration, idx: 0, off: 0, lastReroute: Date.now() };
  line.setLatLngs(pts).addTo(map); lineDone.setLatLngs([]).addTo(map); destMarker.setLatLng(dest).addTo(map);
  $('navG').href = `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}&travelmode=driving`;
  $('navTop').hidden = false; $('navBottom').hidden = false; document.body.classList.add('nav');
  if (!silent) { say('Bắt đầu chỉ đường. ' + (R.steps[0] ? 'Sau ' + fmtDist(R.steps[0].at) + ', ' + R.steps[0].text : '')); }
  update(from, 0);
}
function stopRoute(msg) {
  R = null; map.removeLayer(line); map.removeLayer(lineDone); map.removeLayer(destMarker);
  $('navTop').hidden = true; $('navBottom').hidden = true; document.body.classList.remove('nav');
  if (msg) { toast(msg); say(msg); }
}
$('navStop').addEventListener('click', () => stopRoute());

function update(ll, acc) {
  if (!R) return;
  // nearest route vertex, searching ahead of the last known position
  let bi = R.idx, bd = Infinity;
  const end = Math.min(R.pts.length, R.idx + 400);
  for (let i = Math.max(0, R.idx - 5); i < end; i++) { const d = dist(R.pts[i], ll); if (d < bd) { bd = d; bi = i; } }
  // interpolate along the segment for smoother distances
  R.idx = bi;
  const done = R.cum[bi];
  const remain = Math.max(0, R.total - done);

  if (remain < 35) { stopRoute('Bạn đã đến nơi'); return; }

  // off route → reroute
  if (bd > 60 && acc < 40) R.off++; else R.off = 0;
  if (R.off >= 3 && Date.now() - R.lastReroute > 15000) {
    R.lastReroute = Date.now(); R.off = 0; toast('Đang tìm lại đường…'); say('Đang tìm lại đường');
    startRoute(R.dest, true); return;
  }

  lineDone.setLatLngs(R.pts.slice(0, bi + 1));
  line.setLatLngs(R.pts.slice(bi));

  const next = R.steps.find(s => s.at > done + 5) || R.steps[R.steps.length - 1];
  const toNext = Math.max(0, next.at - done);
  $('navArrow').innerHTML = arrowSvg(next.s);
  $('navDist').textContent = fmtDist(toNext);
  $('navText').textContent = next.text;

  // voice prompts: ~500 m ahead and when close
  if (toNext < 600 && toNext > 250 && next.told < 1) { next.told = 1; say('Sau ' + fmtDist(toNext) + ', ' + next.text); }
  else if (toNext <= 80 && next.told < 2) { next.told = 2; say(next.text); }
}
addEventListener('cd:pos', e => update(e.detail.ll, e.detail.acc));
window.CD.say = say;
window.CD.isNavigating = () => !!R;
}
