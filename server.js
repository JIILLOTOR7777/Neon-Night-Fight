const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling'],
  pingInterval: 10000,
  pingTimeout: 20000
});

app.use(express.static('public', { extensions: ['html'] }));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'NEON NIGHT FIGHT' }));

const presence = new Map();
function roomState(room) {
  const ids = [...(io.sockets.adapter.rooms.get(room) || [])];
  return ids.map(id => ({
    peer: id, kind: 'viewer', sameTab: false,
    presence: presence.get(id + ':' + room) || {}
  }));
}
function publishState(room) {
  io.to(room).emit('room:state', { room, peers: roomState(room) });
}

io.on('connection', socket => {
  socket.on('room:join', async ({ room }, ack = () => {}) => {
    if (typeof room !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(room)) return ack({ ok: false });
    await socket.join(room);
    presence.set(socket.id + ':' + room, {});
    ack({ ok: true, peer: socket.id, peers: roomState(room) });
    publishState(room);
  });

  socket.on('room:presence', ({ room, data } = {}) => {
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
    socket.to(room).emit('room:event', { room, event, data, peer: socket.id });
    socket.emit('room:event', { room, event, data, peer: socket.id });
  });

  socket.on('room:leave', async ({ room } = {}, ack = () => {}) => {
    if (typeof room !== 'string') return ack({ ok: false });
    await socket.leave(room);
    presence.delete(socket.id + ':' + room);
    publishState(room);
    ack({ ok: true });
  });

  socket.on('disconnecting', () => {
    for (const room of socket.rooms) {
      if (room === socket.id) continue;
      presence.delete(socket.id + ':' + room);
      setTimeout(() => publishState(room), 0);
    }
  });
});

const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log(`NEON NIGHT FIGHT listening on ${port}`));
