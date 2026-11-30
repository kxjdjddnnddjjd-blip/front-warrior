// =====================================================================
//  FRONT WARRIOR — сетевой слой
//  Хост считает игру и рассылает изменения; остальные шлют команды.
// =====================================================================
// Адрес сервера, если игра открыта не с него (например, файлом с диска)
const RENDER_URL = 'wss://front-warrior.onrender.com';

const NET = {
  mode: 'single',     // 'single' | 'mp'
  ws: null, id: null, connected: false, connecting: false,
  isHost: true, room: null, rooms: [], waitingSnap: false,
  name: '',
  pending: [], newMissiles: [], dirty: false, warsDirty: true,
  lastSend: 0, lastStateT: 0, stateInterval: 300, sentNames: new Set(),

  serverUrl() {
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      // игра раздаётся самим сервером (Render или локально node server.js)
      if (location.port !== '8137') return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
    }
    return RENDER_URL;
  },
  hostLike() { return this.mode === 'single' || this.isHost; },

  connect() {
    if (this.ws && (this.connected || this.connecting)) return;
    this.connecting = true;
    UI.mpStatus('Подключение к серверу…');
    let ws;
    try { ws = new WebSocket(this.serverUrl()); } catch (e) { this.connecting = false; UI.mpStatus('Не удалось подключиться', true); return; }
    this.ws = ws;
    ws.onopen = () => { this.connected = true; this.connecting = false; this.send({ t: 'hello', name: this.name }); UI.mpStatus('Сервер подключён'); };
    ws.onclose = () => {
      const wasInGame = this.mode === 'mp' && UI.state === 'game';
      this.connected = false; this.connecting = false; this.ws = null; this.room = null;
      UI.mpStatus('Нет соединения с сервером. Нажмите «Обновить», чтобы переподключиться.', true);
      if (wasInGame) {
        this.mode = 'single';
        UI.toMenu();
        UI.event({ icon: '📡', title: 'СОЕДИНЕНИЕ ПОТЕРЯНО', text: 'Связь с сервером прервалась. Сетевая игра завершена.' });
      } else if (UI.state === 'select' && UI.selMode === 'room') UI.openMP();
    };
    ws.onerror = () => {};
    ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch { return; } this.handle(m); };
  },
  send(obj) { if (this.ws && this.connected) this.ws.send(JSON.stringify(obj)); },
  setName(n) {
    this.name = (n || '').trim().slice(0, 24) || this.name || 'Игрок';
    try { localStorage.setItem('fw_name', this.name); } catch (e) { /* ignore */ }
    this.send({ t: 'hello', name: this.name });
  },

  handle(m) {
    switch (m.t) {
      case 'welcome': this.id = m.id; break;
      case 'rooms': this.rooms = m.rooms; UI.renderRooms(); break;
      case 'room': {
        const first = !this.room;
        this.room = m.room;
        this.isHost = m.room.host === this.id;
        if (first && UI.state !== 'game') UI.openRoom(); else UI.renderRoom();
        break;
      }
      case 'closed':
        this.room = null;
        if (UI.state === 'game' && this.mode === 'mp') {
          this.mode = 'single'; UI.toMenu();
          UI.event({ icon: '🚪', title: 'ИГРА ЗАВЕРШЕНА', text: m.reason || 'Хост покинул игру.' });
        } else { UI.openMP(); UI.toast(m.reason || 'Комната закрыта', 'warn'); }
        break;
      case 'error': UI.toast(m.msg, 'bad'); break;
      case 'chat': UI.chat(m.name, m.text); break;
      case 'start': this.onStart(m.room); break;
      case 'snap': if (!this.isHost) this.onSnap(m.data); break;
      case 'state': if (!this.isHost && UI.state === 'game') this.applyState(m); break;
      case 'cmd': if (this.isHost) this.onCmd(m.from, m.cmd); break;
      case 'left': if (this.isHost) this.onLeft(m.id); break;
    }
  },

  // ---------- старт ----------
  onStart(room) {
    this.room = room; this.mode = 'mp'; this.isHost = room.host === this.id;
    if (this.isHost) {
      const players = room.players.map(p => ({ idx: M.byKey[p.country].idx, name: p.name, cid: p.id }));
      this.pending = [];
      G.me = players.find(p => p.cid === this.id).idx;
      newGame(players, room.opts);
      M.changed = []; this.newMissiles = []; this.sentNames = new Set(G.armies.map(a => a.id));
      this.warsDirty = true;
      this.send({ t: 'snap', data: serializeState() });
      enterGame(false);
    } else {
      this.waitingSnap = true;
      UI.toast('Хост запускает игру…', 'good');
    }
  },
  onSnap(data) {
    if (!applySnapshot(data)) { UI.toast('Ошибка загрузки игры', 'bad'); return; }
    const k = Object.keys(G.humans).find(i => G.humans[i].cid === this.id);
    G.me = k !== undefined ? +k : -1;
    this.mode = 'mp'; this.isHost = false; this.lastStateT = performance.now();
    const fresh = this.waitingSnap || UI.state !== 'game';
    this.waitingSnap = false;
    if (fresh) enterGame(false);
  },
  idxOfCid(cid) { const k = Object.keys(G.humans).find(i => G.humans[i].cid === cid); return k === undefined ? -1 : +k; },
  onCmd(from, cmd) {
    const who = this.idxOfCid(from);
    if (who >= 0) { applyCommand(cmd, who); UI.afterTick(0); }
  },
  onLeft(cid) {
    const k = this.idxOfCid(cid);
    if (k < 0) return;
    G.humans[k].left = true;
    note('all', `${G.humans[k].name} покинул игру — страной «${M.entities[k].name}» теперь управляет ИИ`, 'warn');
    this.dirty = true;
  },

  // ---------- хост: исходящие ----------
  outMsg(to, kind, a, b) { if (this.mode === 'mp' && this.isHost) this.pending.push([to, kind, a, b]); },
  outMissile(m) { if (this.mode === 'mp' && this.isHost) this.newMissiles.push([m.owner, m.from, m.to, m.intercepted ? 1 : 0, Math.round(m.dur)]); },
  sendState() {
    const r3 = v => Math.round(v * 1000) / 1000, r2 = v => Math.round(v * 100) / 100;
    const s = { t: 'state', d: G.day, p: G.paused ? 1 : 0, sp: G.speed };
    s.a = G.armies.map(a => {
      const r = [a.id, a.owner, r3(a.lon), r3(a.lat), Math.round(a.str), Math.round(a.maxStr), r2(a.org),
        (a.retreating ? 1 : 0) | (a.target ? 2 : 0) | (a.sup === false ? 4 : 0), isHuman(a.owner) && a.path.length ? a.path.map(p => [r2(p[0]), r2(p[1])]) : 0, a.planId || 0];
      if (!this.sentNames.has(a.id)) { r.push(a.name); this.sentNames.add(a.id); }
      return r;
    });
    if (M.changed && M.changed.length) {
      const seen = new Set(), c = [];
      for (const i of M.changed) if (!seen.has(i)) { seen.add(i); c.push(i, M.owner[i], M.ctrl[i]); }
      s.c = c; M.changed = [];
    }
    s.e = {};
    for (const k of Object.keys(G.humans)) {
      const v = G.ent[k];
      s.e[k] = [r2(v.money), r2(v.gold), Math.round(v.manpower), v.factories, r3(v.income), r3(v.upkeep), r2(v.tension), v.faction, v.capCell, v.victoryShown ? 1 : 0,
        v.focus || 0, v.done, v.mod, v.overlord, r3(v.q), v.conference];
    }
    s.ai = [];
    G.ent.forEach((v, k) => {
      if (G.humans[k]) return;
      if (v.mobilized || v.capitulated || v.overlord != null || v.conference != null || v.focus)
        s.ai.push([k, Math.round(v.initialStr), v.mobilized ? 1 : 0, v.capitulated ? 1 : 0, v.overlord ?? -1, v.conference ?? -1, v.focus ? v.focus.id : 0, v.faction]);
    });
    s.hu = G.humans;
    s.b = G.buildings.map(b => [b.id, b.owner, b.type, r3(b.lon), r3(b.lat), b.progress, b.done ? 1 : 0, b.cd]);
    s.tr = G.training.map(t => [t.owner, t.size, t.days, t.total]);
    s.bt = G.battles;
    s.pl = G.plans.map(p => [p.id, p.owner, p.type, p.pts.map(q => [r2(q[0]), r2(q[1])]), p.armies]);
    if (this.newMissiles.length) { s.m = this.newMissiles; this.newMissiles = []; }
    if (this.pending.length) { s.msg = this.pending; this.pending = []; }
    if (this.warsDirty) { s.w = [...G.wars]; s.ww = G.worldWars; s.po = [...G.peaceOffers]; this.warsDirty = false; }
    this.send(s);
    this.lastSend = performance.now(); this.dirty = false;
  },

  // ---------- клиент: входящие ----------
  clientProg() {
    if (G.paused) return 1;
    return clamp((performance.now() - this.lastStateT) / this.stateInterval, 0, 1);
  },
  applyState(s) {
    const now = performance.now();
    const prog = this.clientProg();
    const old = new Map(G.armies.map(a => [a.id, a]));
    G.armies = s.a.map(r => {
      let a = old.get(r[0]);
      if (!a) a = { id: r[0], name: r[10] || 'Армия', plon: r[2], plat: r[3], lon: r[2], lat: r[3], home: [r[2], r[3]] };
      else { a.plon = a.plon + dLon(a.plon, a.lon) * prog; a.plat = a.plat + (a.lat - a.plat) * prog; }
      if (r[10]) a.name = r[10];
      a.owner = r[1]; a.lon = r[2]; a.lat = r[3]; a.str = r[4]; a.maxStr = r[5]; a.org = r[6];
      a.retreating = !!(r[7] & 1); a.target = (r[7] & 2) ? 1 : null; a.sup = !(r[7] & 4); a.path = r[8] || []; a.planId = r[9] || null;
      return a;
    });
    if (s.c) {
      const c = s.c;
      for (let k = 0; k < c.length; k += 3) { const i = c[k]; M.owner[i] = c[k + 1]; M.ctrl[i] = c[k + 2]; setOverlayPixel(i); }
      M.overlayDirty = true; M.frontsDirty = true;
    }
    G.humans = s.hu || G.humans;
    for (const k in s.e) {
      const v = G.ent[k], e = s.e[k];
      [v.money, v.gold, v.manpower, v.factories, v.income, v.upkeep, v.tension, v.faction, v.capCell] = e;
      v.victoryShown = !!e[9];
      v.focus = e[10] || null; v.done = e[11] || []; v.mod = e[12] || v.mod; v.overlord = e[13] ?? null; v.q = e[14] || v.q; v.conference = e[15] ?? null;
    }
    const sig0 = G.ent.map(v => v.overlord).join(',');
    G.ent.forEach((v, k) => { if (!s.e[k]) { v.capitulated = false; v.mobilized = false; v.overlord = null; v.conference = null; v.focus = null; } });
    for (const [k, str, mob, cap, ov, conf, fid, fac] of s.ai) {
      const v = G.ent[k];
      v.initialStr = str; v.mobilized = !!mob; v.capitulated = !!cap;
      v.overlord = ov >= 0 ? ov : null; v.conference = conf >= 0 ? conf : null;
      v.focus = fid ? { id: fid, p: 0, days: 1 } : null; v.faction = fac ?? v.faction;
    }
    if (G.ent.map(v => v.overlord).join(',') !== sig0) M.layerDirty = true;
    G.buildings = s.b.map(r => ({ id: r[0], owner: r[1], type: r[2], lon: r[3], lat: r[4], progress: r[5], done: !!r[6], cd: r[7], cell: cellOf(r[3], r[4]) }));
    G.training = s.tr.map(r => ({ owner: r[0], size: r[1], days: r[2], total: r[3] }));
    G.battles = s.bt || [];
    G.plans = (s.pl || []).map(r => ({ id: r[0], owner: r[1], type: r[2], pts: r[3], armies: r[4] }));
    if (s.w) { G.wars = new Set(s.w); G.worldWars = s.ww || []; G.peaceOffers = new Set(s.po || []); rebuildFoes(); }
    if (s.m) for (const [owner, from, to, ic, dur] of s.m) G.missiles.push({ owner, from, to, intercepted: !!ic, t0: now, dur });
    const newDay = s.d !== G.day;
    G.day = s.d; G.paused = !!s.p; G.speed = s.sp;
    if (s.msg) for (const [to, kind, a, b] of s.msg) {
      if (to !== G.me) continue;
      if (kind === 'log') UI.log(a, b); else if (kind === 'toast') UI.toast(a, b); else if (kind === 'event') UI.event(a);
      else if (kind === 'news') UI.news(a, !!b[0], !!b[1]);
    }
    if (G.me >= 0 && G.humans[G.me] && G.humans[G.me].defeated) G.over = true;
    recount();
    if (newDay) {
      const dt = now - this.lastStateT;
      if (dt > 30 && dt < 3000) this.stateInterval = this.stateInterval * 0.7 + dt * 0.3;
      this.lastStateT = now;
    }
    for (const id of [...G.selected]) if (!armyById(id)) G.selected.delete(id);
    UI.afterTick(newDay ? 1 : 0);
  },
};

try { NET.name = localStorage.getItem('fw_name') || ''; } catch (e) { /* ignore */ }
if (!NET.name) NET.name = 'Командир-' + Math.floor(100 + Math.random() * 900);

// Единая точка входа для действий игрока
function sendCommand(cmd) {
  if (NET.hostLike()) { applyCommand(cmd, G.me); UI.afterTick(0); }
  else NET.send({ t: 'cmd', cmd });
}
