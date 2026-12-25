(() => {
  const API = '/api/social';
  const $ = (s) => document.querySelector(s);
  const getId = () => {
    let id = window.NNF_UID || localStorage.getItem('nnf_social_id');
    if (!id) {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      id = Array.from(bytes, b => chars[b % chars.length]).join('');
      localStorage.setItem('nnf_social_id', id);
    }
    if (window.NNF_UID && id !== window.NNF_UID) { id = window.NNF_UID; localStorage.setItem('nnf_social_id', id); }
    return id;
  };
  const id = getId();
  const name = () => ($('#pnm')?.textContent || '플레이어').trim().slice(0,16);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const style = document.createElement('style');
  style.textContent = `
    #socialPanel{position:fixed;inset:0;z-index:80;background:#07101eee;display:none;align-items:center;justify-content:center;padding:16px;font-family:inherit;color:#effaff}
    #socialPanel .scard{width:min(440px,100%);max-height:88vh;overflow:auto;background:#101e32;border:1px solid #39dfff;border-radius:18px;padding:18px;box-shadow:0 0 28px #00d9ff33}
    #socialPanel h2{margin:0 0 12px;font-size:24px}
    #socialPanel .sid{background:#071322;border:1px solid #37516c;border-radius:10px;padding:10px;margin:8px 0 14px;display:flex;justify-content:space-between;align-items:center;gap:8px}
    #socialPanel input{box-sizing:border-box;width:100%;padding:11px;border-radius:9px;border:1px solid #526b85;background:#081525;color:white;margin:5px 0}
    #socialPanel button{border:1px solid #4bdfff;background:#12314a;color:#e8fbff;border-radius:9px;padding:9px 12px;font-weight:700;margin:3px}
    #socialPanel .srow{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0a1728;border-radius:10px;padding:9px;margin:6px 0}
    #socialPanel .muted{color:#9db6cb;font-size:12px}
    #socialPanel .sclose{float:right}
  `;
  document.head.appendChild(style);
  const panel = document.createElement('div');
  panel.id = 'socialPanel';
  panel.innerHTML = `<div class="scard"><button class="sclose" id="socialClose">닫기</button><h2>친구 · 친선전</h2><div class="muted">내 플레이어 ID</div><div class="sid"><b id="socialMyId">${id}</b><button id="socialCopy">복사</button></div><div style="font-weight:800">친구 추가</div><input id="socialFriendId" maxlength="100" placeholder="친구의 플레이어 ID"><button id="socialAdd">친구 요청 보내기</button><div id="socialMsg" class="muted" aria-live="polite"></div><hr style="border-color:#34495d;margin:14px 0"><div style="font-weight:800">받은 친구 요청</div><div id="socialIncoming"></div><div style="font-weight:800;margin-top:12px">친선전 초대</div><div id="socialInvites"></div><div style="font-weight:800;margin-top:12px">친구 목록</div><div id="socialFriends"></div></div>`;
  document.body.appendChild(panel);
  const say = t => { const e=$('#socialMsg'); if(e)e.textContent=t; };
  async function api(path, body) {
    const r=await fetch(API+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
    const d=await r.json(); if(!r.ok) throw new Error(d.error||'요청에 실패했어요'); return d;
  }
  async function refresh() {
    try {
      const d=await api('/'+id);
      $('#socialIncoming').innerHTML=d.incoming.length?d.incoming.map(x=>`<div class="srow"><span>${esc(x.name)} <small class="muted">${esc(x.id)}</small></span><span><button data-accept="${esc(x.id)}">수락</button><button data-reject="${esc(x.id)}">거절</button></span></div>`).join():'<div class="muted">받은 요청이 없어요.</div>';
      $('#socialInvites').innerHTML=d.invites.length?d.invites.map(x=>`<div class="srow"><span>${esc(x.name)}의 초대</span><button data-invite="${esc(x.from)}">참가</button></div>`).join():'<div class="muted">도착한 초대가 없어요.</div>';
      $('#socialFriends').innerHTML=d.friends.length?d.friends.map(fid=>`<div class="srow"><span>친구 <small class="muted">${esc(fid)}</small></span><button data-challenge="${esc(fid)}">친선전 초대</button></div>`).join():'<div class="muted">아직 친구가 없어요.</div>';
    } catch(e) { say('소셜 서버 연결 실패: '+e.message); }
  }
  $('#socialClose').addEventListener('click',()=>panel.style.display='none');
  $('#socialCopy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(id);say('플레이어 ID를 복사했어요.')}catch(_){say('내 ID: '+id)}});
  $('#socialAdd').addEventListener('click',async()=>{
    const to=$('#socialFriendId').value.trim();
    if(!/^[a-zA-Z0-9_-]{6,100}$/.test(to)){say('올바른 플레이어 ID를 입력해 주세요.');return}
    try{await api('/request',{from:id,to,name:name()});say('친구 요청을 보냈어요!');$('#socialFriendId').value='';refresh()}catch(e){say(e.message)}
  });
  panel.addEventListener('click',async e=>{
    const b=e.target.closest('button'); if(!b)return;
    try {
      if(b.dataset.accept||b.dataset.reject){await api('/respond',{id,other:b.dataset.accept||b.dataset.reject,accept:!!b.dataset.accept});say(b.dataset.accept?'친구가 되었어요!':'요청을 거절했어요.');refresh()}
      if(b.dataset.challenge){const r=await api('/invite',{from:id,to:b.dataset.challenge,name:name()});say('친선전 초대를 보냈어요!');panel.style.display='none';if(typeof window.NNF_START_FRIENDLY==='function')window.NNF_START_FRIENDLY(r.room,2,0);}
      if(b.dataset.invite){const r=await api('/invite/respond',{id,from:b.dataset.invite});panel.style.display='none';if(typeof window.NNF_START_FRIENDLY==='function')window.NNF_START_FRIENDLY(r.room,2,0);else say('친선전 연결 기능을 찾을 수 없어요.');}
    }catch(err){say(err.message)}
  });
  setInterval(()=>{if(panel.style.display==='flex')refresh()},8000);
  window.NNF_ADD_FRIEND=async(playerId,playerName)=>{const to=String(playerId||'').trim();if(!to||to===id){say('자기 자신에게는 친구 요청을 보낼 수 없어요.');panel.style.display='flex';return}try{await api('/request',{from:id,to,name:name()});panel.style.display='flex';say((playerName?playerName+' 플레이어에게 ':'')+'친구 요청을 바로 보냈어요!');refresh()}catch(e){panel.style.display='flex';say(e.message);refresh()}};
  window.NNF_OPEN_FRIENDLY=()=>{panel.style.display='flex';say('친구 목록에서 친선전 초대를 보낼 수 있어요.');refresh();};
  window.NNF_SOCIAL_ID=id;
})();