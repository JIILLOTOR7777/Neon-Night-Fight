(() => {
  // The server exposes a small native-WebSocket room protocol at "/".
  // Keep the game-facing nnfOnline API stable for matchmaking and combat sync.
  const rooms = new Map();
  const listeners = new Map();
  let ws = null, connecting = null, peerId = null, retry = 500;
  let intentionalClose = false;

  const url = () => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/';
  const send = packet => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(packet));
    else throw new Error('Online connection is not ready');
  };
  const notify = (name, packet) => {
    const set = listeners.get(name);
    if (set) set.forEach(fn => { try { fn(packet); } catch (e) { console.error(e); } });
  };

  function handle(packet) {
    if (!packet || typeof packet.t !== 'string') return;
    if (packet.t === 'hello') { peerId = packet.id; retry = 500; notify('connected', packet); return; }
    if (packet.t === 'peers') {
      const room = rooms.get(packet.room);
      if (!room) return;
      room.state = Array.isArray(packet.list) ? packet.list : [];
      room.peerCallbacks.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
      if (room.joinResolve) { room.joinResolve(room); room.joinResolve = null; room.joinReject = null; }
      return;
    }
    if (packet.t === 'msg') {
      const room = rooms.get(packet.room);
      if (!room) return;
      const message = { data: packet.data || {}, peer: packet.peer, isMe: packet.peer === peerId };
      const set = room.events.get(packet.topic);
      if (set) set.forEach(fn => { try { fn(message); } catch (e) { console.error(e); } });
    }
  }

  function reconnect() {
    if (intentionalClose || connecting || (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING))) return connecting || Promise.resolve();
    connecting = new Promise((resolve, reject) => {
      let settled = false;
      try {
        ws = new WebSocket(url());
        const timer = setTimeout(() => {
          if (!settled) { settled = true; try { ws.close(); } catch (_) {} reject(new Error('Connection timeout')); }
        }, 9000);
        ws.onopen = () => { try { ws.send(JSON.stringify({ t: 'hello', uid: (window.NNF_UID || '') })); } catch (_) {} };
        ws.onmessage = ev => {
          let packet; try { packet = JSON.parse(ev.data); } catch (_) { return; }
          handle(packet);
          if (packet.t === 'hello' && !settled) {
            settled = true; clearTimeout(timer);
            rooms.forEach((room, name) => { try { ws.send(JSON.stringify({ t: 'join', room: name })); } catch (_) {} });
            resolve();
          }
        };
        ws.onerror = () => {
          if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Online connection failed')); }
        };
        ws.onclose = () => {
          if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Online connection closed')); }
          ws = null; connecting = null; peerId = null;
          rooms.forEach(room => { room.state = []; room.peerCallbacks.forEach(fn => { try { fn(); } catch (_) {} }); });
          if (!intentionalClose) {
            const wait = retry; retry = Math.min(8000, retry * 2);
            setTimeout(() => {
              reconnect().then(() => {
                rooms.forEach((room, name) => {
                  if (!room.joinResolve) {
                    room.joinResolve = null;
                    try { send({ t: 'join', room: name }); } catch (_) {}
                  }
                });
              }).catch(() => {});
            }, wait);
          }
        };
      } catch (e) { settled = true; reject(e); }
    }).finally(() => { connecting = null; });
    return connecting;
  }

  class OnlineRoom {
    constructor(name) {
      this.name = name;
      this.state = [];
      this.events = new Map();
      this.peerCallbacks = new Set();
      this.joinResolve = null;
      this.joinReject = null;
    }
    on(event, callback) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event).add(callback);
      return this;
    }
    onPeers(callback) { this.peerCallbacks.add(callback); callback(); return this; }
    peers() {
      const list = this.state.map(p => ({
        ...p, kind: 'viewer', sameTab: p.peer === peerId, isMe: p.peer === peerId
      }));
      if (peerId && !list.some(p => p.peer === peerId)) list.push({ peer: peerId, kind: 'viewer', sameTab: true, isMe: true, presence: {} });
      return list;
    }
    presence(data) {
      try { send({ t: 'pres', room: this.name, p: data || {} }); return Promise.resolve(); }
      catch (e) { return Promise.reject(e); }
    }
    emit(event, data) {
      try { send({ t: 'emit', room: this.name, topic: event, data: data || {} }); return Promise.resolve(); }
      catch (e) { return Promise.reject(e); }
    }
    leave() {
      try { if (ws && ws.readyState === WebSocket.OPEN) send({ t: 'leave', room: this.name }); } catch (_) {}
      rooms.delete(this.name);
      return Promise.resolve();
    }
  }

  window.nnfOnline = {
    use: async kind => {
      if (kind !== 'room') throw new Error('Unsupported service');
      await reconnect();
      return {
        join: async name => {
          name = String(name || 'arena1');
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(name)) throw new Error('Invalid room name');
          const existing = rooms.get(name);
          if (existing) return existing;
          const room = new OnlineRoom(name);
          rooms.set(name, room);
          const ready = new Promise((resolve, reject) => { room.joinResolve = resolve; room.joinReject = reject; });
          try { send({ t: 'join', room: name }); }
          catch (e) { rooms.delete(name); throw e; }
          const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Room join timeout')), 7000));
          try { await Promise.race([ready, timeout]); return room; }
          catch (e) { rooms.delete(name); throw e; }
        }
      };
    }
  };
  window.addEventListener('beforeunload', () => {
    intentionalClose = true;
    try { if (ws) ws.close(); } catch (_) {}
  });
})();