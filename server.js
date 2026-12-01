// NEON NIGHT FIGHT 서버 (외부 라이브러리 없음, Node.js 16 이상)
// 실행: node server.js   ->  http://localhost:3000
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = +process.env.PORT || 3000;
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const CFG = path.join(__dirname, 'cfg.json');
const PUB = path.join(__dirname, 'public');

let db = {}; try { db = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (e) {}
let dirty = false;
let cfg = { notice: '', sale: 0, tm: 1, ev: '' };
function loadCfg() { try { Object.assign(cfg, JSON.parse(fs.readFileSync(CFG, 'utf8'))); } catch (e) {} }
loadCfg();
fs.watchFile(CFG, { interval: 2000 }, () => { loadCfg(); pushDoc('cfg/live'); });
setInterval(() => { if (dirty) { dirty = false; fs.writeFile(DATA, JSON.stringify(db), () => {}); } }, 5000);

const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.end('ok'); return; }
  let p = req.url.split('?')[0]; if (p === '/') p = '/index.html';
  const f = path.join(PUB, path.normalize(p));
  if (!f.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
  fs.readFile(f, (e, b) => {
    if (e) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(b);
  });
});

const clients = new Set(), rooms = new Map(), timers = {};
let idc = 0, qTimer = null;
const TOPICS = new Set(['shot', 'dmg', 'aoe', 'ko', 'slash', 'match']);
const okRoom = n => typeof n === 'string' && /^[\w-]{1,32}$/.test(n);

server.on('upgrade', (req, sock) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') { sock.destroy(); return; }
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  const c = { sock, id: 'p' + (++idc), uid: '', rooms: new Set(), pres: {}, subs: {}, buf: Buffer.alloc(0), n: 0, t: Date.now() };
  clients.add(c);
  sock.on('data', d => { c.buf = Buffer.concat([c.buf, d]); if (c.buf.length > 200000) { sock.destroy(); return; } parse(c); });
  sock.on('close', () => drop(c)); sock.on('error', () => drop(c));
});

function parse(c) {
  for (;;) {
    const b = c.buf; if (b.length < 2) return;
    const op = b[0] & 15, fin = b[0] & 128, masked = b[1] & 128; let len = b[1] & 127, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
    if (len > 65536) { c.sock.destroy(); return; }
    const need = off + (masked ? 4 : 0) + len; if (b.length < need) return;
    let payload = Buffer.from(b.slice(off + (masked ? 4 : 0), need));
    if (masked) { const m = b.slice(off, off + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
    c.buf = b.slice(need);
    if (op === 8) { c.sock.end(); return; }
    if (op === 9) { frame(c, payload, 10); continue; }
    if (op === 1 && fin) handle(c, payload.toString('utf8'));
  }
}
function frame(c, payload, op = 1) {
  const len = payload.length; let h;
  if (len < 126) h = Buffer.from([128 | op, len]);
  else if (len < 65536) { h = Buffer.alloc(4); h[0] = 128 | op; h[1] = 126; h.writeUInt16BE(len, 2); }
  else { h = Buffer.alloc(10); h[0] = 128 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); }
  try { c.sock.write(Buffer.concat([h, payload])); } catch (e) {}
}
const send = (c, o) => frame(c, Buffer.from(JSON.stringify(o)));

function peersPush(name) {
  if (timers[name]) return;
  timers[name] = setTimeout(() => {
    delete timers[name];
    const r = rooms.get(name); if (!r) return;
    const s = Buffer.from(JSON.stringify({ t: 'peers', room: name, list: [...r].map(x => ({ peer: x.id, presence: x.pres[name] || null })) }));
    r.forEach(x => frame(x, s));
  }, 50);
}
function leave(c, name) {
  const r = rooms.get(name); if (r) { r.delete(c); if (!r.size) rooms.delete(name); else peersPush(name); }
  c.rooms.delete(name); delete c.pres[name];
}
function drop(c) { if (!clients.has(c)) return; clients.delete(c); [...c.rooms].forEach(n => leave(c, n)); }

const mine = (c, p) => p === 'lb/' + c.uid || p === 'data/users/' + c.uid + '/save';
function docGet(p, c) {
  if (p === 'cfg/live') return cfg;
  if (/^lb\/[\w-]+$/.test(p) || mine(c, p)) return db[p];
  return undefined;
}
function pushDoc(p) {
  clients.forEach(c => Object.keys(c.subs).forEach(sid => {
    const s = c.subs[sid]; if (s.k === 'd' && s.path === p) { const d = docGet(p, c); send(c, { t: 'snap', sid, exists: d !== undefined, data: d }); }
  }));
}
function sendQ(c, sid) {
  const s = c.subs[sid]; if (!s) return;
  const dir = s.dir === 'asc' ? -1 : 1;
  const docs = Object.keys(db).filter(k => /^lb\/[\w-]+$/.test(k)).map(k => ({ id: k.slice(3), data: db[k] }))
    .sort((a, b) => dir * ((+b.data[s.order] || 0) - (+a.data[s.order] || 0))).slice(0, s.limit);
  send(c, { t: 'snap', sid, docs });
}
function pushQ() {
  if (qTimer) return;
  qTimer = setTimeout(() => { qTimer = null; clients.forEach(c => Object.keys(c.subs).forEach(sid => { if (c.subs[sid].k === 'q') sendQ(c, sid); })); }, 800);
}

function handle(c, txt) {
  let m; try { m = JSON.parse(txt); } catch (e) { return; }
  if (!m || typeof m !== 'object') return;
  const now = Date.now(); if (now - c.t > 1000) { c.t = now; c.n = 0; } if (++c.n > 400) return;
  if (m.t === 'hello') { if (typeof m.uid === 'string' && /^[\w-]{6,48}$/.test(m.uid)) c.uid = m.uid; send(c, { t: 'hello', id: c.id }); return; }
  if (!c.uid) return;
  if (m.t === 'join' && okRoom(m.room)) {
    let r = rooms.get(m.room); if (!r) { r = new Set(); rooms.set(m.room, r); }
    if (r.size >= 24 && !r.has(c)) return;
    if (c.rooms.size >= 3 && !c.rooms.has(m.room)) return;
    r.add(c); c.rooms.add(m.room); peersPush(m.room); return;
  }
  if (m.t === 'leave' && c.rooms.has(m.room)) { leave(c, m.room); return; }
  if (m.t === 'emit' && c.rooms.has(m.room) && TOPICS.has(m.topic)) {
    const s = JSON.stringify({ t: 'msg', room: m.room, topic: m.topic, data: m.data, peer: c.id }); if (s.length > 8000) return;
    const buf = Buffer.from(s); rooms.get(m.room).forEach(x => frame(x, buf)); return;
  }
  if (m.t === 'pres' && c.rooms.has(m.room)) {
    const s = JSON.stringify(m.p || {}); if (s.length > 1000) return;
    c.pres[m.room] = JSON.parse(s); peersPush(m.room); return;
  }
  if (m.t === 'dget' && typeof m.path === 'string') { const d = docGet(m.path, c); send(c, { t: 'dget', rid: m.rid, exists: d !== undefined, data: d }); return; }
  if (m.t === 'dset' && typeof m.path === 'string' && mine(c, m.path)) {
    const s = JSON.stringify(m.data || {}); if (s.length > 30000) return;
    db[m.path] = JSON.parse(s); dirty = true; pushDoc(m.path); if (m.path.startsWith('lb/')) pushQ(); return;
  }
  if (m.t === 'dsub' && typeof m.sid === 'string' && typeof m.path === 'string') {
    c.subs[m.sid] = { k: 'd', path: m.path }; const d = docGet(m.path, c); send(c, { t: 'snap', sid: m.sid, exists: d !== undefined, data: d }); return;
  }
  if (m.t === 'qsub' && typeof m.sid === 'string' && m.col === 'lb') {
    c.subs[m.sid] = { k: 'q', order: String(m.order || 'tr').slice(0, 10), dir: m.dir === 'asc' ? 'asc' : 'desc', limit: Math.min(50, Math.max(1, +m.limit || 20)) };
    sendQ(c, m.sid); return;
  }
  if (m.t === 'unsub') delete c.subs[m.sid];
}

server.listen(PORT, () => console.log('NEON NIGHT FIGHT 서버 실행 중: http://localhost:' + PORT));
