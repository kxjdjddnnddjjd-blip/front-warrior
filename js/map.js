// =====================================================================
//  FRONT WARRIOR — движок карты
//  Проекция: равнопромежуточная (с вертикальным растяжением, как в HOI4)
//  Мир разбит на сетку 0.5° — каждая клетка суши имеет владельца и контролёра.
// =====================================================================
const RES = 0.5;
const LAT_TOP = 84, LAT_BOT = -58;
const VS = 1.22;                       // вертикальное растяжение карты
const GW = Math.round(360 / RES);      // 720
const GH = Math.round((LAT_TOP - LAT_BOT) / RES); // 284
const WORLD_H = LAT_TOP - LAT_BOT;     // 142

const M = {
  canvas: null, ctx: null, dpr: 1, W: 0, H: 0,
  z: 4, ox: 0, oy: 0,
  entities: [], byKey: {},
  landPath: null,
  owner0: null, owner: null, ctrl: null,
  overlay: null, ovCtx: null, ovImg: null,
  layer: null, layerCtx: null, layerDirty: true, overlayDirty: true, frontsDirty: true,
  fronts: null, hoverEnt: -1, selEnt: -1,
  noisePattern: null, cities: [],
  hitCtx: null,
};

// ---------- утилиты координат ----------
function wrapLon(l) { while (l < -180) l += 360; while (l >= 180) l -= 360; return l; }
function dLon(a, b) { let d = b - a; while (d > 180) d -= 360; while (d < -180) d += 360; return d; }
function geoDist(lon1, lat1, lon2, lat2) {
  const k = Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  const dx = dLon(lon1, lon2) * k, dy = lat2 - lat1;
  return Math.sqrt(dx * dx + dy * dy);
}
function cellOf(lon, lat) {
  lon = wrapLon(lon);
  const c = Math.floor((lon + 180) / RES), r = Math.floor((LAT_TOP - lat) / RES);
  if (c < 0 || c >= GW || r < 0 || r >= GH) return -1;
  return r * GW + c;
}
function cellLon(i) { return -180 + ((i % GW) + 0.5) * RES; }
function cellLat(i) { return LAT_TOP - (Math.floor(i / GW) + 0.5) * RES; }
function toScreen(lon, lat) { return [M.ox + (lon + 180) * M.z, M.oy + (LAT_TOP - lat) * M.z * VS]; }
function toGeo(sx, sy) { return [(sx - M.ox) / M.z - 180, LAT_TOP - (sy - M.oy) / (M.z * VS)]; }

function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(r, g, b) { return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
function shade(hex, f) { const [r, g, b] = hexToRgb(hex); return f >= 0 ? rgbToHex(r + (255 - r) * f, g + (255 - g) * f, b + (255 - b) * f) : rgbToHex(r * (1 + f), g * (1 + f), b * (1 + f)); }
function mixHex(a, b, t) { const x = hexToRgb(a), y = hexToRgb(b); return rgbToHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t); }
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

// ---------- загрузка ----------
async function loadWorldTopo(onStatus) {
  const urls = [
    'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json',
    'https://unpkg.com/world-atlas@2.0.2/countries-50m.json',
    'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json',
  ];
  for (const u of urls) {
    try {
      onStatus && onStatus('Загрузка карты мира…');
      const r = await fetch(u);
      if (!r.ok) throw new Error(r.status);
      return await r.json();
    } catch (e) { console.warn('Не удалось загрузить', u, e); }
  }
  throw new Error('Не удалось загрузить карту мира. Проверьте подключение к интернету.');
}

function createEntity(key, enName) {
  const d = COUNTRY_DATA[key];
  const idx = M.entities.length;
  let e;
  if (d) {
    e = { key, name: d[0], iso2: d[1], capName: d[2], capLat: d[3], capLon: d[4], armyK: d[5], pop: d[6], gdp: d[7], faction: d[8] || null };
  } else {
    e = { key, name: enName || key, iso2: null, capName: 'Столица', capLat: null, capLon: null, armyK: 0.5, pop: 0.3, gdp: 2, faction: null };
  }
  e.idx = idx;
  e.features = [];
  if (MAJOR_COLORS[key]) e.color = MAJOR_COLORS[key];
  else {
    const h = hashStr(key + (e.name || ''));
    e.color = hslToHex(h % 360, 22 + (h >> 9) % 22, 38 + (h >> 17) % 20);
  }
  e.rgb = hexToRgb(e.color);
  M.entities.push(e); M.byKey[key] = e;
  return e;
}

function resolveKey(f) {
  const name = (f.properties && f.properties.name) || '';
  let key = (f.id !== undefined && f.id !== null && f.id !== '-99' && f.id !== '') ? String(f.id) : null;
  if (key && !COUNTRY_DATA[key] && !PARENTS[key] && NAME_TO_KEY[name]) key = NAME_TO_KEY[name];
  if (!key) key = NAME_TO_KEY[name] || PARENTS[name] && name || name;
  if (PARENTS[key]) key = PARENTS[key];
  return { key, name };
}

function buildEntities(topo) {
  const fc = topojson.feature(topo, topo.objects.countries);
  const proj = d3.geoEquirectangular().scale(180 / Math.PI).translate([180, LAT_TOP]).precision(0.05);
  const gp = d3.geoPath(proj);
  for (const f of fc.features) {
    const nm = (f.properties && f.properties.name) || '';
    if (f.id === '010' || nm === 'Antarctica' || nm === 'Fr. S. Antarctic Lands' && false) continue;
    const { key, name } = resolveKey(f);
    const e = M.byKey[key] || createEntity(key, name);
    e.features.push(f);
  }
  let all = '';
  for (const e of M.entities) {
    let s = '';
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, best = null, bestA = -1;
    for (const f of e.features) {
      const p = gp(f); if (p) s += p;
      // крупнейший полигон — для подписи
      const g = f.geometry; if (!g) continue;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const pc of polys) {
        const poly = { type: 'Polygon', coordinates: pc };
        const a = d3.geoArea(poly);
        if (a > bestA && a < 2 * Math.PI) { bestA = a; best = poly; }
      }
    }
    for (const f of e.features) {
      const b = gp.bounds(f);
      if (isFinite(b[0][0])) { x0 = Math.min(x0, b[0][0]); y0 = Math.min(y0, b[0][1]); x1 = Math.max(x1, b[1][0]); y1 = Math.max(y1, b[1][1]); }
    }
    e.pathStr = s;
    e.path = new Path2D(s);
    e.bbox = [x0, y0, x1, y1];
    if (best) {
      const c = d3.geoCentroid(best);
      const b = gp.bounds(best);
      e.label = { lon: c[0], lat: c[1], w: b[1][0] - b[0][0], h: b[1][1] - b[0][1] };
      e.area = bestA;
    } else { e.label = null; e.area = 0; }
    if (e.capLat === null) {
      if (e.label) { e.capLat = e.label.lat; e.capLon = e.label.lon; } else { e.capLat = 0; e.capLon = 0; }
    }
    all += s;
  }
  M.landPath = new Path2D(all);
}

// Цветовые коды для растровой выборки (псевдослучайные, чтобы смешения пикселей не совпадали)
function codeFor(idx) {
  let x = Math.imul(idx + 1, 2654435761) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13;
  return x & 0xFFFFFF;
}

function buildGrid() {
  const SS = 4, w = GW * SS, h = GH * SS;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.setTransform(SS / RES, 0, 0, SS / RES, 0, 0);
  const codeMap = new Map();
  for (const e of M.entities) {
    let c = codeFor(e.idx);
    while (codeMap.has(c)) c = (c + 7919) & 0xFFFFFF;
    codeMap.set(c, e.idx);
    cx.fillStyle = '#' + c.toString(16).padStart(6, '0');
    cx.fill(e.path);
  }
  const data = cx.getImageData(0, 0, w, h).data;
  const N = GW * GH;
  const owner0 = new Int16Array(N).fill(-1);
  const ks = new Int32Array(16), cs = new Int32Array(16);
  for (let r = 0; r < GH; r++) {
    for (let c = 0; c < GW; c++) {
      let n = 0;
      for (let sy = 0; sy < SS; sy++) {
        let p = ((r * SS + sy) * w + c * SS) * 4;
        for (let sx = 0; sx < SS; sx++, p += 4) {
          if (data[p + 3] !== 255) continue;
          const code = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
          const k = codeMap.get(code);
          if (k === undefined) continue;
          let j = 0; while (j < n && ks[j] !== k) j++;
          if (j === n) { ks[n] = k; cs[n] = 1; n++; } else cs[j]++;
        }
      }
      if (n) {
        let bi = 0; for (let j = 1; j < n; j++) if (cs[j] > cs[bi]) bi = j;
        if (cs[bi] >= 3) owner0[r * GW + c] = ks[bi];
      }
    }
  }
  // Карликовые государства — минимум одна клетка
  const counts = new Int32Array(M.entities.length);
  for (let i = 0; i < N; i++) if (owner0[i] >= 0) counts[owner0[i]]++;
  for (const e of M.entities) {
    if (counts[e.idx] === 0) {
      const i = cellOf(e.capLon, e.capLat);
      if (i >= 0) { if (owner0[i] >= 0) counts[owner0[i]]--; owner0[i] = e.idx; counts[e.idx]++; }
    }
  }
  for (const e of M.entities) e.cells0 = counts[e.idx];
  M.owner0 = owner0;
  M.owner = new Int16Array(owner0);
  M.ctrl = new Int16Array(owner0);
  M.overlay = document.createElement('canvas'); M.overlay.width = GW; M.overlay.height = GH;
  M.ovCtx = M.overlay.getContext('2d');
  M.ovImg = M.ovCtx.createImageData(GW, GH);
  M.occ = document.createElement('canvas'); M.occ.width = GW; M.occ.height = GH;
  M.occCtx = M.occ.getContext('2d');
  M.occImg = M.occCtx.createImageData(GW, GH);
  // город → клетка
  M.cities = [];
  for (const e of M.entities) {
    if (COUNTRY_DATA[e.key]) M.cities.push({ name: e.capName, lat: e.capLat, lon: e.capLon, capital: true, ent: e.idx });
  }
  for (const c of CITIES) M.cities.push({ name: c[0], lat: c[1], lon: c[2], capital: false, ent: -1 });
  for (const c of M.cities) {
    c.cell = cellOf(c.lon, c.lat);
    if (c.cell >= 0 && owner0[c.cell] < 0) {
      // город на берегу попал в морскую клетку — ищем ближайшую сушу
      let best = -1, bd = 1e9;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
        const j = c.cell + dr * GW + dc;
        if (j >= 0 && j < N && owner0[j] >= 0) { const d = dr * dr + dc * dc; if (d < bd) { bd = d; best = j; } }
      }
      c.cell = best;
    }
  }
  M.cities = M.cities.filter(c => c.cell >= 0);
  M.cityByCell = new Map();
  for (const c of M.cities) {
    c.ent0 = owner0[c.cell];
    if (!M.cityByCell.has(c.cell)) M.cityByCell.set(c.cell, []);
    M.cityByCell.get(c.cell).push(c);
  }
  M.hitCtx = document.createElement('canvas').getContext('2d');
}

function makeNoise() {
  const s = 256, cv = document.createElement('canvas'); cv.width = cv.height = s;
  const cx = cv.getContext('2d'); const img = cx.createImageData(s, s);
  for (let i = 0; i < s * s; i++) {
    const v = 128 + (Math.random() - 0.5) * 120;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  M.noisePattern = M.layerCtx.createPattern(cv, 'repeat');
  // диагональная штриховка оккупированных земель
  const sc = document.createElement('canvas'); sc.width = sc.height = 12;
  const sx = sc.getContext('2d');
  sx.strokeStyle = 'rgba(0,0,0,0.38)'; sx.lineWidth = 3.2;
  sx.beginPath();
  for (let k = -12; k <= 24; k += 12) { sx.moveTo(k, 12); sx.lineTo(k + 12, 0); }
  sx.stroke();
  M.tmp = document.createElement('canvas');
  M.tmpCtx = M.tmp.getContext('2d');
  M.stripePattern = M.tmpCtx.createPattern(sc, 'repeat');
}

// ---------- контроль клеток ----------
function setOverlayPixel(i) {
  const d = M.ovImg.data, p = i * 4, c = M.ctrl[i];
  const o = M.occImg.data;
  if (c < 0 || (c === M.owner0[i] && M.owner[i] === c)) { d[p + 3] = 0; o[p + 3] = 0; return; }
  const rgb = M.entities[c].rgb;
  const occ = M.owner[i] !== c;
  const f = occ ? 0.86 : 1;
  d[p] = rgb[0] * f; d[p + 1] = rgb[1] * f; d[p + 2] = rgb[2] * f; d[p + 3] = 255;
  o[p + 3] = occ ? 255 : 0;
}
function rebuildOverlay() {
  for (let i = 0; i < GW * GH; i++) setOverlayPixel(i);
  M.overlayDirty = true; M.frontsDirty = true;
}
M.changed = null; // список изменённых клеток (для сетевой синхронизации)
function markChanged(i) { if (M.changed) M.changed.push(i); }
function setCtrl(i, k) {
  if (M.ctrl[i] === k) return;
  M.ctrl[i] = k; setOverlayPixel(i); markChanged(i);
  M.overlayDirty = true; M.frontsDirty = true;
}
function setOwner(i, k) {
  M.owner[i] = k; M.ctrl[i] = k; setOverlayPixel(i); markChanged(i);
  M.overlayDirty = true; M.frontsDirty = true;
}

function computeFronts() {
  const segs = [];
  const P = G.me;
  const fo = P >= 0 && G.foes[P];
  if (fo && fo.size) {
    const ctrl = M.ctrl;
    for (let r = 0; r < GH; r++) {
      for (let c = 0; c < GW; c++) {
        const i = r * GW + c, a = ctrl[i];
        if (a < 0) continue;
        if (c < GW - 1) {
          const b = ctrl[i + 1];
          if (b >= 0 && ((a === P && fo.has(b)) || (b === P && fo.has(a)))) segs.push((c + 1) * RES, r * RES, (c + 1) * RES, (r + 1) * RES);
        }
        if (r < GH - 1) {
          const b = ctrl[i + GW];
          if (b >= 0 && ((a === P && fo.has(b)) || (b === P && fo.has(a)))) segs.push(c * RES, (r + 1) * RES, (c + 1) * RES, (r + 1) * RES);
        }
      }
    }
  }
  M.fronts = segs;
  M.frontsDirty = false;
}

// ---------- вид ----------
function minZoom() { return Math.max(M.W / 360, M.H / (WORLD_H * VS)); }
function clampView() {
  const mz = minZoom();
  if (M.z < mz) M.z = mz;
  if (M.z > 220) M.z = 220;
  const ww = 360 * M.z, wh = WORLD_H * VS * M.z;
  M.ox = Math.min(0, Math.max(M.W - ww, M.ox));
  M.oy = Math.min(0, Math.max(M.H - wh, M.oy));
}
function zoomAt(sx, sy, factor) {
  const [lon, lat] = toGeo(sx, sy);
  M.z *= factor; clampView();
  const [nx, ny] = toScreen(lon, lat);
  M.ox += sx - nx; M.oy += sy - ny; clampView();
  M.layerDirty = true;
}
function centerOn(lon, lat, z) {
  if (z) M.z = z;
  clampView();
  M.ox = M.W / 2 - (lon + 180) * M.z;
  M.oy = M.H / 2 - (LAT_TOP - lat) * M.z * VS;
  clampView(); M.layerDirty = true;
}
function resizeCanvas() {
  M.dpr = Math.min(window.devicePixelRatio || 1, 2);
  M.W = window.innerWidth; M.H = window.innerHeight;
  for (const cv of [M.canvas, M.layer, M.tmp]) {
    cv.width = Math.round(M.W * M.dpr); cv.height = Math.round(M.H * M.dpr);
  }
  M.canvas.style.width = M.W + 'px'; M.canvas.style.height = M.H + 'px';
  clampView(); M.layerDirty = true;
}

// ---------- попадание ----------
function entityAt(sx, sy) {
  const [lon, lat] = toGeo(sx, sy);
  const i = cellOf(lon, lat);
  const wx = lon + 180, wy = LAT_TOP - lat;
  // точная проверка полигонов (для мелких стран)
  let hit = -1, hitA = 1e9;
  for (const e of M.entities) {
    const b = e.bbox;
    if (wx < b[0] || wx > b[2] || wy < b[1] || wy > b[3]) continue;
    if ((b[2] - b[0]) * (b[3] - b[1]) > hitA) continue;
    if (M.hitCtx.isPointInPath(e.path, wx, wy)) { hit = e.idx; hitA = (b[2] - b[0]) * (b[3] - b[1]); }
  }
  if (hit >= 0) {
    // если клетка принадлежит другому (аннексия) — показываем фактического владельца
    if (i >= 0 && M.owner0[i] === hit && M.owner[i] >= 0) return M.owner[i];
    return hit;
  }
  if (i >= 0 && M.owner[i] >= 0) return M.owner[i];
  return -1;
}

// ---------- отрисовка статического слоя ----------
function renderLayer() {
  const c = M.layerCtx, dpr = M.dpr, z = M.z;
  if (M.overlayDirty) { M.ovCtx.putImageData(M.ovImg, 0, 0); M.occCtx.putImageData(M.occImg, 0, 0); M.overlayDirty = false; }
  if (M.frontsDirty && typeof G !== 'undefined') computeFronts();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  // море
  const sg = c.createLinearGradient(0, 0, 0, M.H);
  sg.addColorStop(0, '#16283a'); sg.addColorStop(0.5, '#1c3348'); sg.addColorStop(1, '#14243a');
  c.fillStyle = sg; c.fillRect(0, 0, M.W, M.H);
  // сетка координат
  c.strokeStyle = 'rgba(140,180,210,0.07)'; c.lineWidth = 1;
  c.beginPath();
  for (let lon = -180; lon <= 180; lon += 15) { const [x] = toScreen(lon, 0); c.moveTo(x, 0); c.lineTo(x, M.H); }
  for (let lat = -45; lat <= 75; lat += 15) { const [, y] = toScreen(0, lat); c.moveTo(0, y); c.lineTo(M.W, y); }
  c.stroke();

  // мировая трансформация
  const wt = () => c.setTransform(dpr * z, 0, 0, dpr * z * VS, dpr * (M.ox + 180 * 0), dpr * M.oy);
  // world x = lon+180 → screen = ox + x*z
  wt();
  // мелководье
  c.strokeStyle = 'rgba(110,160,190,0.18)'; c.lineWidth = 5 / z; c.lineJoin = 'round';
  c.stroke(M.landPath);
  c.strokeStyle = 'rgba(150,195,215,0.22)'; c.lineWidth = 2.2 / z;
  c.stroke(M.landPath);

  const vx0 = -M.ox / z, vx1 = (M.W - M.ox) / z, vy0 = -M.oy / (z * VS), vy1 = (M.H - M.oy) / (z * VS);
  const visible = e => !(e.bbox[2] < vx0 || e.bbox[0] > vx1 || e.bbox[3] < vy0 || e.bbox[1] > vy1);
  for (const e of M.entities) {
    if (!visible(e)) continue;
    let col = e.color;
    const ov = typeof G !== 'undefined' && G.ent[e.idx] ? G.ent[e.idx].overlord : null;
    if (ov != null && ov >= 0) col = mixHex(col, M.entities[ov].color, 0.55); // вассал — в цвет сюзерена
    if (e.idx === M.hoverEnt) col = shade(col, 0.18);
    c.fillStyle = col; c.fill(e.path);
  }
  // оккупация / аннексия
  c.save();
  c.clip(M.landPath);
  c.imageSmoothingEnabled = true;
  c.drawImage(M.overlay, 0, 0, 360, WORLD_H);
  // штриховка оккупации (маска клеток × узор полос в экранных координатах)
  {
    const t = M.tmpCtx, w = M.tmp.width, h = M.tmp.height;
    t.globalCompositeOperation = 'source-over';
    t.setTransform(1, 0, 0, 1, 0, 0); t.clearRect(0, 0, w, h);
    t.setTransform(dpr * z, 0, 0, dpr * z * VS, dpr * M.ox, dpr * M.oy);
    t.imageSmoothingEnabled = true;
    t.drawImage(M.occ, 0, 0, 360, WORLD_H);
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = M.stripePattern; t.fillRect(0, 0, w, h);
    t.globalCompositeOperation = 'source-over';
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(M.tmp, 0, 0);
  }
  // текстура бумаги
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.globalAlpha = 0.07; c.fillStyle = M.noisePattern; c.fillRect(0, 0, M.W, M.H);
  c.globalAlpha = 1;
  // лёгкое затемнение к полюсам
  c.restore();
  wt();
  // границы
  c.strokeStyle = 'rgba(18,16,12,0.8)'; c.lineWidth = Math.max(0.6, Math.min(1.4, z / 12)) / z;
  for (const e of M.entities) if (visible(e)) c.stroke(e.path);
  // граница игрока
  if (typeof G !== 'undefined' && G.me >= 0 && UI.state === 'game') {
    const pe = M.entities[G.me];
    c.strokeStyle = 'rgba(255,240,190,0.55)'; c.lineWidth = 1.6 / z; c.stroke(pe.path);
  }
  // выбранная страна
  if (M.selEnt >= 0) {
    const e = M.entities[M.selEnt];
    c.strokeStyle = 'rgba(255,215,90,0.35)'; c.lineWidth = 6 / z; c.stroke(e.path);
    c.strokeStyle = 'rgba(255,225,120,0.95)'; c.lineWidth = 1.8 / z; c.stroke(e.path);
  }
  // линии фронта
  if (M.fronts && M.fronts.length) {
    const s = M.fronts;
    c.lineCap = 'round';
    c.beginPath();
    for (let k = 0; k < s.length; k += 4) { c.moveTo(s[k], s[k + 1]); c.lineTo(s[k + 2], s[k + 3]); }
    c.strokeStyle = 'rgba(0,0,0,0.75)'; c.lineWidth = 4.5 / z; c.stroke();
    c.strokeStyle = 'rgba(230,70,45,0.95)'; c.lineWidth = 2 / z; c.stroke();
    c.lineCap = 'butt';
  }

  // экранное пространство: подписи стран и города
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabels(c);
  drawCities(c);
  M.layerDirty = false;
}

function drawLabels(c) {
  const z = M.z;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const ownedCount = (typeof G !== 'undefined' && G.ownedCount) ? G.ownedCount : null;
  for (const e of M.entities) {
    if (!e.label) continue;
    if (ownedCount && ownedCount[e.idx] === 0) continue;
    const name = e.name.toUpperCase();
    const avail = e.label.w * z * 0.78;
    let fs = avail / (name.length * 0.85);
    const hlim = e.label.h * z * VS * 0.5;
    fs = Math.min(fs, hlim, 46);
    if (fs < 8.5) continue;
    const [x, y] = toScreen(e.label.lon, e.label.lat);
    if (x < -200 || x > M.W + 200 || y < -50 || y > M.H + 50) continue;
    c.font = `700 ${fs.toFixed(1)}px "PT Serif", Georgia, serif`;
    c.letterSpacing = (fs * 0.18).toFixed(1) + 'px';
    c.lineWidth = Math.max(2, fs / 6); c.strokeStyle = 'rgba(10,8,5,0.45)';
    c.strokeText(name, x, y);
    c.fillStyle = 'rgba(250,244,225,0.82)';
    c.fillText(name, x, y);
  }
  c.letterSpacing = '0px';
}

function drawCities(c) {
  const z = M.z;
  if (z < 5) return;
  c.textAlign = 'left'; c.textBaseline = 'middle';
  for (const city of M.cities) {
    if (!city.capital && z < 9) continue;
    const [x, y] = toScreen(city.lon, city.lat);
    if (x < -20 || x > M.W + 20 || y < -20 || y > M.H + 20) continue;
    const ct = M.ctrl[city.cell];
    const inGame = typeof UI !== 'undefined' && UI.state === 'game';
    const hostile = inGame && atWar(G.me, ct);
    const mine = inGame && ct === G.me;
    if (city.capital) {
      c.fillStyle = '#f2d16b'; c.strokeStyle = '#1a140a'; c.lineWidth = 1.2;
      drawStar(c, x, y, 5.2, 2.3);
      c.fill(); c.stroke();
    } else {
      c.beginPath(); c.arc(x, y, 2.6, 0, Math.PI * 2);
      c.fillStyle = '#efe7d0'; c.fill(); c.strokeStyle = '#1a140a'; c.lineWidth = 1; c.stroke();
    }
    if (hostile || mine) {
      c.beginPath(); c.arc(x, y, 7, 0, Math.PI * 2);
      c.strokeStyle = hostile ? 'rgba(235,70,50,0.9)' : 'rgba(120,230,120,0.7)'; c.lineWidth = 1.4; c.stroke();
    }
    const showName = city.capital ? z >= 7 : z >= 14;
    if (showName) {
      c.font = `${city.capital ? 600 : 500} ${city.capital ? 12 : 11}px Oswald, sans-serif`;
      c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,0.7)';
      c.strokeText(city.name, x + 8, y);
      c.fillStyle = city.capital ? '#ffe9a8' : '#f2ecdc';
      c.fillText(city.name, x + 8, y);
    }
  }
}

function drawStar(c, x, y, R, r) {
  c.beginPath();
  for (let k = 0; k < 10; k++) {
    const rad = k % 2 ? r : R, a = -Math.PI / 2 + k * Math.PI / 5;
    k ? c.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad) : c.moveTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  c.closePath();
}

// ---------- инициализация ----------
async function initMap(onStatus) {
  M.canvas = document.getElementById('map');
  M.ctx = M.canvas.getContext('2d');
  M.layer = document.createElement('canvas');
  M.layerCtx = M.layer.getContext('2d');
  makeNoise();
  const topo = await loadWorldTopo(onStatus);
  onStatus && onStatus('Построение границ государств…');
  await new Promise(r => setTimeout(r, 20));
  buildEntities(topo);
  onStatus && onStatus('Разметка территорий и провинций…');
  await new Promise(r => setTimeout(r, 20));
  buildGrid();
  resizeCanvas();
  M.z = minZoom() * 1.6;
  centerOn(30, 35);
}
