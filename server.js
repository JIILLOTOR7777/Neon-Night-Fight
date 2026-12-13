const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling'],
  perMessageDeflate: false,
  httpCompression: false,
  pingInterval: 15000,
  pingTimeout: 25000
});

app.use(express.static('public', { extensions: ['html'] }));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'NEON NIGHT FIGHT' }));

const presence = new Map();
const waiting = new Map();
const MATCH_ROOM = 'matchmaking';
const MAX_PLAYERS = 6;
const WAIT_MS = 20000;

function roomState(room) {
  const ids = [...(io.sockets.adapter.rooms.get(room) || [])];
  return ids.map(id => ({
    peer: id,
    kind: 'viewer',
    sameTab: false,
    presence: presence.get(id + ':' + room) || {}
  }));
}
function publishState(room) {
  io.to(room).emit('room:state', { room, peers: roomState(room) });
}
function removeFromQueue(socketId) {
  waiting.delete(socketId);
}
function matchPlayers(players, forcedByTimeout = false) {
  if (!players.length) return;
  const room = 'a' + crypto.randomBytes(7).toString('hex');
  const ids = players.map(p => p.id);
  const bots = Math.max(0, MAX_PLAYERS - players.length);
  const packet = {
    room,
    m: ids,
    humans: players.length,
    bots,
    maxPlayers: MAX_PLAYERS,
    reason: forcedByTimeout ? 'timeout' : 'full'
  };
  for (const player of players) {
    waiting.delete(player.id);
    const s = io.sockets.sockets.get(player.id);
    if (s) s.emit('room:event', { room: MATCH_ROOM, event: 'match', data: packet, peer: 'server' });
  }
}
function processQueue() {
  // Start immediately only when all six human slots are filled.
  // Otherwise, the oldest queued player starts after 20 seconds and
  // the remaining slots are filled with AI by the game client.
  while (waiting.size) {
    const queue = [...waiting.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    const oldest = queue[0];
    const full = queue.length >= MAX_PLAYERS;
    const timedOut = Date.now() - oldest.joinedAt >= WAIT_MS;
    if (!full && !timedOut) break;
    matchPlayers(queue.slice(0, MAX_PLAYERS), !full);
  }
}
const queueTimer = setInterval(processQueue, 250);
if (queueTimer.unref) queueTimer.unref();

io.on('connection', socket => {
  socket.on('room:join', async ({ room } = {}, ack = () => {}) => {
    if (typeof room !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(room)) return ack({ ok: false });
    await socket.join(room);
    presence.set(socket.id + ':' + room, {});
    if (room === MATCH_ROOM && !waiting.has(socket.id)) {
      waiting.set(socket.id, { id: socket.id, joinedAt: Date.now() });
    }
    ack({ ok: true, peer: socket.id, peers: roomState(room) });
    publishState(room);
    processQueue();
  });

  socket.on('room:presence', ({room, data} = {}) => {
    if (!socket.rooms.has(room) || !data || typeof data !== 'object') return;
    const safe = {};
    for (const k of ['q','nm','ing','x','y','a','hp','dm','id','sk']) {
      const v = data[k];
      if (typeof v === 'string') safe[k] = v.slice(0, 32);
      else if (typeof v === 'number' || typeof v === 'boolean') safe[k] = v;
    }
    presence.set(socket.id + ':' + room, safe);
    publishState(room);
  });

  socket.on('room:emit', ({ room, event, data } = {}) => {
    if (!socket.rooms.has(room) || typeof event !== 'string' || !/^(match|shot|dmg|aoe|slash|ko)$/.test(event)) return;
    // Match creation is server-authoritative; clients cannot create or spoof matches.
    if (room === MATCH_ROOM && event === 'match') return;
    const safeData = data && typeof data === 'object' ? data : {};
    socket.to(room).emit('room:event', { room, event, data: safeData, peer: socket.id });
    socket.emit('room:event', { room, event, data: safeData, peer: socket.id });
  });

  socket.on('room:leave', async ({ room } = {}, ack = () => {}) => {
    if (typeof room !== 'string') return ack({ ok: false });
    if (room === MATCH_ROOM) removeFromQueue(socket.id);
    await socket.leave(room);
    presence.delete(socket.id + ':' + room);
    publishState(room);
    ack({ ok: true });
  });

  socket.on('disconnecting', () => {
    removeFromQueue(socket.id);
    for (const room of socket.rooms) {
      if (room === socket.id) continue;
      presence.delete(socket.id + ':' + room);
      setTimeout(() => publishState(room), 0);
    }
  });
});

const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log(`NEON NIGHT FIGHT listening on ${port}`));
