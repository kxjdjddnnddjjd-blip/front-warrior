// =====================================================================
//  FRONT WARRIOR — сервер мультиплеера
//  Раздаёт файлы игры и держит комнаты через WebSocket.
//  Симуляцию считает браузер хоста; сервер только пересылает сообщения.
//  Запуск: npm install && npm start   (порт: переменная PORT, по умолчанию 8138)
// =====================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8138;
const ROOT = __dirname;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent((req.url || '/').split('?')[0]); } catch { p = '/'; }
  if (p === '/') p = '/index.html';
  if (p === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (!(p === '/index.html' || p.startsWith('/js/') || p.startsWith('/css/'))) { res.writeHead(404); return res.end('Not found'); }
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 * 1024 });
const clients = new Map(); // id -> { ws, name, room, alive }
const rooms = new Map();   // id -> { id, name, host, players: Map(id -> {name, country}), opts, started }
let seq = 1;

function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); }
function sendTo(id, obj) { const c = clients.get(id); if (c) send(c.ws, obj); }
function roomInfo(r) {
  return {
    id: r.id, name: r.name, host: r.host, started: r.started, opts: r.opts,
    players: [...r.players].map(([id, p]) => ({ id, name: p.name, country: p.country })),
  };
}
function roomsList() {
  return [...rooms.values()].map(r => ({
    id: r.id, name: r.name, hostName: (clients.get(r.host) || {}).name || '?', players: r.players.size, started: r.started,
  }));
}
function broadcastRooms() {
  const msg = JSON.stringify({ t: 'rooms', rooms: roomsList() });
  for (const c of clients.values()) if (!c.room) send(c.ws, msg);
}
function broadcastRoom(r) {
  const msg = JSON.stringify({ t: 'room', room: roomInfo(r) });
  for (const id of r.players.keys()) sendTo(id, msg);
}
function leaveRoom(id) {
  const c = clients.get(id);
  if (!c || !c.room) return;
  const r = rooms.get(c.room);
  c.room = null;
  if (!r) return;
  r.players.delete(id);
  if (r.host === id) {
    for (const pid of r.players.keys()) {
      const pc = clients.get(pid);
      if (pc) { pc.room = null; send(pc.ws, { t: 'closed', reason: 'Хост покинул комнату' }); }
    }
    rooms.delete(r.id);
  } else {
    if (r.started) sendTo(r.host, { t: 'left', id });
    broadcastRoom(r);
  }
  broadcastRooms();
}

wss.on('connection', ws => {
  const id = 'c' + (seq++);
  const c = { ws, name: 'Игрок', room: null, alive: true };
  clients.set(id, c);
  send(ws, { t: 'welcome', id });
  send(ws, { t: 'rooms', rooms: roomsList() });
  ws.on('pong', () => { c.alive = true; });

  ws.on('message', raw => {
    const txt = raw.toString();
    let m;
    try { m = JSON.parse(txt); } catch { return; }
    const r = c.room ? rooms.get(c.room) : null;
    switch (m.t) {
      case 'hello':
        c.name = String(m.name || 'Игрок').slice(0, 24);
        if (r) { r.players.get(id).name = c.name; broadcastRoom(r); if (r.host === id) broadcastRooms(); }
        break;
      case 'list': send(ws, { t: 'rooms', rooms: roomsList() }); break;
      case 'create': {
        if (c.room) leaveRoom(id);
        const rid = 'R' + (seq++);
        const room = {
          id: rid, name: String(m.name || `Комната ${c.name}`).slice(0, 40), host: id,
          players: new Map([[id, { name: c.name, country: null }]]),
          opts: { difficulty: 1, alliances: true, conflicts: true, living: true }, started: false,
        };
        rooms.set(rid, room); c.room = rid;
        broadcastRoom(room); broadcastRooms();
        break;
      }
      case 'join': {
        const room = rooms.get(m.id);
        if (!room) return send(ws, { t: 'error', msg: 'Комната не найдена' });
        if (room.started) return send(ws, { t: 'error', msg: 'Игра в этой комнате уже идёт' });
        if (room.players.size >= 8) return send(ws, { t: 'error', msg: 'Комната заполнена (макс. 8)' });
        if (c.room) leaveRoom(id);
        room.players.set(id, { name: c.name, country: null });
        c.room = room.id;
        broadcastRoom(room); broadcastRooms();
        break;
      }
      case 'leave': leaveRoom(id); send(ws, { t: 'rooms', rooms: roomsList() }); break;
      case 'pick': {
        if (!r || r.started) return;
        const country = m.country ? String(m.country) : null;
        if (country && [...r.players].some(([pid, p]) => pid !== id && p.country === country)) return send(ws, { t: 'error', msg: 'Эту страну уже выбрал другой игрок' });
        r.players.get(id).country = country;
        broadcastRoom(r);
        break;
      }
      case 'opts':
        if (r && r.host === id && !r.started && m.opts) {
          r.opts = { difficulty: Math.max(0, Math.min(2, +m.opts.difficulty || 0)), alliances: !!m.opts.alliances, conflicts: !!m.opts.conflicts, living: m.opts.living !== false };
          broadcastRoom(r);
        }
        break;
      case 'start': {
        if (!r || r.host !== id || r.started) return;
        if ([...r.players.values()].some(p => !p.country)) return send(ws, { t: 'error', msg: 'Не все игроки выбрали страну' });
        r.started = true;
        const msg = JSON.stringify({ t: 'start', room: roomInfo(r) });
        for (const pid of r.players.keys()) sendTo(pid, msg);
        broadcastRooms();
        break;
      }
      // ----- игра -----
      case 'cmd':
        if (r && r.started && r.host !== id) sendTo(r.host, { t: 'cmd', from: id, cmd: m.cmd });
        break;
      case 'state':
      case 'snap':
        if (r && r.host === id) {
          for (const pid of r.players.keys()) if (pid !== id && (!m.to || m.to === pid)) sendTo(pid, txt);
        }
        break;
      case 'chat':
        if (r) {
          const out = JSON.stringify({ t: 'chat', name: c.name, text: String(m.text || '').slice(0, 200) });
          for (const pid of r.players.keys()) sendTo(pid, out);
        }
        break;
    }
  });

  ws.on('close', () => { leaveRoom(id); clients.delete(id); });
  ws.on('error', () => {});
});

// поддержание соединений (Render закрывает «молчащие» сокеты)
setInterval(() => {
  for (const c of clients.values()) {
    if (!c.alive) { c.ws.terminate(); continue; }
    c.alive = false;
    try { c.ws.ping(); } catch { /* ignore */ }
  }
}, 25000);

server.listen(PORT, () => console.log(`Front Warrior: http://localhost:${PORT}`));
