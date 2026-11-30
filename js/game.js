// =====================================================================
//  FRONT WARRIOR — игровая логика (одиночная и сетевая игра)
//  Симуляцию считает только хост. Люди — G.humans[idx], локальный игрок — G.me.
//  Войны хранятся парами стран: "a:b" (a < b).
// =====================================================================
const BUILD = {
  factory:  { name: 'Завод', icon: '🏭', cost: 4, gold: 0, days: 30, desc: '+0,12 млрд $ в день. Ускоряет пополнение армий и стройку.' },
  fort:     { name: 'Оборонительный пункт', icon: '🛡️', cost: 2, gold: 0, days: 20, desc: '+60% к обороне армий в радиусе 1,5°. Враг здесь движется медленнее.' },
  aa:       { name: 'ПВО', icon: '📡', cost: 3, gold: 5, days: 25, desc: 'Перехватывает вражеские ракеты в радиусе 7° (60% на установку).' },
  launcher: { name: 'ПУ — пусковая установка', icon: '🚀', cost: 5, gold: 10, days: 30, desc: 'Ракетные удары по врагу в радиусе 22°. Перезарядка 8 дней.' },
  mine:     { name: 'Золотая шахта', icon: '⛏️', cost: 1.5, gold: 0, days: 20, desc: '+0,25 т золота в день. Золото нужно для ПВО, ПУ и армий.' },
};
const SPEED_MS = [0, 1100, 550, 260, 120, 45];
const SPEED_MS_MP = [0, 1100, 650, 380, 240, 150]; // в сети скорость ограничена
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const AI_MULT = [0.8, 1, 1.25];
const AI_AGGR = [0.2, 0.4, 0.65];
const ENGAGE = 0.9, CAPTURE_R = 0.6, SPD = 0.7, MISSILE_RANGE = 22;
const SAVE_KEY = 'frontwarrior_save_v2';

function rnd(a, b) { return a + Math.random() * (b - a); }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function fmtPeople(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(2).replace('.', ',') + ' млн';
  if (n >= 1e3) return Math.round(n / 1e3) + ' тыс.';
  return Math.round(n) + '';
}
function fmtB(n) { return (Math.abs(n) < 10 ? n.toFixed(2) : n.toFixed(1)).replace('.', ','); }
function pointInPoly(x, y, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

const G = {
  me: -1, humans: {}, day: 0, paused: true, speed: 2, acc: 0, over: false,
  wars: new Set(), foes: [], warStart: {}, armies: [], nextId: 1, buildings: [], training: [], plans: [],
  missiles: [], fx: [], battles: [], difficulty: 1,
  opts: { alliances: true, conflicts: true }, selected: new Set(),
  ownedCount: null, ownCtrl: null, ctrlCount: null, landTotal: 1, conq: null,
  ent: [], worldWars: [], built: {}, peaceOffers: new Set(), lastAIMissile: -99,

  dateStr() {
    const d = new Date(2026, 0, 1 + this.day);
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  },
  isHostile(a, b) { return atWar(a, b); },
  hasAccess(a, k) {
    if (k < 0 || a === k) return true;
    const ea = G.ent[a], ek = G.ent[k];
    if (!ea || !ek) return false;
    if (ea.overlord === k || ek.overlord === a || (ea.overlord != null && ea.overlord === ek.overlord)) return true;
    const fa = ea.faction, fk = ek.faction;
    if (fa && fa === fk) return true;
    const fo = G.foes[a]; if (!fo) return false;
    for (const e of fo) if (G.foes[k] && G.foes[k].has(e)) return true; // союзники по войне
    return false;
  },
};

// ---------- люди и войны ----------
function isHuman(k) { const h = G.humans[k]; return !!h && !h.left; }
function humanList() { return Object.keys(G.humans).map(Number).filter(isHuman); }
function me() { return G.ent[G.me]; }
function wkey(a, b) { return a < b ? a + ':' + b : b + ':' + a; }
function atWar(a, b) { return a >= 0 && b >= 0 && a !== b && !!G.foes[a] && G.foes[a].has(b); }
function rebuildFoes() {
  G.foes = M.entities.map(() => new Set());
  for (const k of G.wars) { const [a, b] = k.split(':').map(Number); G.foes[a].add(b); G.foes[b].add(a); }
  M.frontsDirty = true; M.layerDirty = true;
  if (typeof NET !== 'undefined') NET.warsDirty = true;
}
function addWar(a, b) { G.wars.add(wkey(a, b)); G.warStart[wkey(a, b)] = G.day; rebuildFoes(); }
function removeWar(a, b) { G.wars.delete(wkey(a, b)); rebuildFoes(); }
function enemiesOfMe() { return G.me >= 0 && G.foes[G.me] ? [...G.foes[G.me]] : []; }

// ---------- уведомления (адресные) ----------
function note(who, msg, kind = '') {
  if (who === 'all') { for (const k of humanList()) note(k, msg, kind); return; }
  if (!isHuman(who)) return;
  if (who === G.me) UI.log(msg, kind); else NET.outMsg(who, 'log', msg, kind);
}
function toastTo(who, msg, kind = '') {
  if (!isHuman(who)) return;
  if (who === G.me) UI.toast(msg, kind); else NET.outMsg(who, 'toast', msg, kind);
}
function eventTo(who, ev) {
  if (!isHuman(who)) return;
  if (who === G.me) UI.event(ev); else NET.outMsg(who, 'event', ev);
}

// Газета в стиле HOI4: рассылается всем игрокам. popup: 'all' | [idx] — кому показать разворот
function news(n, o = {}) {
  n.d = G.dateStr();
  for (const h of humanList()) {
    const pop = o.popup === 'all' || (Array.isArray(o.popup) && o.popup.includes(h));
    const log = o.log !== false || pop;
    if (h === G.me) UI.news(n, pop, log);
    else NET.outMsg(h, 'news', n, [pop ? 1 : 0, log ? 1 : 0]);
  }
}

function armyById(id) { for (const a of G.armies) if (a.id === id) return a; return null; }
function personnelOf(k) { let s = 0; for (const a of G.armies) if (a.owner === k) s += a.str; return s; }
function builtCount(k, t) { return (G.built[k] && G.built[k][t]) || 0; }
function cellValueOf(k) { return G.cellValue ? G.cellValue[k] : 0; }

function initEntState() {
  G.ent = M.entities.map(e => {
    const gdppc = e.gdp / Math.max(0.001, e.pop) * 1000;
    const cap = M.cities.find(c => c.capital && c.ent === e.idx);
    let capCell = cap ? cap.cell : cellOf(e.capLon, e.capLat);
    if (capCell < 0 || M.owner0[capCell] !== e.idx) {
      capCell = -1;
      for (let i = 0; i < GW * GH; i++) if (M.owner0[i] === e.idx) { capCell = i; break; }
    }
    return {
      manpower: e.pop * 1e6 * 0.012,
      factories: Math.max(1, Math.round(Math.sqrt(e.gdp) / 3)),
      q: clamp(0.6 + 0.35 * Math.log10(Math.max(100, gdppc) / 1000), 0.5, 1.4),
      aa: clamp(0.08 + 0.1 * Math.log10(Math.max(1, e.gdp)), 0.08, 0.55),
      capitulated: false, armyCounter: 0, capCell, initialStr: 0, faction: e.faction || null,
      recruitT: 30 + Math.floor(Math.random() * 20), missileT: 4 + Math.floor(Math.random() * 8),
      money: 0, gold: 0, income: 0, upkeep: 0, tension: 5, mobilized: false, victoryShown: false,
      mod: { attack: 0, defense: 0, income: 0, build: 0, org: 0 }, focus: null, done: [],
      overlord: null, conference: null, extraArmy: 0, warBonus: {},
      aiFocus: e.armyK >= 60 || e.gdp >= 400,
    };
  });
  G.cellValue = M.entities.map(e => Math.max(1, Math.sqrt(e.gdp) / 3) * 0.1 * 0.5 / Math.max(1, e.cells0));
  rebuildFoes();
}

function armyStrengths(personnel) {
  if (personnel < 500) return [];
  const n = Math.max(1, Math.min(16, Math.ceil(personnel / 120000)));
  return Array(n).fill(personnel / n);
}

function makeArmy(owner, lon, lat, str) {
  const e = G.ent[owner];
  e.armyCounter++;
  const a = {
    id: G.nextId++, owner, name: `${e.armyCounter}-я армия`,
    lon: wrapLon(lon), lat, plon: wrapLon(lon), plat: lat, str, maxStr: str, org: 1,
    path: [], retreating: false, target: null, planId: null, home: [wrapLon(lon), lat], still: 0,
  };
  G.armies.push(a);
  return a;
}

function recount() {
  const n = M.entities.length;
  const owned = new Int32Array(n), ownCtrl = new Int32Array(n), ctrlC = new Int32Array(n), conq = new Float64Array(n);
  let land = 0;
  const O = M.owner, C = M.ctrl, O0 = M.owner0;
  for (let i = 0; i < GW * GH; i++) {
    const o = O[i]; if (o < 0) continue;
    land++; owned[o]++;
    const c = C[i]; ctrlC[c]++;
    if (c === o) { ownCtrl[o]++; if (O0[i] !== o) conq[o] += G.cellValue[O0[i]]; }
  }
  G.ownedCount = owned; G.ownCtrl = ownCtrl; G.ctrlCount = ctrlC; G.landTotal = land; G.conq = conq;
  G.built = {};
  for (const b of G.buildings) if (b.done) { const o = G.built[b.owner] || (G.built[b.owner] = {}); o[b.type] = (o[b.type] || 0) + 1; }
}

function citiesCtrlBy(k) {
  const cap = G.ent[k] ? G.ent[k].capCell : -1;
  return M.cities.filter(c => M.ctrl[c.cell] === k).sort((a, b) => (b.cell === cap) - (a.cell === cap) || (b.capital - a.capital));
}

// BFS: расстояние (в клетках) от клеток otherSet до клеток sideSet
function frontier(sideSet, otherSet, maxD = 400) {
  const N = GW * GH, dist = new Int16Array(N).fill(-1), q = new Int32Array(N);
  let h = 0, t = 0;
  for (let i = 0; i < N; i++) if (M.ctrl[i] >= 0 && otherSet.has(M.ctrl[i])) { dist[i] = 0; q[t++] = i; }
  while (h < t) {
    const i = q[h++], d = dist[i];
    if (d >= maxD) continue;
    const r = (i / GW) | 0, c = i % GW;
    const nb = [r > 0 ? i - GW : -1, r < GH - 1 ? i + GW : -1, r * GW + (c + 1) % GW, r * GW + (c - 1 + GW) % GW];
    for (const j of nb) if (j >= 0 && dist[j] < 0) { dist[j] = d + 1; q[t++] = j; }
  }
  let dmin = 1e9;
  const side = [];
  for (let i = 0; i < N; i++) if (M.ctrl[i] >= 0 && sideSet.has(M.ctrl[i]) && dist[i] > 0) { side.push(i); if (dist[i] < dmin) dmin = dist[i]; }
  return { cells: side.filter(i => dist[i] <= dmin + 1), dmin };
}

function spread(cells, n) {
  if (!cells.length || n <= 0) return [];
  const pts = cells.map(i => [cellLon(i), cellLat(i)]);
  let mx = 0, my = 0;
  for (const p of pts) { mx += p[0]; my += p[1]; }
  mx /= pts.length; my /= pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
  pts.sort((a, b) => (a[0] * ux + a[1] * uy) - (b[0] * ux + b[1] * uy));
  const out = [];
  for (let k = 0; k < n; k++) out.push(pts[Math.min(pts.length - 1, Math.floor((k + 0.5) * pts.length / n))]);
  return out;
}

function nearHostileCells(a, R) {
  const fo = G.foes[a.owner]; if (!fo || !fo.size) return false;
  const r0 = Math.floor((LAT_TOP - a.lat) / RES), c0 = Math.floor((wrapLon(a.lon) + 180) / RES);
  const rr = Math.ceil(R / RES);
  for (let dr = -rr; dr <= rr; dr++) {
    const r = r0 + dr; if (r < 0 || r >= GH) continue;
    for (let dc = -rr * 2; dc <= rr * 2; dc++) {
      if (fo.has(M.ctrl[r * GW + ((c0 + dc) % GW + GW) % GW])) return true;
    }
  }
  return false;
}

function freeArmies(k) {
  return G.armies.filter(a => a.owner === k && !a.target && !a.retreating && !nearHostileCells(a, 3));
}

function spawnAIArmies(x, vsSet) {
  if (!G.ownedCount || G.ownCtrl[x] === 0) return;
  const strs = armyStrengths(M.entities[x].armyK * 1000 + (G.ent[x].extraArmy || 0));
  if (!strs.length) return;
  const fr = frontier(new Set([x]), vsSet instanceof Set ? vsSet : new Set([vsSet]));
  const land = fr.dmin <= 2;
  const nB = Math.min(strs.length, Math.ceil(strs.length * (land ? 0.7 : 0.4)));
  const pos = spread(fr.cells, nB);
  const cities = citiesCtrlBy(x);
  let ci = 0, sum = 0;
  strs.forEach((s, k) => {
    let p;
    if (k < pos.length) p = [pos[k][0] + rnd(-0.1, 0.1), pos[k][1] + rnd(-0.1, 0.1)];
    else if (cities.length) { const c = cities[ci++ % cities.length]; p = [c.lon + rnd(-0.25, 0.25), c.lat + rnd(-0.25, 0.25)]; }
    else { const cc = G.ent[x].capCell; if (cc < 0) return; p = [cellLon(cc), cellLat(cc)]; }
    makeArmy(x, p[0], p[1], s); sum += s;
  });
  G.ent[x].initialStr = sum;
}

function deployArmies(k, free, enemySet, share) {
  if (!free.length) { note(k, 'Нет свободных армий для развёртывания — перебросьте войска вручную', 'warn'); return; }
  const n = Math.max(1, Math.ceil(free.length * share));
  const pos = spread(frontier(new Set([k]), enemySet).cells, n);
  free.slice(0, pos.length).forEach((a, i) => {
    const p = pos[i];
    a.lon = a.plon = wrapLon(p[0] + rnd(-0.08, 0.08)); a.lat = a.plat = p[1] + rnd(-0.08, 0.08);
    a.path = []; a.planId = null; a.home = [a.lon, a.lat];
  });
}

// ---------- новая игра ----------
// players: [{ idx, name, cid }]
function newGame(players, opts) {
  Object.assign(G, {
    day: 0, paused: true, speed: 2, acc: 0, over: false, humans: {},
    wars: new Set(), warStart: {}, armies: [], nextId: 1, buildings: [], training: [], plans: [], missiles: [], fx: [], battles: [],
    selected: new Set(), worldWars: [], built: {}, peaceOffers: new Set(), lastAIMissile: -99,
  });
  for (const p of players) G.humans[p.idx] = { name: p.name || 'Игрок', cid: p.cid || null };
  G.difficulty = opts.difficulty;
  G.opts = { alliances: opts.alliances, conflicts: opts.conflicts, living: opts.living !== false };
  M.owner.set(M.owner0); M.ctrl.set(M.owner0);
  initEntState();
  const ru = M.byKey['643'], ua = M.byKey['804'];
  if (opts.conflicts && ru && ua) {
    for (let i = 0; i < GW * GH; i++) {
      if (M.owner0[i] === ua.idx && pointInPoly(cellLon(i), cellLat(i), OCCUPATION_UA)) M.ctrl[i] = ru.idx;
    }
  }
  rebuildOverlay(); recount();
  for (const p of players) {
    const k = p.idx, e = M.entities[k], s = G.ent[k];
    s.money = 5 + e.gdp * 0.004; s.gold = 25; s.mobilized = true;
    const strs = armyStrengths(e.armyK * 1000);
    const cities = citiesCtrlBy(k);
    const m = Math.min(cities.length, Math.max(3, Math.ceil(strs.length / 2)));
    strs.forEach((st, j) => {
      let lon, lat;
      if (cities.length) { const c = cities[j % m]; lon = c.lon + rnd(-0.35, 0.35); lat = c.lat + rnd(-0.3, 0.3); }
      else { lon = cellLon(s.capCell); lat = cellLat(s.capCell); }
      makeArmy(k, lon, lat, st);
    });
  }
  if (opts.conflicts && ru && ua) {
    if (isHuman(ru.idx)) startWar(ru.idx, ua.idx, { initial: true });
    else if (isHuman(ua.idx)) startWar(ua.idx, ru.idx, { initial: true });
    else if (G.opts.living) startWar(ru.idx, ua.idx, { initial: true }); // живой мир: война идёт по-настоящему
    else G.worldWars.push([ru.idx, ua.idx]);
  }
  recount();
  M.selEnt = -1; M.frontsDirty = true; M.layerDirty = true;
}

// ---------- войны ----------
function alive(x) { return x >= 0 && !G.ent[x].capitulated && G.ownedCount[x] > 0; }
function puppetsOf(x) { const r = []; G.ent.forEach((s, k) => { if (s.overlord === x && alive(k)) r.push(k); }); return r; }
function isMajor(k) { const e = M.entities[k]; return TOP_POWERS.includes(e.key) || e.armyK >= 300 || e.gdp >= 1500; }

// Универсальное объявление войны: att и его вассалы против tgt, его вассалов и союзников по альянсу (ИИ)
function startWar(att, tgt, opts = {}) {
  if (att === tgt || att < 0 || tgt < 0 || atWar(att, tgt) || G.ent[tgt].capitulated || G.ent[att].capitulated) return false;
  const A = [att], B = [tgt];
  const tf = G.ent[tgt].faction;
  let independence = false;
  if (G.ent[att].overlord === tgt) { G.ent[att].overlord = null; independence = true; M.layerDirty = true; }
  if (!opts.initial) {
    if (G.opts.alliances && tf) {
      if (G.ent[att].faction === tf) { G.ent[att].faction = null; note(att, `Вы вышли из альянса ${FACTIONS[tf].name}`, 'warn'); }
      for (const e of M.entities) {
        const x = e.idx;
        if (x !== tgt && x !== att && G.ent[x].faction === tf && !isHuman(x) && alive(x) && !atWar(att, x)) B.push(x);
      }
    }
    for (const side of [A, B]) for (const x of [...side]) for (const p of puppetsOf(x)) if (!A.includes(p) && !B.includes(p)) side.push(p);
  }
  const free = new Map();
  for (const x of A.concat(B)) if (isHuman(x)) free.set(x, freeArmies(x));
  for (const a of A) for (const b of B) if (a !== b && !atWar(a, b)) addWar(a, b);
  for (const x of A.concat(B)) if (!isHuman(x) && !G.ent[x].mobilized) { spawnAIArmies(x, G.foes[x]); G.ent[x].mobilized = true; }
  for (const [x, fr] of free) deployArmies(x, fr, new Set(A.includes(x) ? B : A), opts.initial ? 0.85 : 1);
  const AN = M.entities[att].name, TN = M.entities[tgt].name;
  if (opts.initial) {
    for (const a of G.armies) a.still = 15;
    note(att, `Продолжается война: ${AN} — ${TN}`, 'war');
    note(tgt, `Продолжается война: ${TN} — ${AN}`, 'war');
    return true;
  }
  if (isHuman(att)) G.ent[att].tension = Math.min(100, G.ent[att].tension + 6 + B.length * 0.4);
  const allies = B.slice(1).map(x => M.entities[x].name);
  const alliesTxt = allies.length ? `${allies.slice(0, 14).join(', ')}${allies.length > 14 ? ` и ещё ${allies.length - 14}` : ''}` : '';
  if (isHuman(att)) {
    eventTo(att, {
      icon: '⚔️', title: independence ? 'ВОЙНА ЗА НЕЗАВИСИМОСТЬ!' : 'ВОЙНА!',
      text: `<b>${AN}</b> объявляет войну государству <b>${TN}</b>.` +
        (allies.length ? `<br><br>На стороне противника вступают в войну: ${alliesTxt}.` : '') +
        '<br><br>Наши армии выдвинуты на линию государственной границы. Перетаскивайте армии на города или рисуйте стрелки наступления.',
    });
  }
  for (const x of B) if (isHuman(x)) {
    eventTo(x, {
      icon: '⚔️', title: 'НАМ ОБЪЯВЛЕНА ВОЙНА!',
      text: `<b>${AN}</b> объявляет войну государству <b>${TN}</b>!` + (allies.length ? `<br><br>На нашей стороне: ${alliesTxt}.` : '') +
        '<br><br>Наши армии выдвинуты на границу. К оружию!',
    });
  }
  // союзники-люди по альянсу получают призыв к оружию
  if (G.opts.alliances && tf) for (const h of humanList()) {
    if (h !== att && h !== tgt && G.ent[h].faction === tf && !atWar(h, att) && !G.humans[h].defeated) {
      eventTo(h, { icon: '📯', title: 'ПРИЗЫВ К ОРУЖИЮ', text: `<b>${AN}</b> напал на нашего союзника по ${FACTIONS[tf].name} — <b>${TN}</b>.<br><br>Вступим ли мы в войну?`, callToArms: att });
    }
  }
  const involved = A.concat(B).filter(isHuman);
  const big = TOP_POWERS.includes(M.entities[att].key) || TOP_POWERS.includes(M.entities[tgt].key) || involved.length > 0;
  news({
    i: independence ? '🗽' : '⚔️', h: independence ? 'ВОССТАНИЕ ВАССАЛА' : pick(['ВОЙНА!', 'ГРОМ ОРУДИЙ', 'МИР НА ГРАНИ', isEurope(tgt) ? 'ЕВРОПА В ОГНЕ' : 'НАЧАЛО ВОЙНЫ']),
    s: `${AN} объявляет войну государству ${TN}`,
    t: `Сегодня утром войска государства <b>${AN}</b> пересекли границу. ` +
      (allies.length ? `На защиту государства ${TN} встают союзники: ${alliesTxt}. ` : '') +
      pick(['Дипломаты признают: эта война может перекроить карту мира.', 'Биржи обвалились, а посольства спешно эвакуируют персонал.', 'Мировые лидеры призывают стороны к сдержанности — но пушки уже говорят.']),
  }, { popup: big ? 'all' : involved, log: true });
  return true;
}
function isEurope(k) { const e = M.entities[k]; return e.capLon > -25 && e.capLon < 45 && e.capLat > 35 && e.capLat < 72; }

function joinWar(h, enemy) {
  if (!alive(enemy) || atWar(h, enemy)) return;
  startWar(h, enemy, {});
}

function demobilizeIfIdle(x) {
  if (isHuman(x) || (G.foes[x] && G.foes[x].size)) return;
  G.armies = G.armies.filter(a => a.owner !== x);
  G.ent[x].mobilized = false;
}

function relocateStuck(k) {
  for (const a of G.armies) {
    if (a.owner !== k) continue;
    const i = cellOf(a.lon, a.lat);
    if (i < 0 || M.ctrl[i] < 0 || M.ctrl[i] === k || G.hasAccess(k, M.ctrl[i]) || atWar(k, M.ctrl[i])) continue;
    const j = nearestCell(a, 25, c => M.ctrl[c] === k);
    if (j >= 0) { a.lon = a.plon = cellLon(j); a.lat = a.plat = cellLat(j); a.path = []; }
  }
}

// Капитуляция: страна складывает оружие. Земли пока остаются как есть —
// победитель-человек решает на мирной конференции (аннексия / вассал / только занятое), ИИ аннексирует сам.
function capitulate(x) {
  const e = M.entities[x];
  const enemies = [...(G.foes[x] || [])];
  const occ = new Map();
  for (let i = 0; i < GW * GH; i++) if (M.owner[i] === x && M.ctrl[i] !== x && G.foes[x].has(M.ctrl[i])) occ.set(M.ctrl[i], (occ.get(M.ctrl[i]) || 0) + 1);
  let winner = enemies.find(isHuman) ?? enemies[0];
  let best = -1;
  for (const [k, n] of occ) if (n > best || (n === best && isHuman(k))) { best = n; winner = k; }
  G.armies = G.armies.filter(a => a.owner !== x);
  G.buildings = G.buildings.filter(b => b.owner !== x);
  G.training = G.training.filter(t => t.owner !== x);
  G.plans = G.plans.filter(p => p.owner !== x);
  for (const en of enemies) removeWar(x, en);
  G.ent[x].capitulated = true; G.ent[x].mobilized = false; G.ent[x].focus = null;
  for (const en of enemies) demobilizeIfIdle(en);
  for (const en of enemies) if (isHuman(en)) G.ent[en].tension = Math.min(100, G.ent[en].tension + 5);
  // вассалы капитулировавшего становятся свободными
  for (const p of puppetsOf(x)) { G.ent[p].overlord = null; M.layerDirty = true; }
  if (isHuman(x)) {
    G.humans[x].defeated = true;
    eventTo(x, { icon: '💀', title: 'ПОРАЖЕНИЕ', text: `Государство <b>${e.name}</b> капитулировало ${G.dateStr()}.<br><br>Судьбу страны решит победитель: <b>${winner != null ? M.entities[winner].name : '—'}</b>.`, gameOver: true });
    if (NET.mode === 'single') { G.over = true; G.paused = true; }
  }
  news({
    i: '🏳️', h: 'КАПИТУЛЯЦИЯ', s: `${e.name} складывает оружие`,
    t: `Правительство страны <b>${e.name}</b> подписало акт о безоговорочной капитуляции. Армия распущена, войска сдаются в плен.` +
      (winner != null ? ` Судьба страны теперь в руках государства <b>${M.entities[winner].name}</b>.` : ''),
  }, { popup: isMajor(x) ? 'all' : enemies.concat([x]).filter(isHuman), log: true });
  if (winner != null && isHuman(winner)) {
    G.ent[x].conference = winner;
    eventTo(winner, {
      icon: '🖋️', title: 'МИРНАЯ КОНФЕРЕНЦИЯ',
      text: `<b>${e.name}</b> капитулировала. Как поступить с побеждённой страной?<ul>
        <li><b>Аннексировать</b> — вся её территория становится нашей.</li>
        <li><b>Сделать вассалом</b> — страна сохраняет земли, но подчиняется нам: даёт доход и воюет на нашей стороне.</li>
        <li><b>Только занятые земли</b> — забираем то, что заняли войска, остальное остаётся независимым.</li></ul>
        Решить можно и позже — в карточке страны.`,
      conference: x,
    });
  } else resolveConference(winner ?? x, x, 'annex', true);
  recount();
  M.layerDirty = true;
}

function resolveConference(w, x, choice, auto) {
  if (!auto && G.ent[x].conference !== w) return;
  G.ent[x].conference = null;
  const ex = M.entities[x], wn = M.entities[w].name;
  for (let i = 0; i < GW * GH; i++) {
    const o = M.owner[i], c = M.ctrl[i];
    if (o !== x && c !== x) continue;
    if (choice === 'annex') {
      if (c === x || c === w) setOwner(i, w); else setOwner(i, c);
    } else if (choice === 'puppet') {
      if (o === x) { if (c === x || c === w) setOwner(i, x); else setOwner(i, c); }
      else setOwner(i, o); // земли, которые занимала побеждённая страна, возвращаются владельцам
    } else { // occupied
      if (o === x) { if (c !== x) setOwner(i, c); }
      else setOwner(i, o);
    }
  }
  if (choice === 'annex') {
    G.ent[x].capitulated = true;
    if (isHuman(w)) G.ent[w].tension = Math.min(100, G.ent[w].tension + 6);
    news({ i: '🗺️', h: 'АННЕКСИЯ', s: `${ex.name} становится частью государства ${wn}`,
      t: `Над правительственными зданиями страны <b>${ex.name}</b> подняты флаги государства <b>${wn}</b>. ${pick(['Карты мира придётся перепечатать.', 'Мировое сообщество выражает глубокую обеспокоенность.', 'Эпоха независимости этой страны подошла к концу.'])}` },
    { popup: (isHuman(w) || isMajor(x)) ? 'all' : [], log: true });
  } else {
    G.ent[x].capitulated = false;
    if (isHuman(x)) G.humans[x].defeated = false;
    if (choice === 'puppet') {
      G.ent[x].overlord = w;
      G.ent[x].faction = G.ent[w].faction;
      news({ i: '⛓️', h: 'НОВЫЙ ВАССАЛ', s: `${ex.name} переходит под протекторат государства ${wn}`,
        t: `По условиям мирного договора <b>${ex.name}</b> сохраняет свои границы, но внешняя политика и армия отныне подчиняются государству <b>${wn}</b>.` },
      { popup: isHuman(w) || isHuman(x) ? 'all' : [], log: true });
      eventTo(x, { icon: '⛓️', title: 'МЫ — ВАССАЛ', text: `По условиям мира <b>${ex.name}</b> становится вассалом государства <b>${wn}</b>. Мы снова управляем страной, но воюем на стороне сюзерена.<br><br>Объявив войну сюзерену, можно начать войну за независимость.` });
    } else {
      news({ i: '🕊️', h: 'МИРНЫЙ ДОГОВОР', s: `${ex.name} теряет часть территорий`,
        t: `<b>${wn}</b> забирает занятые земли. Остальная часть страны <b>${ex.name}</b> сохраняет независимость.` },
      { popup: isHuman(w) || isHuman(x) ? [w, x].filter(isHuman) : [], log: true });
    }
  }
  recount(); relocateStuck(w);
  M.layerDirty = true;
  if (typeof NET !== 'undefined') NET.dirty = true;
}

function warTallies(h) {
  const n = M.entities.length, took = new Int32Array(n), lost = new Int32Array(n);
  for (let i = 0; i < GW * GH; i++) {
    const o = M.owner[i]; if (o < 0) continue;
    const c = M.ctrl[i];
    if (c === h && o !== h) took[o]++; else if (o === h && c !== h) lost[c]++;
  }
  return { took, lost };
}
function warScore(h, x, tallies) {
  const t = tallies || warTallies(h);
  const a = t.took[x] / Math.max(1, G.ownedCount[x]) * 100;
  const b = t.lost[x] / Math.max(1, G.ownedCount[h]) * 100;
  const s0 = G.ent[x].initialStr || 1;
  const armyF = s0 > 1 ? (1 - Math.min(1, personnelOf(x) / s0)) * 30 : 10;
  return Math.round(a - b * 1.5 + armyF);
}

function makePeace(a, b) {
  for (let i = 0; i < GW * GH; i++) {
    const o = M.owner[i], c = M.ctrl[i];
    if (o === b && c === a) setOwner(i, a);
    else if (o === a && c === b) setOwner(i, b);
  }
  removeWar(a, b);
  demobilizeIfIdle(a); demobilizeIfIdle(b);
  recount(); relocateStuck(a); relocateStuck(b);
  news({ i: '🕊️', h: 'МИР ПОДПИСАН', s: `${M.entities[a].name} и ${M.entities[b].name} прекращают войну`,
    t: `Стороны подписали мирный договор. Каждая сохраняет земли, которые контролирует. ${pick(['Беженцы начинают возвращаться домой.', 'Надолго ли этот мир — покажет время.', 'Солдаты возвращаются по домам.'])}` },
  { popup: [a, b].filter(isHuman), log: isHuman(a) || isHuman(b) || isMajor(a) || isMajor(b) });
}

function offerPeace(h, x) {
  if (!atWar(h, x)) return false;
  const nx = M.entities[x].name, nh = M.entities[h].name;
  if (isHuman(x)) {
    G.peaceOffers.add(h + '>' + x);
    toastTo(h, `Предложение мира отправлено: ${nx}`, 'good');
    eventTo(x, { icon: '🕊️', title: 'ПРЕДЛОЖЕНИЕ МИРА', text: `<b>${nh}</b> предлагает заключить мир.<br><br>Каждая сторона сохранит территории, которые сейчас контролирует.`, peaceFrom: h });
    return false;
  }
  const s = warScore(h, x), dur = G.day - (G.warStart[wkey(h, x)] || 0);
  const accept = s >= 12 || (s >= -3 && dur > 90 && Math.random() < 0.6) || G.ownCtrl[x] === 0;
  if (accept) {
    makePeace(h, x);
    note(h, `Подписан мир с: ${nx}`, 'good');
    return true;
  }
  toastTo(h, `${nx} отвергает мир (счёт войны: ${s}). Нужно больше побед!`, 'bad');
  return false;
}

function peaceReply(x, from, accept) {
  const key = from + '>' + x;
  if (!G.peaceOffers.has(key)) return;
  G.peaceOffers.delete(key);
  if (accept && atWar(x, from)) {
    makePeace(from, x);
    for (const k of [x, from]) eventTo(k, { icon: '🕊️', title: 'МИРНЫЙ ДОГОВОР', text: `Мир между <b>${M.entities[from].name}</b> и <b>${M.entities[x].name}</b> подписан. Каждая сторона сохраняет контролируемые территории.` });
  } else toastTo(from, `${M.entities[x].name} отклоняет мир`, 'bad');
}

function checkWars() {
  for (let x = 0; x < M.entities.length; x++) {
    if (!G.foes[x] || !G.foes[x].size || G.ent[x].capitulated) continue;
    const owned = G.ownedCount[x], oc = G.ownCtrl[x];
    if (owned === 0 || oc === 0 || G.ctrlCount[x] === 0) { capitulate(x); continue; }
    const ratio = oc / owned;
    if (isHuman(x)) { if (ratio < 0.2) capitulate(x); continue; }
    const capLost = G.ent[x].capCell >= 0 && M.ctrl[G.ent[x].capCell] !== x;
    let cTot = 0, cHeld = 0;
    for (const c of M.cities) if (c.ent0 === x) { cTot++; if (M.ctrl[c.cell] === x) cHeld++; }
    const cityRatio = cTot ? cHeld / cTot : 1;
    const vsHuman = [...G.foes[x]].some(isHuman);
    if (vsHuman ? (ratio < 0.25 || (capLost && (ratio < 0.6 || cityRatio < 0.45))) : (ratio < 0.3 || (capLost && ratio < 0.45))) capitulate(x);
  }
  for (const h of humanList()) {
    const s = G.ent[h];
    if (s.capitulated) continue;
    if (s.capCell < 0 || M.ctrl[s.capCell] !== h) {
      const cs = citiesCtrlBy(h);
      if (cs.length) {
        const old = s.capCell;
        s.capCell = cs.sort((a, b) => b.capital - a.capital)[0].cell;
        if (old !== s.capCell) note(h, `Столица перенесена в город ${cs[0].name}`, 'warn');
      } else {
        for (let i = 0; i < GW * GH; i++) if (M.ctrl[i] === h) { s.capCell = i; break; }
      }
    }
    if (!s.victoryShown && G.ctrlCount[h] / G.landTotal >= 0.45) {
      s.victoryShown = true;
      eventTo(h, { icon: '🏆', title: 'МИРОВОЕ ГОСПОДСТВО', text: `<b>${M.entities[h].name}</b> контролирует почти половину суши планеты.<br><br>Вы победили! Можно продолжать игру.`, pause: true });
      for (const o of humanList()) if (o !== h) note(o, `${M.entities[h].name} достигла мирового господства!`, 'war');
    }
  }
}

// ---------- клетки и захват ----------
function nearestCell(a, R, pred) {
  const r0 = Math.floor((LAT_TOP - a.lat) / RES), c0 = Math.floor((wrapLon(a.lon) + 180) / RES);
  const rr = Math.ceil(R / RES);
  const k = Math.max(0.15, Math.cos(a.lat * Math.PI / 180));
  const cr = Math.min(GW / 2, Math.ceil(R / RES / k));
  let best = -1, bd = 1e9;
  for (let dr = -rr; dr <= rr; dr++) {
    const r = r0 + dr; if (r < 0 || r >= GH) continue;
    for (let dc = -cr; dc <= cr; dc++) {
      const i = r * GW + ((c0 + dc) % GW + GW) % GW;
      if (M.ctrl[i] < 0 || !pred(i)) continue;
      const d = geoDist(a.lon, a.lat, cellLon(i), cellLat(i));
      if (d < bd && d <= R) { bd = d; best = i; }
    }
  }
  return best;
}

function captureCell(i, k) {
  const prev = M.ctrl[i];
  setCtrl(i, k);
  for (let b = G.buildings.length - 1; b >= 0; b--) {
    const bd = G.buildings[b];
    if (bd.cell === i && bd.owner !== k) { note(bd.owner, `Потеряно: ${BUILD[bd.type].name}`, 'bad'); G.buildings.splice(b, 1); }
  }
  const cs = M.cityByCell.get(i);
  if (cs) for (const c of cs) {
    note(k, `Взят город ${c.name}`, 'good');
    if (c.capital && c.ent !== k) toastTo(k, `Пала столица: ${c.name}!`, 'good');
    note(prev, `Потерян город ${c.name}`, 'bad');
    if (isHuman(prev) && c.cell === G.ent[prev].capCell) toastTo(prev, `Враг взял нашу столицу — ${c.name}!`, 'bad');
    if (c.capital && c.ent === prev && prev >= 0 && G.day - (c.newsDay ?? -99) > 30) {
      c.newsDay = G.day;
      news({ i: '🏛️', h: 'ПАЛА СТОЛИЦА', s: `Войска государства ${M.entities[k].name} вошли в город ${c.name}`,
        t: `После ожесточённых боёв столица страны <b>${M.entities[prev].name}</b> — <b>${c.name}</b> — перешла под контроль государства <b>${M.entities[k].name}</b>. ${pick(['Правительство эвакуировано.', 'Над городом поднимается дым.', 'Это может решить исход войны.'])}` },
      { popup: (isHuman(k) || isHuman(prev)) ? [k, prev].filter(isHuman) : (isMajor(prev) ? 'all' : []), log: isHuman(k) || isHuman(prev) || isMajor(prev) });
    }
  }
}

function captureAround(a) {
  const fo = G.foes[a.owner]; if (!fo || !fo.size) return;
  const R = CAPTURE_R;
  const k = Math.max(0.15, Math.cos(a.lat * Math.PI / 180));
  const rr = Math.ceil(R / RES) + 1, cr = Math.ceil(R / RES / k) + 1;
  const r0 = Math.floor((LAT_TOP - a.lat) / RES), c0 = Math.floor((wrapLon(a.lon) + 180) / RES);
  for (let dr = -rr; dr <= rr; dr++) {
    const r = r0 + dr; if (r < 0 || r >= GH) continue;
    for (let dc = -cr; dc <= cr; dc++) {
      const i = r * GW + ((c0 + dc) % GW + GW) % GW;
      const ct = M.ctrl[i];
      if (ct < 0 || !fo.has(ct)) continue;
      if (geoDist(a.lon, a.lat, cellLon(i), cellLat(i)) <= R) captureCell(i, a.owner);
    }
  }
}

function fortNear(owner, lon, lat) {
  for (const b of G.buildings) if (b.owner === owner && b.type === 'fort' && b.done && geoDist(b.lon, b.lat, lon, lat) < 1.5) return true;
  return false;
}
function enemyFortNear(a) {
  const fo = G.foes[a.owner]; if (!fo || !fo.size) return false;
  for (const b of G.buildings) if (b.type === 'fort' && b.done && fo.has(b.owner) && geoDist(b.lon, b.lat, a.lon, a.lat) < 1.5) return true;
  return false;
}

// ---------- бой ----------
function power(a) {
  const s = G.ent[a.owner];
  return a.str * (0.25 + 0.75 * a.org) * s.q * (1 + ((s.mod && s.mod.attack) || 0)) *
    (a.sup === false ? 0.65 : 1) * (isHuman(a.owner) ? 1 : AI_MULT[G.difficulty]);
}
function defMod(a) {
  const s = G.ent[a.owner];
  let m = 1 + ((s.mod && s.mod.defense) || 0);
  if (a.sup === false) m *= 0.8;
  const i = cellOf(a.lon, a.lat);
  if (!a.path.length) m *= 1.15 + Math.min(0.3, (a.still || 0) * 0.02); // окапывание
  if (i >= 0 && M.ctrl[i] === a.owner) m *= 1.1;
  if (fortNear(a.owner, a.lon, a.lat)) m *= 1.6;
  if (!isHuman(a.owner) && i >= 0 && M.owner[i] === a.owner) m *= 1.1;
  return m;
}

function combat() {
  const arr = G.armies;
  G.battles = [];
  for (const a of arr) { a.target = null; a._t = null; a._td = 1e9; }
  for (let i = 0; i < arr.length; i++) {
    const a = arr[i]; if (a.retreating) continue;
    const fo = G.foes[a.owner]; if (!fo || !fo.size) continue;
    for (let j = i + 1; j < arr.length; j++) {
      const b = arr[j]; if (b.retreating || !fo.has(b.owner)) continue;
      if (Math.abs(a.lat - b.lat) > ENGAGE) continue;
      const d = geoDist(a.lon, a.lat, b.lon, b.lat);
      if (d < ENGAGE) {
        if (d < a._td) { a._t = b; a._td = d; }
        if (d < b._td) { b._t = a; b._td = d; }
      }
    }
  }
  const dmg = new Map(), seen = new Set();
  for (const a of arr) {
    if (!a._t) continue;
    const b = a._t;
    a.target = b.id;
    const wb = (G.ent[a.owner].warBonus && G.ent[a.owner].warBonus[b.owner]) || 0;
    const aiOnly = !isHuman(a.owner) && !isHuman(b.owner) ? 0.45 : 1; // войны ИИ между собой идут медленнее
    dmg.set(b, (dmg.get(b) || 0) + power(a) * (1 + wb) * aiOnly * 0.018 * rnd(0.8, 1.2) / defMod(b));
    const key = a.id < b.id ? a.id + ':' + b.id : b.id + ':' + a.id;
    if (!seen.has(key)) { seen.add(key); G.battles.push([a.id, b.id]); }
  }
  for (const [b, d] of dmg) {
    const before = b.str, loss = Math.min(d, b.str);
    b.str -= loss;
    b.org = Math.max(0, b.org - (0.03 + 4 * loss / Math.max(1, before)));
  }
  for (const a of arr) { if (a.target) a.org = Math.max(0, a.org - 0.006); a._t = null; }
  for (const a of [...arr]) {
    if (a.str < Math.max(800, a.maxStr * 0.04)) destroyArmy(a);
    else if (a.org < 0.06 && a.target && !a.retreating) startRetreat(a);
  }
}

function destroyArmy(a) {
  const i = G.armies.indexOf(a); if (i < 0) return;
  G.armies.splice(i, 1);
  G.selected.delete(a.id);
  note(a.owner, `${a.name} разгромлена!`, 'bad');
  for (const h of G.foes[a.owner] || []) note(h, `Разгромлена ${a.name} (${M.entities[a.owner].name})`, 'good');
}

function nearestHostileArmy(a) {
  let best = null, bd = 1e9;
  const fo = G.foes[a.owner]; if (!fo) return null;
  for (const b of G.armies) {
    if (!fo.has(b.owner)) continue;
    const d = geoDist(a.lon, a.lat, b.lon, b.lat);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function startRetreat(a) {
  a.retreating = true; a.target = null; a.planId = null;
  const en = nearestHostileArmy(a);
  const dEA = en ? geoDist(en.lon, en.lat, a.lon, a.lat) : 0;
  let best = null, bs = 1e9;
  for (const c of M.cities) {
    if (M.ctrl[c.cell] !== a.owner) continue;
    const d = geoDist(a.lon, a.lat, c.lon, c.lat);
    if (d < 0.8 || d > 20) continue;
    if (en && geoDist(en.lon, en.lat, c.lon, c.lat) < dEA + 0.5) continue;
    if (d < bs) { bs = d; best = c; }
  }
  if (best) a.path = [[best.lon, best.lat]];
  else if (en) {
    const dx = dLon(en.lon, a.lon), dy = a.lat - en.lat, L = Math.hypot(dx, dy) || 1;
    a.path = [[wrapLon(a.lon + dx / L * 2), a.lat + dy / L * 2]];
  } else a.retreating = false;
  note(a.owner, `${a.name} отступает!`, 'warn');
}

function moveArmy(a) {
  if (!a.path.length) { a.still = (a.still || 0) + 1; if (a.retreating) a.retreating = false; return; }
  if (a.target && !a.retreating) return;
  a.still = 0;
  let budget = a.retreating ? 0.9 : SPD;
  let guard = 0;
  const fo = G.foes[a.owner];
  while (budget > 1e-4 && a.path.length && guard++ < 30) {
    const t = a.path[0];
    const d = geoDist(a.lon, a.lat, t[0], t[1]);
    if (d < 0.02) { a.path.shift(); continue; }
    const ci = cellOf(a.lon, a.lat);
    const ck = ci >= 0 ? M.ctrl[ci] : -1;
    let cost = 1;
    if (ck < 0) cost = 1.25;
    else if (fo.has(ck)) cost = 2;
    if (enemyFortNear(a)) cost *= 1.8;
    const stepLen = Math.min(d, budget / cost, 0.25);
    const f = stepLen / d;
    const nlon = wrapLon(a.lon + dLon(a.lon, t[0]) * f), nlat = a.lat + (t[1] - a.lat) * f;
    const ni = cellOf(nlon, nlat);
    if (ni >= 0 && M.ctrl[ni] >= 0) {
      const k = M.ctrl[ni];
      if (k !== a.owner && !fo.has(k) && !G.hasAccess(a.owner, k)) {
        a.path = [];
        toastTo(a.owner, `${a.name}: нет военного доступа через «${M.entities[k].name}». Объявите войну!`, 'warn');
        if (a.retreating) a.retreating = false;
        break;
      }
      if (fo.has(k) && !a.retreating) captureCell(ni, a.owner);
    }
    a.lon = nlon; a.lat = nlat;
    budget -= stepLen * cost;
  }
  if (!a.path.length && a.retreating) a.retreating = false;
}

function regen() {
  for (const a of [...G.armies]) {
    if (a.sup === false) { // окружение: без пополнения, теряет организацию и людей
      a.org = Math.max(0, a.org - 0.02);
      a.str -= a.str * 0.005 * Math.min(1, (a.oos || 1) / 7);
      if (a.str < Math.max(800, a.maxStr * 0.04)) destroyArmy(a);
      continue;
    }
    if (a.target) continue;
    const i = cellOf(a.lon, a.lat);
    const own = i >= 0 && M.ctrl[i] === a.owner;
    a.org = Math.min(1, a.org + (own ? 0.05 : 0.022) * (1 + ((G.ent[a.owner].mod && G.ent[a.owner].mod.org) || 0)));
    if (!own || a.str >= a.maxStr) continue;
    const ee = G.ent[a.owner];
    if (isHuman(a.owner)) {
      if (ee.manpower > 0 && ee.money > 0) {
        const fBonus = 1 + 0.06 * builtCount(a.owner, 'factory');
        const add = Math.min(a.maxStr * 0.012 * fBonus, a.maxStr - a.str, ee.manpower);
        a.str += add; ee.manpower -= add; ee.money -= add / 1e4 * 0.03;
      }
    } else if (ee.manpower > 0) {
      const add = Math.min(a.maxStr * 0.01, a.maxStr - a.str, ee.manpower); a.str += add; ee.manpower -= add;
    }
  }
}

// ---------- ИИ ----------
function aiArmy(a) {
  if (a.retreating || a.target) return;
  const fo = G.foes[a.owner]; if (!fo || !fo.size) return;
  if (a.sup === false && G.sup) { // прорыв к своим
    const j = nearestCell(a, 15, i => G.sup[i] && (M.ctrl[i] === a.owner || (G.hasAccess(a.owner, M.ctrl[i]) && !fo.has(M.ctrl[i]))));
    if (j >= 0) { a.path = [[cellLon(j), cellLat(j)]]; return; }
  }
  let best = null, bd = 1e9;
  for (const b of G.armies) if (fo.has(b.owner)) { const d = geoDist(a.lon, a.lat, b.lon, b.lat); if (d < bd) { bd = d; best = b; } }
  // 1. атаковать ближнюю вражескую армию
  if (best && bd < 5) {
    const bc = cellOf(best.lon, best.lat);
    const onMyLand = bc >= 0 && (M.owner[bc] === a.owner || G.hasAccess(a.owner, M.owner[bc]));
    const pa = power(a), pb = power(best) * defMod(best);
    if (pa > pb * 1.05 || (onMyLand && a.org > 0.6 && pa > pb * 0.6)) { a.path = [[best.lon, best.lat]]; return; }
    a.path = []; return;
  }
  // 2. отбить свои оккупированные земли
  const occ = nearestCell(a, 8, i => M.owner[i] === a.owner && fo.has(M.ctrl[i]));
  if (occ >= 0) {
    const ol = cellLon(occ), ot = cellLat(occ);
    let guard = null, gd = 1e9;
    for (const b of G.armies) if (fo.has(b.owner)) { const d = geoDist(b.lon, b.lat, ol, ot); if (d < gd) { gd = d; guard = b; } }
    if (!guard || gd > 1.5 || power(a) > power(guard) * defMod(guard)) { a.path = [[ol, ot]]; return; }
  }
  // 3. наступление на незащищённые города
  if (a.org > 0.7 && a.str > a.maxStr * 0.6 && Math.random() < AI_AGGR[G.difficulty] * 0.25) {
    let cand = null, cd = 1e9;
    for (const c of M.cities) {
      if (!fo.has(M.ctrl[c.cell])) continue;
      const d = geoDist(a.lon, a.lat, c.lon, c.lat);
      if (d > 8 || d >= cd) continue;
      let defended = false;
      for (const b of G.armies) if (fo.has(b.owner) && geoDist(b.lon, b.lat, c.lon, c.lat) < 3) { defended = true; break; }
      if (!defended) { cand = c; cd = d; }
    }
    if (cand) { a.path = [[cand.lon, cand.lat]]; return; }
  }
  // 4. держать фронт
  if (!a.path.length) {
    const fc = nearestCell(a, 10, i => {
      if (M.ctrl[i] !== a.owner) return false;
      const r = (i / GW) | 0, c = i % GW;
      return (c < GW - 1 && fo.has(M.ctrl[i + 1])) || (c > 0 && fo.has(M.ctrl[i - 1])) || (r > 0 && fo.has(M.ctrl[i - GW])) || (r < GH - 1 && fo.has(M.ctrl[i + GW]));
    });
    if (fc >= 0 && geoDist(a.lon, a.lat, cellLon(fc), cellLat(fc)) > 0.7) a.path = [[cellLon(fc), cellLat(fc)]];
    else if (fc < 0 && geoDist(a.lon, a.lat, a.home[0], a.home[1]) > 1) a.path = [[a.home[0], a.home[1]]];
  }
}

function aiRecruit(x) {
  const ee = G.ent[x], e = M.entities[x];
  const count = G.armies.reduce((s, a) => s + (a.owner === x), 0);
  if (count >= 24 || ee.manpower < 5000) return;
  if (G.ownCtrl[x] / Math.max(1, G.ownedCount[x]) < 0.2) return;
  const size = Math.min(e.armyK * 1000 * 0.12, 100000, ee.manpower);
  if (size < 3000) return;
  const cs = citiesCtrlBy(x);
  if (!cs.length) return;
  makeArmy(x, cs[0].lon + rnd(-0.2, 0.2), cs[0].lat + rnd(-0.2, 0.2), size);
  ee.manpower -= size;
}

function aaChance(k, lon, lat) {
  if (!isHuman(k)) return G.ent[k] ? G.ent[k].aa : 0;
  let n = 0;
  for (const b of G.buildings) if (b.owner === k && b.type === 'aa' && b.done && geoDist(b.lon, b.lat, lon, lat) < 7) n++;
  return n ? Math.min(0.95, 1 - Math.pow(0.4, n)) : 0;
}

function aiLaunch(x) {
  const targets = [...G.foes[x]].filter(isHuman);
  if (!targets.length) return;
  const h = pick(targets);
  let tgt = null;
  const blds = G.buildings.filter(b => b.owner === h && b.done);
  if (blds.length && Math.random() < 0.65) { const b = pick(blds); tgt = { lon: b.lon, lat: b.lat, bid: b.id }; }
  else {
    const pa = G.armies.filter(a => a.owner === h);
    if (!pa.length) return;
    const a = pick(pa); tgt = { lon: a.lon, lat: a.lat };
  }
  const cs = citiesCtrlBy(x);
  if (!cs.length) return;
  launchMissile(x, [cs[0].lon, cs[0].lat], [tgt.lon, tgt.lat], Math.random() < aaChance(h, tgt.lon, tgt.lat), tgt.bid);
}

function aiTick() {
  for (const a of G.armies) {
    if (isHuman(a.owner)) continue;
    if ((G.day + a.id) % 2) continue;
    aiArmy(a);
  }
  for (let x = 0; x < M.entities.length; x++) {
    if (isHuman(x) || !G.foes[x] || !G.foes[x].size) continue;
    const ee = G.ent[x];
    ee.manpower += M.entities[x].pop * 1e6 * 0.00001;
    if (--ee.recruitT <= 0) { ee.recruitT = 35 + Math.floor(Math.random() * 15); aiRecruit(x); }
    if (MISSILE_POWERS.includes(M.entities[x].key) && --ee.missileT <= 0) {
      ee.missileT = 12 + Math.floor(Math.random() * 10);
      if (G.day - G.lastAIMissile >= 3) { G.lastAIMissile = G.day; aiLaunch(x); }
    }
  }
}

// ---------- ракеты (эффект сразу, полёт — только анимация) ----------
function launchMissile(owner, from, to, intercepted, bid) {
  const d = geoDist(from[0], from[1], to[0], to[1]);
  const m = { from, to, owner, intercepted, t0: performance.now(), dur: 1300 + Math.min(2500, d * 40) };
  G.missiles.push(m);
  NET.outMissile(m);
  resolveMissile(m, bid);
}

function resolveMissile(m, bid) {
  const ci = cellOf(m.to[0], m.to[1]), k = ci >= 0 ? M.ctrl[ci] : -1;
  if (m.intercepted) {
    note(m.owner, 'Наша ракета перехвачена ПВО противника', 'warn');
    if (k >= 0) note(k, 'ПВО перехватила вражескую ракету', 'good');
    return;
  }
  const hitArmies = new Map();
  for (const a of G.armies) {
    if (atWar(m.owner, a.owner) && geoDist(a.lon, a.lat, m.to[0], m.to[1]) < 1.2) {
      a.str *= 0.89; a.org = Math.max(0, a.org - 0.25);
      if (!hitArmies.has(a.owner)) hitArmies.set(a.owner, []);
      hitArmies.get(a.owner).push(a.name);
    }
  }
  for (let i = G.buildings.length - 1; i >= 0; i--) {
    const b = G.buildings[i];
    if (!atWar(m.owner, b.owner)) continue;
    if (b.id === bid || geoDist(b.lon, b.lat, m.to[0], m.to[1]) < 0.4) {
      G.buildings.splice(i, 1);
      note(b.owner, `Вражеская ракета уничтожила: ${BUILD[b.type].name}`, 'bad');
      note(m.owner, `Ракетой уничтожено: ${BUILD[b.type].name}`, 'good');
    }
  }
  for (const [o, names] of hitArmies) note(o, `Вражеский ракетный удар (${M.entities[m.owner].name}) по: ${names.join(', ')}`, 'bad');
  if (k >= 0 && atWar(m.owner, k) && !isHuman(k)) G.ent[k].manpower *= 0.985;
  let total = 0; for (const v of hitArmies.values()) total += v.length;
  note(m.owner, total ? `Ракетный удар: поражено вражеских армий — ${total}` : 'Ракетный удар нанесён по тылам противника', 'good');
}

function playerMissile(who, lon, lat) {
  const all = G.buildings.filter(b => b.owner === who && b.type === 'launcher' && b.done);
  if (!all.length) return toastTo(who, 'Нет готовых ПУ — постройте пусковую установку', 'warn');
  const ready = all.filter(b => b.cd <= 0);
  if (!ready.length) return toastTo(who, 'Все ПУ перезаряжаются', 'warn');
  const inRange = ready.filter(b => geoDist(b.lon, b.lat, lon, lat) <= MISSILE_RANGE)
    .sort((a, b) => geoDist(a.lon, a.lat, lon, lat) - geoDist(b.lon, b.lat, lon, lat));
  if (!inRange.length) return toastTo(who, `Цель вне радиуса действия ПУ (${MISSILE_RANGE}°)`, 'warn');
  const ci = cellOf(lon, lat), k = ci >= 0 ? M.ctrl[ci] : -1;
  const army = G.armies.some(a => atWar(who, a.owner) && geoDist(a.lon, a.lat, lon, lat) < 1.2);
  if (!atWar(who, k) && !army) return toastTo(who, 'Цель должна быть на территории противника', 'warn');
  const s = G.ent[who];
  if (s.money < 0.3) return toastTo(who, 'Недостаточно средств (0,3 млрд $)', 'warn');
  const b = inRange[0];
  b.cd = 8; s.money -= 0.3;
  launchMissile(who, [b.lon, b.lat], [lon, lat], Math.random() < (atWar(who, k) ? aaChance(k, lon, lat) : 0.3), null);
}

// ---------- приказы ----------
function ownArmies(who, ids) { return ids.map(armyById).filter(a => a && a.owner === who && !a.retreating); }

function orderMove(who, ids, lon, lat) {
  const arr = ownArmies(who, ids);
  const n = arr.length;
  arr.forEach((a, k) => {
    let ox = 0, oy = 0;
    if (n > 1) {
      const ang = k / n * Math.PI * 2, r = 0.25 + 0.08 * n;
      ox = Math.cos(ang) * r / Math.max(0.2, Math.cos(lat * Math.PI / 180)); oy = Math.sin(ang) * r * 0.7;
    }
    a.path = [[wrapLon(lon + ox), lat + oy]]; a.planId = null;
  });
  if (n < ids.length) toastTo(who, 'Отступающие армии не подчиняются приказам', 'warn');
}

function polyLen(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += geoDist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]); return L; }

function pickArmiesNear(who, pt, n) {
  return G.armies.filter(a => a.owner === who && !a.retreating)
    .sort((a, b) => geoDist(a.lon, a.lat, pt[0], pt[1]) - geoDist(b.lon, b.lat, pt[0], pt[1])).slice(0, n);
}

function assignArrow(who, pts, ids) {
  let arr = ownArmies(who, ids);
  if (!arr.length) arr = pickArmiesNear(who, pts[0], clamp(Math.round(polyLen(pts) / 2.5), 1, 6));
  if (!arr.length) return toastTo(who, 'Нет доступных армий', 'warn');
  const plan = { id: G.nextId++, owner: who, type: 'arrow', pts, armies: arr.map(a => a.id) };
  const n = arr.length, s = pts[0], e = pts[pts.length - 1];
  const dx = dLon(s[0], e[0]), dy = e[1] - s[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
  arr.forEach((a, k) => {
    const off = (k - (n - 1) / 2) * 0.55;
    a.path = pts.map(p => [wrapLon(p[0] + nx * off), p[1] + ny * off]);
    a.planId = plan.id;
  });
  G.plans.push(plan);
  note(who, `Стрелка наступления: армий — ${n}`, 'info');
}

function assignFront(who, pts, ids) {
  let arr = ownArmies(who, ids);
  const L = polyLen(pts);
  if (!arr.length) arr = pickArmiesNear(who, pts[Math.floor(pts.length / 2)], clamp(Math.round(L / 1.4), 1, 99));
  if (!arr.length) return toastTo(who, 'Нет доступных армий', 'warn');
  const n = arr.length, s = pts[0], e = pts[pts.length - 1];
  const ux = dLon(s[0], e[0]), uy = e[1] - s[1];
  arr.sort((a, b) => (dLon(s[0], a.lon) * ux + (a.lat - s[1]) * uy) - (dLon(s[0], b.lon) * ux + (b.lat - s[1]) * uy));
  const plan = { id: G.nextId++, owner: who, type: 'front', pts, armies: arr.map(a => a.id) };
  arr.forEach((a, k) => {
    const target = L * (k + 0.5) / n;
    let acc = 0, pos = pts[pts.length - 1];
    for (let i = 1; i < pts.length; i++) {
      const sl = geoDist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      if (acc + sl >= target) {
        const f = sl ? (target - acc) / sl : 0;
        pos = [wrapLon(pts[i - 1][0] + dLon(pts[i - 1][0], pts[i][0]) * f), pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
        break;
      }
      acc += sl;
    }
    a.path = [pos]; a.planId = plan.id;
  });
  G.plans.push(plan);
  note(who, `Линия фронта назначена: армий — ${n}`, 'info');
}

function deployToFront(who) {
  const fo = G.foes[who];
  if (!fo || !fo.size) return toastTo(who, 'Вы ни с кем не воюете', 'warn');
  const arr = G.armies.filter(a => a.owner === who && !a.target && !a.retreating);
  if (!arr.length) return toastTo(who, 'Нет свободных армий', 'warn');
  const pos = spread(frontier(new Set([who]), fo).cells, arr.length);
  const used = new Set();
  for (const p of pos) {
    let best = null, bd = 1e9;
    for (const a of arr) if (!used.has(a)) { const d = geoDist(a.lon, a.lat, p[0], p[1]); if (d < bd) { bd = d; best = a; } }
    if (best) { used.add(best); best.path = [[p[0], p[1]]]; best.planId = null; }
  }
  note(who, `Армии выдвигаются на фронт: ${used.size}`, 'info');
}

function cleanupPlans() {
  G.plans = G.plans.filter(p => {
    p.armies = p.armies.filter(id => { const a = armyById(id); return a && a.planId === p.id; });
    if (!p.armies.length) return false;
    if (p.type === 'arrow' && p.armies.every(id => !armyById(id).path.length)) {
      for (const id of p.armies) armyById(id).planId = null;
      return false;
    }
    return true;
  });
}

// ---------- постройки и экономика ----------
function canBuild(who, type, lon, lat) {
  const i = cellOf(lon, lat);
  if (i < 0 || M.ctrl[i] !== who || M.owner[i] !== who) return 'Строить можно только на своей территории';
  const d = BUILD[type], s = G.ent[who];
  if (s.money < d.cost) return 'Недостаточно средств';
  if (s.gold < d.gold) return 'Недостаточно золота';
  for (const b of G.buildings) if (geoDist(b.lon, b.lat, lon, lat) < 0.35) return 'Слишком близко к другой постройке';
  return null;
}
function placeBuilding(who, type, lon, lat) {
  if (!BUILD[type]) return false;
  const err = canBuild(who, type, lon, lat);
  if (err) { toastTo(who, err, 'warn'); return false; }
  const d = BUILD[type], s = G.ent[who];
  s.money -= d.cost; s.gold -= d.gold;
  G.buildings.push({ id: G.nextId++, owner: who, type, lon: wrapLon(lon), lat, cell: cellOf(lon, lat), progress: 0, done: false, cd: 0 });
  note(who, `Начато строительство: ${d.name}`, 'info');
  return true;
}
function buildSlots(k) { return 2 + Math.floor((G.ent[k].factories + builtCount(k, 'factory')) / 4); }

function recruit(who, size) {
  if (size !== 10000 && size !== 50000) return;
  const s = G.ent[who];
  const cost = size === 50000 ? 2.5 : 0.6, gold = size === 50000 ? 2 : 0, days = size === 50000 ? 45 : 30;
  if (s.money < cost) return toastTo(who, 'Недостаточно средств', 'warn');
  if (s.gold < gold) return toastTo(who, 'Недостаточно золота', 'warn');
  if (s.manpower < size) return toastTo(who, 'Недостаточно людских резервов', 'warn');
  s.money -= cost; s.gold -= gold; s.manpower -= size;
  G.training.push({ owner: who, size, days, total: days });
  note(who, `Начато формирование армии (${fmtPeople(size)})`, 'info');
}

function sellGold(who, t) {
  const s = G.ent[who];
  t = Math.min(+t || 0, Math.floor(s.gold));
  if (t <= 0) return toastTo(who, 'Нет золота для продажи', 'warn');
  s.gold -= t; s.money += t * 0.12;
  note(who, `Продано ${t} т золота: +${fmtB(t * 0.12)} млрд $`, 'info');
}

function economy() {
  for (const h of humanList()) {
    const s = G.ent[h]; if (s.capitulated) continue;
    let pup = 0;
    for (const p of puppetsOf(h)) pup += G.ent[p].factories * 0.075 * 0.3;
    s.income = (0.05 + s.factories * 0.075 + builtCount(h, 'factory') * 0.12 + (G.conq ? G.conq[h] : 0)) * (1 + (s.mod.income || 0)) * (s.overlord != null ? 0.8 : 1) + pup;
    s.upkeep = personnelOf(h) / 1e5 * 0.012;
    s.money += s.income - s.upkeep;
    s.gold += builtCount(h, 'mine') * 0.25;
    s.manpower += M.entities[h].pop * 1e6 * 0.000015;
  }
}

function construction() {
  const slots = {};
  for (const b of G.buildings) {
    if (b.done) { if (b.cd > 0) b.cd--; continue; }
    if (slots[b.owner] === undefined) slots[b.owner] = buildSlots(b.owner);
    if (slots[b.owner] <= 0) continue;
    slots[b.owner]--;
    b.progress = Math.min(BUILD[b.type].days, b.progress + 1 + ((G.ent[b.owner].mod && G.ent[b.owner].mod.build) || 0));
    if (b.progress >= BUILD[b.type].days) { b.done = true; note(b.owner, `Построено: ${BUILD[b.type].name}`, 'good'); }
  }
  for (const t of G.training) {
    if (--t.days > 0) continue;
    const P = t.owner, s = G.ent[P];
    let lon, lat;
    if (s.capCell >= 0 && M.ctrl[s.capCell] === P) { lon = cellLon(s.capCell); lat = cellLat(s.capCell); }
    else { const cs = citiesCtrlBy(P); if (cs.length) { lon = cs[0].lon; lat = cs[0].lat; } else continue; }
    const a = makeArmy(P, lon + rnd(-0.2, 0.2), lat + rnd(-0.2, 0.2), t.size);
    a.org = 0.6;
    note(P, `Сформирована ${a.name} (${fmtPeople(t.size)})`, 'good');
  }
  G.training = G.training.filter(t => t.days > 0);
}

function tensionEvents() {
  for (const h of humanList()) {
    const s = G.ent[h];
    if (s.capitulated) continue;
    s.tension = Math.max(0, s.tension - 0.04);
    if (G.day % 30 !== 0 || s.tension < 25) continue;
    const nb = new Set();
    for (let i = 0; i < GW * GH; i++) {
      if (M.ctrl[i] !== h) continue;
      const c = i % GW;
      for (const j of [i + 1, i - 1, i + GW, i - GW]) {
        if (j < 0 || j >= GW * GH || (j === i + 1 && c === GW - 1) || (j === i - 1 && c === 0)) continue;
        const k = M.ctrl[j]; if (k >= 0 && k !== h) nb.add(k);
      }
    }
    const myStr = personnelOf(h);
    const cands = [...nb].filter(k => !isHuman(k) && !atWar(h, k) && !G.ent[k].capitulated && !(s.faction && G.ent[k].faction === s.faction) && M.entities[k].armyK * 1000 >= myStr * 0.2);
    if (cands.length && Math.random() < (s.tension - 25) / 250) startWar(pick(cands), h, { byAI: true });
  }
}

function tick() {
  G.day++;
  for (const a of G.armies) { a.plon = a.lon; a.plat = a.lat; }
  economy();
  construction();
  focusTick();
  computeSupply();
  combat();
  for (const a of G.armies) moveArmy(a);
  for (const a of G.armies) if (!a.target && !a.retreating) captureAround(a);
  regen();
  aiTick();
  recount();
  checkWars();
  cleanupPlans();
  tensionEvents();
  aiDiplomacy();
}

// ---------- снабжение и окружения ----------
// Источники снабжения: столицы, свои города и порты. Снабжение идёт по связной территории
// своей страны и союзников. Армия вне связной территории — в окружении.
function computeSupply() {
  const N = GW * GH, C = M.ctrl;
  if (!G.wars.size) { for (const a of G.armies) { a.sup = true; a.oos = 0; } return; }
  if (!G.sup) { G.sup = new Uint8Array(N); G.supQ = new Int32Array(N); }
  if (M.cities.length && M.cities[0].port === undefined) {
    for (const c of M.cities) {
      const r = (c.cell / GW) | 0, col = c.cell % GW;
      c.port = [c.cell - GW, c.cell + GW, r * GW + (col + 1) % GW, r * GW + (col - 1 + GW) % GW].some(j => j >= 0 && j < N && M.owner0[j] < 0);
    }
  }
  const S = G.sup, q = G.supQ;
  S.fill(0);
  let h = 0, t = 0;
  const push = i => { if (i >= 0 && C[i] >= 0 && !S[i]) { S[i] = 1; q[t++] = i; } };
  for (let k = 0; k < G.ent.length; k++) { const cc = G.ent[k].capCell; if (cc >= 0 && C[cc] === k) push(cc); }
  for (const c of M.cities) { const k = C[c.cell]; if (k >= 0 && (k === c.ent0 || c.port)) push(c.cell); }
  while (h < t) {
    const i = q[h++], k = C[i], r = (i / GW) | 0, col = i % GW;
    const nb = [r > 0 ? i - GW : -1, r < GH - 1 ? i + GW : -1, r * GW + (col + 1) % GW, r * GW + (col - 1 + GW) % GW];
    for (const j of nb) {
      if (j < 0 || S[j]) continue;
      const kj = C[j];
      if (kj < 0) continue;
      if (kj === k || (G.hasAccess(k, kj) && !atWar(k, kj))) { S[j] = 1; q[t++] = j; }
    }
  }
  for (const a of G.armies) {
    const was = a.sup !== false;
    a.sup = armySupplied(a);
    if (!a.sup) {
      a.oos = (a.oos || 0) + 1;
      if (was) {
        note(a.owner, `⛔ ${a.name} в окружении — нет снабжения!`, 'bad');
        for (const e of G.foes[a.owner] || []) note(e, `Вражеская ${a.name} (${M.entities[a.owner].name}) попала в окружение`, 'good');
      }
    } else {
      if ((a.oos || 0) > 2) note(a.owner, `${a.name}: снабжение восстановлено`, 'good');
      a.oos = 0;
    }
  }
}
function armySupplied(a) {
  const i = cellOf(a.lon, a.lat);
  if (i < 0 || M.ctrl[i] < 0) return true; // в море — снабжение флотом
  const k = a.owner, c = M.ctrl[i], S = G.sup;
  if (S[i] && (c === k || !atWar(k, c))) return true;
  if (c !== k && !atWar(k, c) && !G.hasAccess(k, c)) return true; // нейтральная земля
  const r = (i / GW) | 0, col = i % GW;
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    const rr = r + dr; if (rr < 0 || rr >= GH) continue;
    const j = rr * GW + ((col + dc) % GW + GW) % GW;
    const cj = M.ctrl[j];
    if (S[j] && cj >= 0 && (cj === k || (G.hasAccess(k, cj) && !atWar(k, cj)))) return true;
  }
  return false;
}

// ---------- национальные фокусы ----------
function startFocus(k, id) {
  const s = G.ent[k], f = focusById(k, id);
  if (!f || s.focus || !focusAvailable(k, f)) return;
  s.focus = { id: f.id, p: 0, days: f.days };
  note(k, `Начат национальный фокус: «${f.name}» (${f.days} дн.)`, 'info');
}
function focusTick() {
  for (let k = 0; k < G.ent.length; k++) {
    const s = G.ent[k];
    if (s.capitulated) continue;
    if (!s.focus) {
      if (!isHuman(k) && s.aiFocus && (G.day + k) % 7 === 0 && G.ownedCount[k] > 0) {
        const av = focusTree(k).filter(f => focusAvailable(k, f));
        if (av.length) {
          const nat = av.filter(f => f.national);
          const f = nat.length && Math.random() < 0.5 ? pick(nat) : pick(av);
          s.focus = { id: f.id, p: 0, days: f.days };
        }
      }
      continue;
    }
    s.focus.p++;
    if (s.focus.p >= s.focus.days) completeFocus(k);
  }
}
function completeFocus(k) {
  const s = G.ent[k], f = focusById(k, s.focus.id);
  s.focus = null;
  if (!f) return;
  s.done.push(f.id);
  applyFocus(k, f);
  const name = M.entities[k].name;
  const n = {
    i: f.icon, h: f.name.toUpperCase(), s: `${name}: национальный фокус выполнен`,
    t: `Правительство государства <b>${name}</b> объявило о завершении программы «${f.name}». ${focusDesc(f.eff).join('; ')}.`,
  };
  if (isHuman(k)) { note(k, `Фокус выполнен: «${f.name}»`, 'good'); news(n, { popup: [k], log: true }); }
  else if (f.national || f.big) news(n, { popup: [], log: false });
}
function applyFocus(k, f) {
  const e = f.eff, s = G.ent[k], ent = M.entities[k], human = isHuman(k);
  if (e.factories) s.factories += e.factories;
  if (e.money) s.money += e.money;
  if (e.gold) s.gold += e.gold;
  if (e.manpowerPct) s.manpower += ent.pop * 1e6 * e.manpowerPct;
  if (e.quality) s.q *= 1 + e.quality;
  for (const m of ['attack', 'defense', 'income', 'build', 'org']) if (e[m]) s.mod[m] = (s.mod[m] || 0) + e[m];
  if (e.tension) s.tension = clamp(s.tension + e.tension, 0, 100);
  if (e.aaLevel) s.aa = Math.min(0.85, s.aa + e.aaLevel);
  if (e.warBonus) { const t = M.byKey[e.warBonus.target]; if (t) s.warBonus[t.idx] = (s.warBonus[t.idx] || 0) + e.warBonus.v; }
  if (e.army) {
    const size = Math.round(clamp(ent.armyK * 1000 * e.army.pct, e.army.min || 10000, e.army.max || 150000));
    if (human || s.mobilized) {
      const cs = citiesCtrlBy(k);
      if (cs.length) { const a = makeArmy(k, cs[0].lon + rnd(-0.3, 0.3), cs[0].lat + rnd(-0.3, 0.3), size); a.org = 0.7; note(k, `Сформирована ${a.name} (${fmtPeople(size)})`, 'good'); }
    } else s.extraArmy += size;
  }
  if (human) for (const [t, n] of [['fort', e.forts], ['aa', e.aa], ['launcher', e.launchers], ['mine', e.mines]]) if (n) autoBuild(k, t, n);
}
function autoBuild(k, type, n) {
  let pts;
  if (type === 'fort') {
    const others = new Set(); for (const e of M.entities) if (e.idx !== k) others.add(e.idx);
    pts = spread(frontier(new Set([k]), others).cells, n);
  } else {
    pts = citiesCtrlBy(k).filter(c => M.owner[c.cell] === k).map(c => [c.lon, c.lat]);
    if (!pts.length && G.ent[k].capCell >= 0) pts = [[cellLon(G.ent[k].capCell), cellLat(G.ent[k].capCell)]];
  }
  let placed = 0;
  for (let tries = 0; tries < n * 12 && placed < n && pts.length; tries++) {
    const p = pts[tries % pts.length];
    const lon = wrapLon(p[0] + rnd(-0.6, 0.6)), lat = p[1] + rnd(-0.5, 0.5);
    const i = cellOf(lon, lat);
    if (i < 0 || M.ctrl[i] !== k || M.owner[i] !== k) continue;
    if (G.buildings.some(b => geoDist(b.lon, b.lat, lon, lat) < 0.35)) continue;
    G.buildings.push({ id: G.nextId++, owner: k, type, lon, lat, cell: i, progress: BUILD[type].days, done: true, cd: 0 });
    placed++;
  }
  if (placed) note(k, `Построено бесплатно: ${BUILD[type].name} ×${placed}`, 'good');
}

// ---------- живой мир: ИИ сам начинает и заканчивает войны ----------
function aiDiplomacy() {
  if (!G.opts.living || G.day % 30 !== 10) return;
  for (const key of [...G.wars]) {
    const [a, b] = key.split(':').map(Number);
    if (isHuman(a) || isHuman(b) || !atWar(a, b)) continue;
    const dur = G.day - (G.warStart[key] || 0);
    if (dur < 75) continue;
    let ab = 0, ba = 0;
    for (let i = 0; i < GW * GH; i++) { const o = M.owner[i]; if (o === b && M.ctrl[i] === a) ab++; else if (o === a && M.ctrl[i] === b) ba++; }
    const ra = ab / Math.max(1, G.ownedCount[b]), rb = ba / Math.max(1, G.ownedCount[a]);
    if (ra > 0.3 || rb > 0.3 || dur > 360 || (dur > 120 && Math.random() < 0.3)) makePeace(a, b);
  }
  let aiPairs = 0;
  for (const key of G.wars) { const [a, b] = key.split(':').map(Number); if (!isHuman(a) && !isHuman(b)) aiPairs++; }
  if (aiPairs >= 5 || G.day < 20 || Math.random() > 0.3) return;
  const cands = [];
  for (const [ak, bk, w] of FLASHPOINTS) {
    const A = M.byKey[ak], B = M.byKey[bk];
    if (!A || !B) continue;
    const a = A.idx, b = B.idx;
    if (!alive(a) || !alive(b) || atWar(a, b) || isHuman(a) || G.ent[a].overlord != null || G.ent[b].overlord === a) continue;
    const fb = G.ent[b].faction;
    if (fb && fb === G.ent[a].faction) continue;
    if (fb && G.opts.alliances && !M.entities.some(e => G.ent[e.idx].faction === fb && isHuman(e.idx)) && M.entities.filter(e => G.ent[e.idx].faction === fb).length > 6) continue;
    let ww = w;
    if (isHuman(b)) { if (G.day < 120) continue; ww *= 0.4; }
    if (G.foes[a] && G.foes[a].size) ww *= 0.3;
    cands.push([a, b, ww]);
  }
  if (!cands.length) return;
  let r = Math.random() * cands.reduce((s, c) => s + c[2], 0);
  for (const [a, b, w] of cands) { r -= w; if (r <= 0) { startWar(a, b, {}); break; } }
}

// ---------- команды игроков (единая точка входа, проверяется на хосте) ----------
function applyCommand(cmd, who) {
  if (!cmd || who < 0 || !isHuman(who) || G.humans[who].defeated) return;
  const ids = Array.isArray(cmd.ids) ? cmd.ids.map(Number) : [];
  const pts = Array.isArray(cmd.pts) ? cmd.pts.filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).slice(0, 200) : [];
  switch (cmd.type) {
    case 'move': if (isFinite(cmd.lon) && isFinite(cmd.lat)) orderMove(who, ids, +cmd.lon, +cmd.lat); break;
    case 'arrow': if (pts.length >= 2) assignArrow(who, pts, ids); break;
    case 'front': if (pts.length >= 2) assignFront(who, pts, ids); break;
    case 'stop': for (const a of ownArmies(who, ids)) { a.path = []; a.planId = null; } break;
    case 'deploy': deployToFront(who); break;
    case 'clearplans':
      G.plans = G.plans.filter(p => p.owner !== who);
      for (const a of G.armies) if (a.owner === who && a.planId) { a.planId = null; a.path = []; }
      toastTo(who, 'Планы отменены'); break;
    case 'build': if (isFinite(cmd.lon) && isFinite(cmd.lat)) placeBuilding(who, cmd.b, +cmd.lon, +cmd.lat); break;
    case 'missile': if (isFinite(cmd.lon) && isFinite(cmd.lat)) playerMissile(who, +cmd.lon, +cmd.lat); break;
    case 'recruit': recruit(who, +cmd.size); break;
    case 'sell': sellGold(who, +cmd.t); break;
    case 'war': if (M.entities[cmd.target]) startWar(who, +cmd.target); break;
    case 'peace': if (M.entities[cmd.target]) offerPeace(who, +cmd.target); break;
    case 'peaceall': {
      let n = 0;
      for (const x of [...(G.foes[who] || [])]) if (offerPeace(who, x)) n++;
      if (n) toastTo(who, `Мир подписан с ${n} странами`, 'good'); break;
    }
    case 'peaceReply': peaceReply(who, +cmd.from, !!cmd.accept); break;
    case 'focus': startFocus(who, String(cmd.id)); break;
    case 'conference': if (['annex', 'puppet', 'occupied'].includes(cmd.choice)) resolveConference(who, +cmd.target, cmd.choice); break;
    case 'joinWar': if (M.entities[cmd.target]) joinWar(who, +cmd.target); break;
    case 'pause': if (!G.over) G.paused = !G.paused; break;
    case 'setPause': G.paused = !!cmd.v; break;
    case 'speed': if (NET.mode === 'single' || who === G.me) G.speed = clamp(+cmd.s || 2, 1, 5); break;
  }
  if (typeof NET !== 'undefined') NET.dirty = true;
}

// ---------- сериализация (сохранение и сетевой снимок) ----------
function toB64(arr) {
  const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(str) {
  const bin = atob(str), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Int16Array(u8.buffer);
}
function serializeState() {
  return {
    v: 2, nEnt: M.entities.length, day: G.day, speed: G.speed, paused: G.paused, difficulty: G.difficulty, opts: G.opts,
    humans: G.humans, wars: [...G.wars], warStart: G.warStart, nextId: G.nextId,
    armies: G.armies.map(a => ({ ...a, target: null, _t: null })), buildings: G.buildings, training: G.training, plans: G.plans,
    ent: G.ent, worldWars: G.worldWars, lastAIMissile: G.lastAIMissile, peaceOffers: [...G.peaceOffers],
    owner: toB64(M.owner), ctrl: toB64(M.ctrl),
  };
}
function applySnapshot(s) {
  if (!s || s.nEnt !== M.entities.length) return false;
  Object.assign(G, {
    day: s.day, speed: s.speed, paused: s.paused, difficulty: s.difficulty, opts: s.opts, humans: s.humans,
    wars: new Set(s.wars), warStart: s.warStart || {}, nextId: s.nextId, armies: s.armies, buildings: s.buildings,
    training: s.training, plans: s.plans || [], ent: s.ent, worldWars: s.worldWars || [], lastAIMissile: s.lastAIMissile || -99,
    peaceOffers: new Set(s.peaceOffers || []), acc: 0, over: false, missiles: [], fx: [], battles: [], selected: new Set(), built: {},
  });
  G.cellValue = M.entities.map(e => Math.max(1, Math.sqrt(e.gdp) / 3) * 0.1 * 0.5 / Math.max(1, e.cells0));
  for (const a of G.armies) { a.target = null; a.plon = a.lon; a.plat = a.lat; }
  M.owner.set(fromB64(s.owner)); M.ctrl.set(fromB64(s.ctrl));
  rebuildFoes(); rebuildOverlay(); recount();
  M.selEnt = -1; M.layerDirty = true;
  return true;
}
function saveGame() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(serializeState()));
    UI.toast('Игра сохранена', 'good');
    return true;
  } catch (e) { UI.toast('Не удалось сохранить игру', 'bad'); return false; }
}
function hasSave() { try { return !!localStorage.getItem(SAVE_KEY); } catch (e) { return false; } }
function loadGame() {
  let s;
  try { s = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { s = null; }
  if (!applySnapshot(s)) { UI.toast('Сохранение не найдено или повреждено', 'bad'); return false; }
  G.paused = true;
  G.me = +Object.keys(G.humans)[0];
  return true;
}
