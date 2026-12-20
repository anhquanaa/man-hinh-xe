{
'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('cd.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cd.' + k, JSON.stringify(v)); } catch {} }
};

/* ---------- settings ---------- */
const S = Object.assign({ limit: 80, beep: true, autoLimit: true, camWarn: true, signs: true, keyTomTom: '', keyMapillary: '', keyGoong: '' }, store.get('settings', {}));
const saveS = () => store.set('settings', S);

/* ---------- toast & sheets ---------- */
let toastT;
function toast(msg, ms = 3500) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('.sheet').classList.remove('open')));
document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s && s.id !== 'start') s.classList.remove('open'); }));

/* ---------- map (always follows the car, rotated to the direction of travel) ---------- */
const map = L.map('map', { zoomControl: false, attributionControl: true, zoomSnap: 0.5, inertia: false }).setView([21.0285, 105.8542], 16);
L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', { maxZoom: 19, subdomains: 'abcd', attribution: '© OpenStreetMap © CARTO' }).addTo(map);
map.attributionControl.setPrefix(false);

const car = L.marker(map.getCenter(), { interactive: false, keyboard: false, icon: L.divIcon({ className: 'car', iconSize: [46, 46],
  html: '<svg viewBox="0 0 46 46"><circle cx="23" cy="23" r="21" fill="rgba(10,132,255,.22)"/><path d="M23 7l11 30-11-6-11 6z" fill="#0a84ff" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>' }) });

const mapEl = $('map'), wrap = $('mapwrap');
let shownRot = 0;
function layoutMap() {
  // The car sits below the middle of the screen so more road ahead is visible.
  // The map is a square big enough to cover the screen at any rotation around that point.
  const w = wrap.clientWidth, h = wrap.clientHeight, shift = Math.round(h * 0.2);
  const size = 2 * Math.ceil(Math.hypot(w / 2, h / 2 + shift));
  Object.assign(mapEl.style, { width: size + 'px', height: size + 'px', marginLeft: -size / 2 + 'px', marginTop: (-size / 2 + shift) + 'px' });
  map.invalidateSize(false);
}
function applyRotation() {
  shownRot += ((-heading - shownRot) % 360 + 540) % 360 - 180;
  mapEl.style.transform = `rotate(${shownRot}deg)`;
  const arrow = car.getElement()?.querySelector('svg');
  if (arrow) arrow.style.transform = `rotate(${heading}deg)`;
}
new ResizeObserver(() => { layoutMap(); if (last) map.setView(last.ll, map.getZoom(), { animate: false }); }).observe(wrap);
layoutMap();
requestAnimationFrame(() => mapEl.classList.add('ready'));

// if the map is dragged, follow the car again after a few seconds
let follow = true, refollowT;
map.on('dragstart', () => { follow = false; clearTimeout(refollowT); });
map.on('dragend', () => { clearTimeout(refollowT); refollowT = setTimeout(() => { follow = true; if (last) map.setView(last.ll, targetZoom()); }, 8000); });
const targetZoom = () => speedKmh < 25 ? 17 : speedKmh < 50 ? 16.5 : speedKmh < 75 ? 16 : speedKmh < 100 ? 15.5 : 15;

/* ---------- GPS / speed ---------- */
let last = null, speedKmh = 0, heading = 0, haveFix = false, headAnchor = null;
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
function onPos(p) {
  const c = p.coords, t = p.timestamp || Date.now();
  const ll = L.latLng(c.latitude, c.longitude);
  const acc = c.accuracy || 999;
  let v = (c.speed != null && c.speed >= 0 && !Number.isNaN(c.speed)) ? c.speed : null; // m/s
  if (last && v == null) {
    // no speed from the device: derive it over a long enough interval to avoid spikes
    const dt = (t - last.t) / 1000;
    if (dt < 0.9) return;
    v = dist(last.ll, ll) / dt;
    if (v * 3.6 > 250) return; // GPS jump
  }
  let kmh = (v || 0) * 3.6;
  if (kmh < 2) kmh = 0;
  speedKmh = haveFix ? speedKmh * 0.35 + kmh * 0.65 : kmh;
  if (kmh === 0 && speedKmh < 2) speedKmh = 0;

  if (c.heading != null && !Number.isNaN(c.heading) && c.heading >= 0 && kmh > 5) heading = c.heading;
  else if (headAnchor && dist(headAnchor, ll) > 10 && kmh > 3) { heading = bearing(headAnchor, ll); headAnchor = ll; }
  if (!headAnchor || kmh <= 3) headAnchor = ll;

  last = { ll, t };
  car.setLatLng(ll);
  if (!haveFix) { car.addTo(map); haveFix = true; map.setView(ll, targetZoom(), { animate: false }); }
  else if (follow) map.setView(ll, targetZoom(), { animate: true, duration: 0.8 });
  applyRotation();
  render();
  dispatchEvent(new CustomEvent('cd:pos', { detail: { ll, kmh: speedKmh, acc, heading } }));
}
function onPosErr(e) {
  if (e.code === 1) toast('Chưa có quyền vị trí. Vào Cài đặt → Quyền riêng tư → Dịch vụ định vị → Trang web Safari → "Khi dùng App".', 9000);
}

/* ---------- speed & limit ---------- */
let over = false, autoLim = null; // autoLim: { value, est, src } from data.js
const effLimit = () => (S.autoLimit && autoLim) ? autoLim.value : S.limit;
function setAutoLimit(v) {
  const same = (!v && !autoLim) || (v && autoLim && v.value === autoLim.value && v.est === autoLim.est);
  autoLim = v; if (!same) { drawLimit(); render(); }
}
function render() {
  const sp = Math.round(speedKmh);
  $('speed').textContent = haveFix ? sp : '--';
  $('speed').classList.toggle('three', sp >= 100);
  over = haveFix && sp > effLimit();
  document.body.classList.toggle('over', over);
}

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
let wasOver = false, lastBeep = 0;
setInterval(() => {
  if (over && (!wasOver || Date.now() - lastBeep > 4000)) { beep(); lastBeep = Date.now(); }
  wasOver = over;
}, 500);

const LIMITS = [30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
function drawLimit() {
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
    b.addEventListener('click', () => { S.limit = n; S.autoLimit = false; saveS(); drawLimit(); render(); });
    g.appendChild(b);
  });
}
$('autoLimit').addEventListener('change', e => { S.autoLimit = e.target.checked; saveS(); drawLimit(); render(); });
$('beepOn').checked = S.beep;
$('beepOn').addEventListener('change', e => { S.beep = e.target.checked; saveS(); });
$('limit').addEventListener('click', () => $('limitSheet').classList.add('open'));
drawLimit();

/* ---------- keep screen awake ---------- */
async function keepAwake() {
  try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch {}
  try { await $('keep').play(); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); if (actx?.state === 'suspended') actx.resume(); } });

/* ---------- start ---------- */
$('bStart').addEventListener('click', () => {
  try { actx = new (window.AudioContext || window.webkitAudioContext)(); const b = actx.createBuffer(1, 1, 22050), s = actx.createBufferSource(); s.buffer = b; s.connect(actx.destination); s.start(0); } catch {}
  keepAwake();
  if ('geolocation' in navigator) navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  else toast('Máy không hỗ trợ GPS');
  $('start').classList.remove('open');
});

window.CD = { map, toast, store, S, saveS, beep, setAutoLimit, getLast: () => last && last.ll, getHeading: () => heading, getSpeed: () => speedKmh };

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
