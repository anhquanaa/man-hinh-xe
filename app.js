{
'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('cd.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cd.' + k, JSON.stringify(v)); } catch {} }
};

/* ---------- settings ---------- */
const S = Object.assign({ limit: 80, beep: true, dark: true, autoZoom: true, cal: 0, recMax: 5, north: false, autoLimit: true, camWarn: true, signs: true, keyTomTom: '', keyMapillary: '', keyGoong: '' }, store.get('settings', {}));
const saveS = () => store.set('settings', S);

/* ---------- toast & sheets ---------- */
let toastT;
function toast(msg, ms = 3500) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
const openSheet = id => $(id).classList.add('open');
const closeSheet = el => el.closest('.sheet').classList.remove('open');
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => closeSheet(b)));
document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s && s.id !== 'start' && s.id !== 'saveSheet') s.classList.remove('open'); }));

/* ---------- clock ---------- */
function tickClock() {
  const d = new Date();
  $('clock').textContent = d.getHours().toString().padStart(2, '0') + ':' + d.getMinutes().toString().padStart(2, '0');
}
tickClock(); setInterval(tickClock, 5000);

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false, attributionControl: true, zoomSnap: 0.5, inertia: false }).setView([21.0285, 105.8542], 16);
const tiles = {
  dark: L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', { maxZoom: 19, subdomains: 'abcd', attribution: '© OpenStreetMap © CARTO' }),
  light: L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { maxZoom: 19, subdomains: 'abcd', attribution: '© OpenStreetMap © CARTO' })
};
let curTiles;
function setTiles() {
  if (curTiles) map.removeLayer(curTiles);
  curTiles = S.dark ? tiles.dark : tiles.light; curTiles.addTo(map);
}
setTiles();
map.attributionControl.setPrefix(false);

const carIcon = L.divIcon({ className: 'car', iconSize: [46, 46],
  html: '<svg viewBox="0 0 46 46"><circle cx="23" cy="23" r="21" fill="rgba(10,132,255,.22)"/><path d="M23 7l11 30-11-6-11 6z" fill="#0a84ff" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>' });
const car = L.marker(map.getCenter(), { icon: carIcon, interactive: false, keyboard: false });
const accCircle = L.circle(map.getCenter(), { radius: 0, weight: 0, fillColor: '#0a84ff', fillOpacity: .12, interactive: false });

const mapEl = $('map'), wrap = $('mapwrap');
let shownRot = 0; // cumulative degrees applied to map (smooth across 0/360)
function layoutMap() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  const size = S.north ? 0 : Math.ceil(Math.hypot(w, h));
  if (S.north) {
    Object.assign(mapEl.style, { width: w + 'px', height: h + 'px', marginLeft: -w / 2 + 'px', marginTop: -h / 2 + 'px' });
  } else {
    Object.assign(mapEl.style, { width: size + 'px', height: size + 'px', marginLeft: -size / 2 + 'px', marginTop: -size / 2 + 'px' });
  }
  map.invalidateSize(false);
}
function applyRotation() {
  const target = S.north ? 0 : -heading;
  let delta = ((target - shownRot) % 360 + 540) % 360 - 180;
  shownRot += delta;
  mapEl.style.transform = `rotate(${shownRot}deg)`;
  const arrow = car.getElement()?.querySelector('svg');
  if (arrow) arrow.style.transform = `rotate(${heading}deg)`; // marker lives inside the (rotated) map, so always use true heading
}
new ResizeObserver(() => { layoutMap(); if (follow && last) map.setView(last.ll, map.getZoom(), { animate: false }); }).observe(wrap);
layoutMap();
requestAnimationFrame(() => mapEl.classList.add('ready'));

let follow = true, zoomOffset = 0;
map.on('dragstart', () => { follow = false; $('bCenter').hidden = false; });
$('bCenter').addEventListener('click', () => {
  follow = true; $('bCenter').hidden = true; zoomOffset = 0;
  if (last) map.setView(last.ll, targetZoom(), { animate: true });
});
$('bZin').addEventListener('click', () => { zoomOffset += 1; map.setZoom(map.getZoom() + 1); });
$('bZout').addEventListener('click', () => { zoomOffset -= 1; map.setZoom(map.getZoom() - 1); });
function setNorthUI() { $('northTxt').textContent = S.north ? 'Hướng Bắc' : 'Theo xe'; }
$('bNorth').addEventListener('click', () => {
  S.north = !S.north; saveS(); setNorthUI(); layoutMap(); applyRotation();
  if (last) map.setView(last.ll, map.getZoom(), { animate: false });
  toast(S.north ? 'Bản đồ cố định hướng Bắc' : 'Bản đồ xoay theo hướng xe');
});
setNorthUI();

function targetZoom() {
  if (!S.autoZoom) return map.getZoom();
  const v = speedKmh;
  const base = v < 25 ? 17 : v < 50 ? 16.5 : v < 75 ? 16 : v < 100 ? 15.5 : 15;
  return Math.max(3, Math.min(19, base + zoomOffset));
}

/* ---------- GPS / speed ---------- */
let last = null, speedKmh = 0, heading = 0, haveFix = false;
const trip = Object.assign({ dist: 0, max: 0, moving: 0, start: Date.now() }, store.get('trip', {}));
const R = 6371000, rad = d => d * Math.PI / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

let headAnchor = null;
function onPos(p) {
  const c = p.coords, t = p.timestamp || Date.now();
  const ll = L.latLng(c.latitude, c.longitude);
  const acc = c.accuracy || 999;
  $('gps').className = acc <= 20 ? 'ok' : acc <= 60 ? 'mid' : 'bad';
  $('gps').textContent = 'GPS ±' + Math.round(acc) + 'm';

  let v = (c.speed != null && c.speed >= 0 && !Number.isNaN(c.speed)) ? c.speed : null; // m/s
  if (last) {
    const dt = (t - last.t) / 1000;
    const d = dist(last.ll, ll);
    if (v == null) {
      // no speed from the device: derive it, but only over a long enough interval to avoid spikes
      if (dt < 0.9) return;
      v = d / dt;
      if (v * 3.6 > 250) return; // GPS jump, ignore
    }
    if (dt > 0 && dt < 30 && acc <= 40 && v * 3.6 > 2 && d < 70 * dt) trip.dist += d;
    if (dt > 0 && dt < 30 && v * 3.6 > 3) trip.moving += dt;
  }
  let kmh = (v || 0) * 3.6 * (1 + S.cal / 100);
  if (kmh < 2) kmh = 0;
  speedKmh = haveFix ? speedKmh * 0.35 + kmh * 0.65 : kmh;
  if (kmh === 0 && speedKmh < 2) speedKmh = 0;
  if (acc <= 40) trip.max = Math.max(trip.max, speedKmh);

  // heading: prefer device course while moving, else bearing from movement
  if (c.heading != null && !Number.isNaN(c.heading) && c.heading >= 0 && kmh > 5) {
    heading = c.heading;
  } else if (headAnchor && dist(headAnchor, ll) > 10 && kmh > 3) {
    heading = bearing(headAnchor, ll); headAnchor = ll;
  }
  if (!headAnchor || kmh <= 3) headAnchor = ll;

  last = { ll, t };
  car.setLatLng(ll); accCircle.setLatLng(ll).setRadius(acc);
  if (!haveFix) { car.addTo(map); accCircle.addTo(map); haveFix = true; map.setView(ll, targetZoom(), { animate: false }); }
  else if (follow) map.setView(ll, targetZoom(), { animate: true, duration: 0.8 });
  applyRotation();
  render();
  dispatchEvent(new CustomEvent('cd:pos', { detail: { ll, kmh: speedKmh, acc, heading } }));
}
function onPosErr(e) {
  $('gps').className = 'bad'; $('gps').textContent = 'Mất GPS';
  if (e.code === 1) toast('Chưa có quyền vị trí. Vào Cài đặt → Quyền riêng tư → Dịch vụ định vị → Trang web Safari → "Khi dùng App".', 9000);
}
function startGPS() {
  if (!('geolocation' in navigator)) { toast('Máy không hỗ trợ GPS'); return; }
  navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
}

/* ---------- render ---------- */
function fmtDur(s) { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h + ':' + String(m).padStart(2, '0'); }
let over = false;
// limit from road data (set by data.js): { value, est, src } or null
let autoLim = null;
const effLimit = () => (S.autoLimit && autoLim) ? autoLim.value : S.limit;
function setAutoLimit(v) {
  const same = (!v && !autoLim) || (v && autoLim && v.value === autoLim.value && v.est === autoLim.est);
  autoLim = v; if (!same) { drawLimits(); render(); }
}
function render() {
  const sp = Math.round(speedKmh);
  $('speed').textContent = haveFix ? sp : '--';
  $('speed').classList.toggle('three', sp >= 100);
  over = haveFix && sp > effLimit();
  document.body.classList.toggle('over', over);
  renderTrip();
}
function renderTrip() {
  $('tDist').textContent = (trip.dist / 1000).toFixed(trip.dist < 100000 ? 1 : 0);
  $('tMax').textContent = Math.round(trip.max);
  $('tAvg').textContent = trip.moving > 30 ? Math.round(trip.dist / 1000 / (trip.moving / 3600)) : 0;
  $('tTime').textContent = fmtDur((Date.now() - trip.start) / 1000);
}
setInterval(() => { renderTrip(); store.set('trip', trip); }, 10000);
renderTrip();

/* ---------- speed limit & beep ---------- */
let actx;
function beep() {
  if (!actx || !S.beep) return;
  const now = actx.currentTime;
  [0, 0.22].forEach(off => {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'square'; o.frequency.value = 1100;
    g.gain.setValueAtTime(0.0001, now + off); g.gain.exponentialRampToValueAtTime(0.25, now + off + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + off + 0.16);
    o.connect(g).connect(actx.destination); o.start(now + off); o.stop(now + off + 0.18);
  });
}
setInterval(() => { if (over) beep(); }, 4000);
let wasOver = false;
setInterval(() => { if (over && !wasOver) beep(); wasOver = over; }, 500);

const LIMITS = [30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
function drawLimits() {
  const useAuto = S.autoLimit && autoLim;
  $('limitVal').textContent = (useAuto && autoLim.est ? '≈' : '') + effLimit();
  $('limit').classList.toggle('est', !!(useAuto && autoLim.est));
  $('limitSrc').textContent = !S.autoLimit ? 'Đang dùng mức bạn chọn: ' + S.limit + ' km/h.'
    : useAuto ? 'Đang tự lấy theo đường: ' + autoLim.value + ' km/h (' + autoLim.src + ').'
    : 'Chưa có dữ liệu con đường này, tạm dùng ' + S.limit + ' km/h.';
  $('autoLimit').checked = S.autoLimit;
  const g = $('limitGrid'); g.textContent = '';
  LIMITS.forEach(n => {
    const b = document.createElement('button'); b.textContent = n; b.className = n === S.limit ? 'sel' : '';
    b.addEventListener('click', () => { S.limit = n; if (S.autoLimit) { S.autoLimit = false; toast('Đã tắt tự động, dùng ' + n + ' km/h'); } saveS(); drawLimits(); render(); });
    g.appendChild(b);
  });
}
$('autoLimit').addEventListener('change', e => { S.autoLimit = e.target.checked; saveS(); drawLimits(); render(); });
drawLimits();
$('limit').addEventListener('click', () => openSheet('limitSheet'));
$('beepOn').checked = S.beep;
$('beepOn').addEventListener('change', e => { S.beep = e.target.checked; saveS(); });

/* ---------- menu ---------- */
$('bMenu').addEventListener('click', () => openSheet('menuSheet'));
$('optDark').checked = S.dark; $('optAutoZoom').checked = S.autoZoom; $('optCal').value = S.cal; $('optRecMax').value = S.recMax;
$('optDark').addEventListener('change', e => { S.dark = e.target.checked; saveS(); setTiles(); });
$('optAutoZoom').addEventListener('change', e => { S.autoZoom = e.target.checked; saveS(); });
$('optCal').addEventListener('change', e => { S.cal = Math.max(-10, Math.min(10, +e.target.value || 0)); e.target.value = S.cal; saveS(); });
$('optRecMax').addEventListener('change', e => { S.recMax = Math.max(1, Math.min(30, +e.target.value || 5)); e.target.value = S.recMax; saveS(); });
$('bReset').addEventListener('click', () => {
  Object.assign(trip, { dist: 0, max: 0, moving: 0, start: Date.now() }); store.set('trip', trip); renderTrip(); toast('Đã đặt lại chuyến đi');
});

/* ---------- keep screen awake ---------- */
let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch {}
  try { await $('keep').play(); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); if (actx?.state === 'suspended') actx.resume(); } });

/* ---------- camera & recording ---------- */
let stream = null, rec = null, chunks = [], recStart = 0, recTimer = null, lastBlob = null;
async function camOn() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    $('camv').srcObject = stream; await $('camv').play().catch(() => {});
    $('cam').hidden = false; $('bCam').classList.add('on'); $('bRec').disabled = !('MediaRecorder' in window);
  } catch (e) {
    toast('Không mở được camera. Vào Cài đặt → Safari → Camera → "Cho phép".', 7000);
  }
}
function camOff() {
  if (rec && rec.state === 'recording') rec.stop();
  stream?.getTracks().forEach(t => t.stop()); stream = null;
  $('cam').hidden = true; $('cam').classList.remove('full'); $('bCam').classList.remove('on'); $('bRec').disabled = true;
}
$('bCam').addEventListener('click', () => stream ? camOff() : camOn());
$('bSwap').addEventListener('click', () => $('cam').classList.toggle('full'));

function pickMime() {
  for (const m of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'])
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  return '';
}
function recStartFn() {
  if (!stream) return;
  const mime = pickMime();
  try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2500000 } : undefined); }
  catch { toast('Máy không hỗ trợ quay video trong trình duyệt'); return; }
  chunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    clearInterval(recTimer); $('recDot').hidden = true; $('bRec').classList.remove('on');
    if (!chunks.length) return;
    lastBlob = new Blob(chunks, { type: rec.mimeType || mime || 'video/mp4' }); chunks = [];
    $('saveV').src = URL.createObjectURL(lastBlob); openSheet('saveSheet');
  };
  rec.start(1000); recStart = Date.now();
  $('recDot').hidden = false; $('bRec').classList.add('on');
  recTimer = setInterval(() => {
    const s = (Date.now() - recStart) / 1000;
    $('recTime').textContent = Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
    if (s >= S.recMax * 60) { rec.stop(); toast('Đã đủ thời gian quay tối đa'); }
  }, 500);
}
$('bRec').addEventListener('click', () => { if (rec && rec.state === 'recording') rec.stop(); else recStartFn(); });

function stamp() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }
$('bSave').addEventListener('click', async () => {
  if (!lastBlob) return;
  const ext = lastBlob.type.includes('webm') ? 'webm' : 'mp4';
  const file = new File([lastBlob], `xe-${stamp()}.${ext}`, { type: lastBlob.type });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); }
    closeSave();
  } catch (e) { if (e.name !== 'AbortError') toast('Không lưu được video'); }
});
function closeSave() { $('saveSheet').classList.remove('open'); URL.revokeObjectURL($('saveV').src); $('saveV').removeAttribute('src'); lastBlob = null; }
$('bDiscard').addEventListener('click', closeSave);

/* ---------- phone / quick dial ---------- */
$('bPhone').addEventListener('click', () => openSheet('phoneSheet'));
let favs = store.get('favs', []);
function drawFavs() {
  const g = $('favs'); g.textContent = '';
  favs.forEach((f, i) => {
    const a = document.createElement('a'); a.href = 'tel:' + f.num;
    const n = document.createElement('span'); n.textContent = f.name || f.num;
    const s = document.createElement('small'); s.textContent = f.num;
    const x = document.createElement('span'); x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', 'Xóa');
    x.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); favs.splice(i, 1); store.set('favs', favs); drawFavs(); });
    a.append(n, s, x); g.appendChild(a);
  });
}
drawFavs();
$('favAdd').addEventListener('click', () => {
  const num = $('favNum').value.replace(/[^\d+]/g, ''), name = $('favName').value.trim().slice(0, 20);
  if (num.length < 3) { toast('Nhập số điện thoại'); return; }
  favs.push({ name, num }); store.set('favs', favs); drawFavs(); $('favNum').value = ''; $('favName').value = '';
});

/* ---------- start ---------- */
if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) $('installHint').hidden = true;
$('bStart').addEventListener('click', () => {
  try { actx = new (window.AudioContext || window.webkitAudioContext)(); const b = actx.createBuffer(1, 1, 22050), s = actx.createBufferSource(); s.buffer = b; s.connect(actx.destination); s.start(0); } catch {}
  keepAwake(); startGPS();
  $('start').classList.remove('open');
  toast('Đang tìm GPS…');
});

window.CD = { map, toast, openSheet, store, S, saveS, beep, setAutoLimit, getLast: () => last && last.ll, getHeading: () => heading, getSpeed: () => speedKmh, follow: () => follow };

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
