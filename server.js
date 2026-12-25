const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { WebSocketServer, WebSocket } = require('ws');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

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
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const docs = new Map();
const clients = new Set();
const rooms = new Map();
const docSubs = new Map();
const docSubIds = new Map();
const querySubs = new Map();
const STORE_FILE = path.join(__dirname, 'data-store.json');

try {
  const saved = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  if (saved && typeof saved === 'object') Object.entries(saved).forEach(([k, v]) => docs.set(k, v));
} catch (_) {}

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    fs.promises.writeFile(STORE_FILE, JSON.stringify(Object.fromEntries(docs)), 'utf8')
      .catch(err => console.error('Could not persist game data:', err.message));
  }, 250);
  if (persistTimer.unref) persistTimer.unref();
}


app.get('/', (req, res, next) => {
  fs.readFile(path.join(__dirname, 'public', 'index.html'), 'utf8', (err, source) => {
    if (err) return next(err);
    let html = source;
    const patch = (from, to) => {
      if (html.includes(from)) html = html.replace(from, to);
      else console.warn('[NNF patch] source fragment not found:', from.slice(0, 90));
    };
    patch('const xbtn=document.createElement(\'button\');', "const xbtn=document.createElement('button');xbtn.id='xmasQuickBtn';");
    patch("const xbtn=document.createElement('button');xbtn.id='xmasQuickBtn';", "const xbtn=document.createElement('button');xbtn.id='xmasQuickBtn';");
    patch("function start0(m){FRIENDLY=0;", "function start0(m){document.body.classList.add('in-battle');FRIENDLY=0;");
    patch("function play(){if(BOT_ONLY){start0(mdsel);say('봇 전용 연습 시작')}else queue()}", "function play(){if(BOT_ONLY){start0(mdsel);showVS();say('봇 전용 연습 시작')}else queue()}");
    patch("st='play';endT=0;\nif(aiFallback", "st='play';endT=0;document.body.classList.add('in-battle');\nif(aiFallback");
    patch("$('#menu').classList.add('hide');$('#mm').classList.add('hide');$('#lv').classList.remove('hide');syncPeers();", "$('#menu').classList.add('hide');$('#mm').classList.add('hide');$('#lv').classList.add('hide');showVS();syncPeers();");
    patch("st='end';say(", "st='end';document.body.classList.remove('in-battle');say(");
    patch("st='menu';$('#lv').classList.add('hide');$('#menu').classList.remove('hide')", "st='menu';document.body.classList.remove('in-battle');$('#lv').classList.add('hide');$('#menu').classList.remove('hide')");
    patch("if(e===P)say('death');e.rs=120;", "if(e===P){P.deaths=(P.deaths||0)+1;say('death')}e.rs=120;");
    patch("if(P.hp<=0&&!P.vdt){P.vdt=1;say('death');klog(P,P.lk)}", "if(P.hp<=0&&!P.vdt){P.vdt=1;P.deaths=(P.deaths||0)+1;say('death');klog(P,P.lk)}");
    patch("ch:0,T0:skT(b,bot)", "ch:0,damage:0,deaths:0,T0:skT(b,bot)");
    patch("e.hp-=d;e.lk=b.o;", "e.hp-=d;e.lk=b.o;if(b.o===P)P.damage=(P.damage||0)+d;");
    patch("o.hp-=d;o.lk=e;if(fx==='slow')", "o.hp-=d;o.lk=e;if(e===P)P.damage=(P.damage||0)+d;if(fx==='slow')");
    patch("if(d.k&&d.k===myp())P.ch=Math.min(100,P.ch+Math.min(1800,Math.max(0,+d.d||0))/28)", "if(d.k&&d.k===myp()){P.ch=Math.min(100,P.ch+Math.min(1800,Math.max(0,+d.d||0))/28);P.damage=(P.damage||0)+Math.max(0,+d.d||0)}");
    patch("if(!respT){respT=150;say('death');emit('ko'", "if(!respT){respT=150;P.deaths=(P.deaths||0)+1;say('death');emit('ko'");
    patch("o.hp-=d;o.lk=e;if(e.b.ls)", "o.hp-=d;o.lk=e;if(e===P)P.damage=(P.damage||0)+d;if(e.b.ls)");
    patch("ents.forEach(e=>{if(e!==P&&e.hp<=0&&!e.kd){e.kd=1;klog(e,e.lk);if(e.lk===P)say('kill')}});", "ents.forEach(e=>{if(e!==P&&e.hp<=0&&!e.kd){e.kd=1;klog(e,e.lk);if(e.lk===P){P.k=(P.k||0)+1;say('kill')}}});");
    patch("kills++;say('kill')", "kills++;P.k=(P.k||0)+1;say('kill')");
    patch("o.hp-=d;o.lk=e;e.ch=", "o.hp-=d;o.lk=e;if(e===P)P.damage=(P.damage||0)+d;e.ch=");
    patch("$('#td').textContent='트로피 '+(d>0?'+':'')+d;", "$('#td').textContent='트로피 '+(d>0?'+':'')+d+'  ·  처치 '+(P.k||kills||0)+'  ·  데스 '+(P.deaths||0)+'  ·  피해량 '+Math.round(P.damage||0);");
    patch("$('#lv').onclick=()=>{ON=0;", "$('#lv').onclick=()=>{document.body.classList.remove('in-battle');ON=0;");
    const css = '<style>body.in-battle #lv,body.in-battle #xmasQuickBtn{display:none!important}body.in-battle #vs{z-index:20}#nnfShopQuick{position:fixed;left:12px;top:64px;z-index:4;padding:8px 14px;font-size:15px;border:2px solid #18f0ff;background:#071a2b;color:#fff;box-shadow:0 0 18px #18f0ff66}body.in-battle #nnfShopQuick{display:none!important}</style>';
    html = html.replace('</head>', css + '</head>');
    const quick = '<script>(()=>{const b=document.createElement("button");b.id="nnfShopQuick";b.textContent="🛍 상점";document.body.appendChild(b);b.addEventListener("click",()=>{try{openSp()}catch(e){const n=document.querySelector("#nav span");if(n)n.click()}});})();</script>';
    html = html.replace('</body>', quick + '</body>');
    res.set('Cache-Control', 'no-store');
    res.type('html').send(html);
  });
});

app.use(express.static('public', { extensions: ['html'] }));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'NEON NIGHT FIGHT' }));
app.use('/api', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '16kb' }));

app.post('/api/leaderboard', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const id = String(body.id || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return res.status(400).json({ ok: false });
  const number = (v, max = 100000000) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  const data = {
    nm: cleanNick(body.nm || '?'),
    av: String(body.av || 'ruby').slice(0, 24),
    tr: number(body.tr),
    g: number(body.g),
    w: number(body.w),
    bt: number(body.bt),
    br: Math.max(1, Math.min(7, number(body.br, 7) || 7)),
    n: number(body.n, 500),
    ti: String(body.ti || '').slice(0, 24)
  };
  if (data.nm.length < 2) return res.status(400).json({ ok:false, error:'invalid_nickname' });
  if (nicknameOwner(data.nm, id)) return res.status(409).json({ ok:false, error:'nickname_taken' });
  docs.set('lb/' + id, data);
  persist();
  for (const [subWs, sub] of querySubs) {
    if (sub.col === 'lb') sendQuery(subWs, sub);
  }
  res.json({ ok: true });
});


function socialId(v) { return typeof v === 'string' && /^[a-zA-Z0-9_-]{6,100}$/.test(v); }
function cleanNick(v) { return String(v || '').normalize('NFKC').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 10); }
function nicknameOwner(name, exceptId = '') {
  const key = cleanNick(name).toLocaleLowerCase('ko-KR');
  if (!key) return null;
  for (const [path, data] of docs) {
    if (!path.startsWith('lb/')) continue;
    const id = path.slice(3);
    if (id !== exceptId && cleanNick(data && data.nm).toLocaleLowerCase('ko-KR') === key) return id;
  }
  return null;
}
app.get('/api/players/search', (req, res) => {
  const q = cleanNick(req.query.q || '').toLocaleLowerCase('ko-KR');
  if (q.length < 1) return res.json({ ok: true, players: [] });
  const players = queryDocs('lb', 'tr', 'desc', 5000)
    .filter(p => cleanNick(p.data.nm).toLocaleLowerCase('ko-KR').includes(q))
    .slice(0, 20)
    .map(p => ({ id: p.id, nm: cleanNick(p.data.nm), av: p.data.av || 'ruby', tr: Number(p.data.tr) || 0 }));
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, players });
});
app.post('/api/nickname/check', (req, res) => {
  const id = String(req.body?.id || '');
  const name = cleanNick(req.body?.name || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || name.length < 2) return res.status(400).json({ ok:false, error:'invalid_nickname' });
  const owner = nicknameOwner(name, id);
  res.json({ ok: true, available: !owner, name });
});
function socialKey(id) { return 'social/' + id; }
function socialData(id) {
  const d = docs.get(socialKey(id));
  return d && typeof d === 'object' ? d : { name: '플레이어', friends: [], incoming: [], outgoing: [], invites: [] };
}
function saveSocial(id, data) { docs.set(socialKey(id), data); persist(); }
app.get('/api/social/:id', (req, res) => {
  const id = String(req.params.id || '');
  if (!socialId(id)) return res.status(400).json({ ok:false, error:'invalid_id' });
  const d = socialData(id);
  res.set('Cache-Control','no-store');
  res.json({ ok:true, id, name:d.name, friends:d.friends, incoming:d.incoming, outgoing:d.outgoing, invites:d.invites });
});
app.post('/api/social/request', (req, res) => {
  const from = String(req.body?.from || ''), to = String(req.body?.to || '');
  const player = docs.get('lb/' + to);
  if (!player) return res.status(404).json({ok:false,error:'player_not_found'});
  const name = cleanNick(req.body?.name || player.nm) || '플레이어';
  if (!socialId(from) || !socialId(to) || from === to) return res.status(400).json({ok:false,error:'invalid_id'});
  const a=socialData(from), b=socialData(to);
  if (a.friends.includes(to)) return res.status(409).json({ok:false,error:'already_friends'});
  if (b.incoming.some(x=>x.id===from) || a.outgoing.includes(to)) return res.status(409).json({ok:false,error:'already_sent'});
  b.incoming.push({id:from,name}); a.outgoing.push(to);
  saveSocial(from,a); saveSocial(to,b);
  res.json({ok:true});
});
app.post('/api/social/respond', (req, res) => {
  const id=String(req.body?.id||''), other=String(req.body?.other||'');
  const accept=!!req.body?.accept;
  if (!socialId(id)||!socialId(other)) return res.status(400).json({ok:false});
  const a=socialData(id), b=socialData(other);
  const idx=a.incoming.findIndex(x=>x.id===other);
  if(idx<0) return res.status(404).json({ok:false,error:'request_not_found'});
  a.incoming.splice(idx,1); a.outgoing=a.outgoing.filter(x=>x!==other); b.outgoing=b.outgoing.filter(x=>x!==id);
  if(accept){ if(!a.friends.includes(other))a.friends.push(other); if(!b.friends.includes(id))b.friends.push(id); }
  saveSocial(id,a); saveSocial(other,b); res.json({ok:true});
});
app.post('/api/social/invite', (req,res)=>{
  const from=String(req.body?.from||''), to=String(req.body?.to||'');
  if(!socialId(from)||!socialId(to)||from===to) return res.status(400).json({ok:false});
  const a=socialData(from), b=socialData(to);
  if(!a.friends.includes(to)) return res.status(403).json({ok:false,error:'not_friends'});
  const room='FRIEND'+crypto.randomBytes(5).toString('hex').toUpperCase();
  b.invites=b.invites.filter(x=>x.from!==from);
  b.invites.push({from,name:String(req.body?.name||'친구').slice(0,16),room:String(req.body?.room||room).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80)||room,team:Math.max(0,Math.min(1,Number(req.body?.team)||0)),at:Date.now()});
  saveSocial(to,b); res.json({ok:true,room});
});
app.post('/api/social/invite/respond',(req,res)=>{
  const id=String(req.body?.id||''), from=String(req.body?.from||'');
  if(!socialId(id)||!socialId(from)) return res.status(400).json({ok:false});
  const d=socialData(id), i=d.invites.findIndex(x=>x.from===from);
  if(i<0) return res.status(404).json({ok:false});
  const inv=d.invites.splice(i,1)[0]; saveSocial(id,d);
  res.json({ok:true,room:inv.room,team:Math.max(0,Math.min(1,Number(inv.team)||0))});
});

function send(ws, packet) {
  if (ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(packet)); } catch (_) {}
  }
}
function safePath(value) {
  return typeof value === 'string' && value.length <= 240 &&
    (/^lb\/[a-zA-Z0-9_-]{1,100}$/.test(value) ||
     /^data\/users\/[a-zA-Z0-9_-]{1,100}\/save$/.test(value) ||
     value === 'cfg/live');
}
function queryDocs(col, order, dir, limit) {
  const prefix = String(col || '') + '/';
  const list = [...docs.entries()]
    .filter(([key, value]) => key.startsWith(prefix) && key.slice(prefix.length).length > 0 && value && typeof value === 'object')
    .map(([key, value]) => ({ id: key.slice(prefix.length), data: value }));
  list.sort((a, b) => {
    const av = a.data[order], bv = b.data[order];
    const cmp = typeof av === 'number' || typeof bv === 'number'
      ? (Number(av) || 0) - (Number(bv) || 0)
      : String(av ?? '').localeCompare(String(bv ?? ''));
    return dir === 'desc' ? -cmp : cmp;
  });
  return limit > 0 ? list.slice(0, Math.min(limit, 5000)) : list.slice(0, 5000);
}
function roomPeers(room) {
  return [...(rooms.get(room) || [])]
    .filter(c => c.ws.readyState === WebSocket.OPEN)
    .map(c => ({ peer: c.id, presence: c.presence.get(room) || {} }));
}
function publishPeers(room) {
  const packet = { t: 'peers', room, list: roomPeers(room) };
  for (const c of rooms.get(room) || []) send(c.ws, packet);
}
function sendQuery(ws, sub) {
  send(ws, { t: 'snap', sid: sub.sid, docs: queryDocs(sub.col, sub.order, sub.dir, sub.limit) });
}
function cleanup(client) {
  clients.delete(client);
  for (const room of client.rooms) {
    const members = rooms.get(room);
    if (members) {
      members.delete(client);
      if (!members.size) rooms.delete(room);
      else publishPeers(room);
    }
  }
  client.rooms.clear();
  docSubs.delete(client.ws);
  docSubIds.delete(client.ws);
  querySubs.delete(client.ws);
}

app.get('/api/leaderboard', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(queryDocs('lb', 'tr', 'desc', 0).map(d => ({ id: d.id, ...d.data })));
});

server.on('upgrade', (req, socket, head) => {
  let pathname = '/';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch (_) {}
  if (pathname !== '/') return;
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});

wss.on('connection', ws => {
  const client = {
    ws, id: crypto.randomBytes(10).toString('hex'), uid: '',
    rooms: new Set(), presence: new Map()
  };
  clients.add(client);
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch (_) { return; }
    if (!m || typeof m.t !== 'string') return;

    if (m.t === 'hello') {
      client.uid = String(m.uid || '').slice(0, 100);
      return send(ws, { t: 'hello', id: client.id });
    }
    if (m.t === 'join') {
      const room = String(m.room || '');
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(room)) return;
      if (!rooms.has(room)) rooms.set(room, new Set());
      rooms.get(room).add(client);
      client.rooms.add(room);
      send(ws, { t: 'peers', room, list: roomPeers(room) });
      publishPeers(room);
      return;
    }
    if (m.t === 'pres') {
      const room = String(m.room || '');
      if (!client.rooms.has(room) || !m.p || typeof m.p !== 'object') return;
      const p = {};
      for (const k of ['q','nm','ing','x','y','a','hp','dm','id','sk']) {
        const v = m.p[k];
        if (typeof v === 'string') p[k] = v.slice(0, 32);
        else if (typeof v === 'number' || typeof v === 'boolean') p[k] = v;
      }
      client.presence.set(room, p);
      return publishPeers(room);
    }
    if (m.t === 'emit') {
      const room = String(m.room || '');
      if (!client.rooms.has(room) || typeof m.topic !== 'string' ||
          !/^(match|shot|dmg|aoe|slash|ko)$/.test(m.topic)) return;
      const packet = {
        t: 'msg', room, topic: m.topic,
        data: m.data && typeof m.data === 'object' ? m.data : {},
        peer: client.id
      };
      for (const c of rooms.get(room) || []) send(c.ws, packet);
      return;
    }
    if (m.t === 'leave') {
      const room = String(m.room || '');
      const members = rooms.get(room);
      if (members) {
        members.delete(client);
        if (!members.size) rooms.delete(room);
        else publishPeers(room);
      }
      client.rooms.delete(room);
      client.presence.delete(room);
      return;
    }
    if (m.t === 'dget') {
      if (!safePath(m.path)) return send(ws, { t: 'dget', rid: m.rid, exists: false, data: null });
      const value = docs.get(m.path);
      return send(ws, { t: 'dget', rid: m.rid, exists: value !== undefined, data: value || null });
    }
    if (m.t === 'dset') {
      if (!safePath(m.path) || !m.data || typeof m.data !== 'object' || Array.isArray(m.data)) return;
      if (m.path.startsWith('lb/')) {
        const id = m.path.slice(3), nm = cleanNick(m.data.nm);
        if (nm.length < 2 || nicknameOwner(nm, id)) return send(ws, { t:'dset', rid:m.rid, ok:false, error:nm.length < 2 ? 'invalid_nickname' : 'nickname_taken' });
        m.data.nm = nm;
      }
      docs.set(m.path, m.data);
      persist();
      for (const [subWs, pathname] of docSubs) {
        if (pathname === m.path) {
          const sub = docSubIds.get(subWs);
          if (sub) send(subWs, { t: 'snap', sid: sub.sid, exists: true, data: m.data });
        }
      }
      for (const [subWs, sub] of querySubs) {
        if (sub.col === m.path.split('/')[0]) sendQuery(subWs, sub);
      }
      return;
    }
    if (m.t === 'dsub') {
      if (!safePath(m.path) || typeof m.sid !== 'string') return;
      docSubs.set(ws, m.path);
      docSubIds.set(ws, { sid: m.sid });
      const value = docs.get(m.path);
      return send(ws, { t: 'snap', sid: m.sid, exists: value !== undefined, data: value || null });
    }
    if (m.t === 'qsub') {
      const col = String(m.col || '');
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(col) || typeof m.sid !== 'string') return;
      const sub = {
        sid: m.sid, col,
        order: ['tr','g','w','bt','br'].includes(m.order) ? m.order : 'tr',
        dir: m.dir === 'asc' ? 'asc' : 'desc',
        limit: Math.max(0, Math.min(5000, Number(m.limit) || 0))
      };
      querySubs.set(ws, sub);
      return sendQuery(ws, sub);
    }
    if (m.t === 'unsub') {
      if (docSubIds.get(ws)?.sid === m.sid) {
        docSubs.delete(ws);
        docSubIds.delete(ws);
      }
      const sub = querySubs.get(ws);
      if (sub && sub.sid === m.sid) querySubs.delete(ws);
    }
  });
  ws.on('close', () => cleanup(client));
  ws.on('error', () => cleanup(client));
});

const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log(`NEON NIGHT FIGHT listening on ${port}`));
