(() => {
  if (typeof io !== 'function') {
    console.error('Socket.IO client failed to load');
    return;
  }
  const socket = io({ transports: ['polling', 'websocket'], tryAllTransports: true, reconnection: true, timeout: 20000 });
  const rooms = new Map();

  class OnlineRoom {
    constructor(name, peer, initialPeers) {
      this.name = name;
      this.peer = peer;
      this.state = initialPeers || [];
      this.peerCallbacks = new Set();
      socket.on('room:state', packet => {
        if (packet.room !== this.name) return;
        this.state = packet.peers || [];
        this.peerCallbacks.forEach(fn => fn());
      });
    }
    on(event, callback) {
      socket.on('room:event', packet => {
        if (packet.room !== this.name || packet.event !== event) return;
        callback({ data: packet.data || {}, peer: packet.peer, isMe: packet.peer === socket.id });
      });
      return this;
    }
    onPeers(callback) {
      this.peerCallbacks.add(callback);
      callback();
      return this;
    }
    peers() {
      const others = this.state.map(p => ({ ...p, sameTab: p.peer === socket.id, isMe: p.peer === socket.id }));
      if (!others.some(p => p.peer === socket.id)) {
        others.push({ peer: socket.id || this.peer, kind: 'viewer', sameTab: true, isMe: true, presence: {} });
      }
      return others;
    }
    presence(data) {
      socket.emit('room:presence', { room: this.name, data });
      return Promise.resolve();
    }
    emit(event, data) {
      return new Promise(resolve => {
        socket.emit('room:emit', { room: this.name, event, data });
        resolve();
      });
    }
    leave() {
      return new Promise(resolve => {
        socket.emit('room:leave', { room: this.name }, () => resolve());
        rooms.delete(this.name);
      });
    }
  }

  window.nnfOnline = {
    use: async kind => {
      if (kind !== 'room') throw new Error('Unsupported service');
      return {
        join: async name => {
          if (!socket.connected) {
            await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('Connection timeout')), 8000);
              socket.once('connect', () => { clearTimeout(timer); resolve(); });
              socket.once('connect_error', err => { clearTimeout(timer); reject(err); });
            });
          }
          const result = await new Promise((resolve, reject) => {
            socket.emit('room:join', { room: name }, response => {
              if (response && response.ok) resolve(response);
              else reject(new Error('Could not join room'));
            });
          });
          const room = new OnlineRoom(name, result.peer, result.peers);
          rooms.set(name, room);
          return room;
        }
      };
    }
  };
})();
