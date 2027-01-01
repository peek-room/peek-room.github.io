(() => {
  'use strict';

  function estimateDelay(viewer, publisher, sfu) {
    if (viewer?.status !== 1) return null;
    if (viewer.latency != null) return viewer.latency;
    const path = [viewer.renderMs, viewer.ping / 2, publisher?.encodeMs];
    if (viewer.ping == null || (sfu && publisher?.ping == null)) return null;
    if (sfu) path.push(publisher.ping / 2);
    return path.every(Number.isFinite) ? Math.round(path.reduce((a,b)=>a+b,0)) : null;
  }

  // Allow short bursts, but avoid bouncing between layers on every sample.
  function qualityPolicy() {
    let low = false, poor = 0, good = 0;
    return ({ loss, dropRatio, ping, latency }) => {
      const weak = loss > .04 || dropRatio > .09 || ping > 280 || latency > 850;
      const healthy = (loss != null || ping != null || dropRatio != null) &&
        !(loss > .01 || dropRatio > .025 || ping > 190 || latency > 550);
      poor = weak ? poor + 1 : 0;
      good = healthy && !weak ? good + 1 : 0;
      if (poor >= 2) low = true;
      if (good >= 6) low = false;
      return low;
    };
  }

  function create({state,el,sendControlMessage,sendSfuData,broadcastFromHost,showToast,isCurrentlyFullscreen,hostId}) {
    const byId = id => document.getElementById(id);
    const saver = byId('data-saver'), vibration = byId('buzz');
    const typing = byId('typing-line'), title = byId('monitor-title');
    const departed = byId('recent-leaves');
    const rows = new Map(), reports = new Map(), recent = new Map();
    const writers = new Map(), receipts = new Map(), unread = new Map();
    const placeholder = el.fsChatInput.placeholder;
    let timer, latest, publication, reconnect = false, lastReport = 0;
    let policy = qualityPolicy(), autoLow = false, typingTimer, lastTyping = 0;
    const statuses = ['Aktif', 'İzliyor', 'Arka planda', 'Yeniden bağlanıyor', 'Yayıncı', 'Bekliyor'];
    const bounded = (v, max) => Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null;
    const value = (v, unit) => v == null ? '—' : v + unit;
    function direct(id, data) {
      if (!id || id === state.myPeerId) return;
      if (state.lkRoom) sendSfuData(data, [id]);
      else if (state.isHost) {
        const conn = state.guestConnections.get(id);
        if (conn?.open) conn.send(data);
      } else if (state.hostConnection?.open) state.hostConnection.send({...data,to:id});
    }

    function applyQuality() {
      if (!publication) return;
      const q = window.LivekitClient.VideoQuality;
      publication.setVideoQuality(saver.checked || autoLow ? q.LOW : q.HIGH);
      publication.setEnabled(!(saver.checked && document.hidden && !document.pictureInPictureElement));
    }

    function sample(data, local) {
      latest = {...data, local, time: Date.now()};
      if (!local && publication && !document.hidden && !saver.checked) {
        const low = policy(data);
        if (autoLow !== low) { autoLow = low; applyQuality(); }
      }
      report();
    }

    function clearSample() {
      latest = publication = null;
      policy = qualityPolicy();
      autoLow = false;
    }

    function report() {
      if (!timer) return;
      const now = Date.now();
      const current = latest && now - latest.time < 6500 ? latest : null;
      const watching = current && !current.local && el.screenVideo.srcObject && !el.screenVideo.paused;
      const background = document.hidden && !document.pictureInPictureElement;
      const status = reconnect ? 3 : state.localScreenStream ? 4 : background ? 2 :
        watching && current.fps > 0 ? 1 : state.activeSharerId ? 5 : 0;
      const packet = {type:'viewer_stats',status, fps:current?.fps, size:current?.size,
        ping:current?.ping,latency:current?.latency, fallback:current?.fallback,
        renderMs:current?.renderMs,encodeMs:current?.encodeMs,
        capture:current?.capture,encoded:current?.encoded,limitation:current?.limitation,
        saver:saver.checked && !state.localScreenStream, low:autoLow};
      lastReport = now;
      if (state.isHost) record(state.myPeerId,packet);
      else direct(hostId(),packet);
    }

    function record(id, d) {
      if (!state.isHost || !state.participants.has(id) || !Number.isInteger(d.status) || !statuses[d.status]) return;
      reports.set(id,{at:Date.now(), status:d.status, fps:bounded(d.fps,240),
        ping:bounded(d.ping,60000),latency:bounded(d.latency,30000),
        renderMs:bounded(d.renderMs,30000),encodeMs:bounded(d.encodeMs,30000),
        capture:bounded(d.capture,240),encoded:bounded(d.encoded,240),
        limit:d.limitation==='cpu'?' · CPU sınırı':d.limitation==='bandwidth'?' · Ağ sınırı':'',
        size:typeof d.size==='string' && /^\d{1,5}×\d{1,5}$/.test(d.size) ? d.size : '—',
        saver:!!d.saver, low:!!d.low, fallback:!!d.fallback});
      draw();
    }

    function draw() {
      if (!state.isHost || !timer) return;
      const now = Date.now();
      let watching = 0;
      for (const [id,r] of rows) {
        const d = reports.get(id);
        const elapsed = now - (d?.at ?? r.created);
        const stale = elapsed > 13000 && d?.status !== 2;
        const status = stale ? (elapsed > 30000 ? 'Yanıt yok' : 'Bağlantı bekleniyor') :
          (statuses[d?.status] || 'Bağlanıyor');
        if (status === 'İzliyor') watching++;
        r.status.textContent = status + (!stale && d?.saver ? ' · Tasarruf' : !stale && d?.low ? ' · Düşük kalite' : '');
        r.status.dataset.tone = stale || [3,5].includes(d?.status) ? 'warn' : d?.status===2 ? 'away' : 'ok';
        const data = !stale && d?.status !== 2 && d?.status !== 3 ? d : null;
        r.values[0].textContent = value(data?.fps, data?.fallback ? ' (alım)' : '');
        r.values[1].textContent = data?.size || '—';
        r.values[2].textContent = value(data?.ping,' ms');
        const source = reports.get(state.activeSharerId);
        const delay = estimateDelay(data,source?.status===4 && now-source.at<7000 ? source : null,!!state.lkRoom);
        r.values[3].textContent = delay == null ? '—' : '≈' + delay + ' ms';
        r.source.hidden = data?.status !== 4;
        if (!r.source.hidden) r.source.textContent = 'Yakalama ' + value(data.capture,' FPS') +
          ' · Kodlama ' + value(data.encoded,' FPS') + data.limit;
      }
      byId('watch-count').textContent = watching + ' izliyor';
      for (const [id,d] of recent) if (now - d.time > 30000 || rows.has(id)) recent.delete(id);
      departed.textContent = [...recent.values()].slice(-3).map(r=>r.name+' · Bağlantı kesildi').join('   ');
      departed.classList.toggle('hidden', !recent.size);
    }

    function row(p,item) {
      if (!state.isHost) return;
      item.classList.add('with-metrics');
      const status = document.createElement('span');
      status.className = 'viewer-status';
      item.append(status);
      const grid = document.createElement('div');
      grid.className = 'metric-grid';
      const values = ['FPS','Görüntü','Ping','Gecikme'].map((label,i)=>{
        const cell = document.createElement('div');
        const number = document.createElement('strong');
        cell.textContent = label;
        if (i===3) cell.title='Kare yakalamadan ekranda gösterime tahmini süre. Ölçülemiyorsa — görünür.';
        cell.append(number);
        grid.append(cell);
        return number;
      });
      item.append(grid);
      const source = document.createElement('div');
      source.className='publisher-rates';
      source.hidden=true;
      item.append(source);
      rows.set(p.id,{status,values,source,created:Date.now()});
      draw();
    }

    function showWriters() {
      const names = [...writers.keys()].map(id=>state.participants.get(id)?.name).filter(Boolean);
      const line = names.length ? names.slice(0,2).join(', ') + (names.length>2 ? ' ve diğerleri' : '') + ' yazıyor…' : '';
      typing.textContent = line;
      typing.classList.toggle('hidden',!line);
      el.fsChatInput.placeholder = line || placeholder;
    }
    function writing(id, on) {
      clearTimeout(writers.get(id));
      if (on) writers.set(id,setTimeout(()=>writing(id,false),4500));
      else writers.delete(id);
      showWriters();
    }
    function stopTyping() {
      clearTimeout(typingTimer);
      if (lastTyping && timer) sendControlMessage({type:'typing',on:false});
      lastTyping = 0;
    }
    function input(e) {
      if (!timer || !e.target.value.trim()) return stopTyping();
      if (Date.now() - lastTyping >= 1500) {
        sendControlMessage({type:'typing',on:true});
        lastTyping = Date.now();
      }
      clearTimeout(typingTimer);
      typingTimer=setTimeout(stopTyping,2200);
    }

    function markVisible() {
      if (!timer || document.hidden || isCurrentlyFullscreen() || !state.sidebarOpen ||
          state.activeSidebarTab !== 'chat' || !el.chatMessages.clientHeight) return;
      const bounds = el.chatMessages.getBoundingClientRect();
      const visible = new Map();
      for (const [node,msg] of unread) {
        if (!node.isConnected) { unread.delete(node); continue; }
        const r = node.getBoundingClientRect();
        if (Math.min(r.bottom,bounds.bottom)-Math.max(r.top,bounds.top) < Math.min(r.height*.5,40)) continue;
        if (!visible.has(msg.senderId)) visible.set(msg.senderId,[]);
        visible.get(msg.senderId).push(msg.id);
        unread.delete(node);
      }
      for (const [id,ids] of visible) {
        while (ids.length) direct(id,{type:'read',ids:ids.splice(0,40)});
      }
    }
    let frame;
    function checkRead() {
      if (!frame) frame=requestAnimationFrame(()=>{frame=null;markVisible();});
    }
    function message(msg,node,meta,self) {
      if (typeof msg.id !== 'string') return;
      writing(msg.senderId,false);
      if (self) {
        const badge=document.createElement('span');
        badge.className='receipt';
        badge.textContent='Gönderildi';
        meta.append(badge);
        receipts.set(msg.id,{badge,readers:new Map()});
      } else {
        unread.set(node,msg);
        checkRead();
      }
    }

    function receive(data,id) {
      if (!['viewer_stats','typing','read'].includes(data.type)) return false;
      if (!id || id===state.myPeerId || !state.participants.has(id)) return true;
      if (data.type==='viewer_stats') {
        record(id,data);
      } else if (data.type==='typing') {
        writing(id,data.on===true);
        if (!state.lkRoom && state.isHost) broadcastFromHost({type:'typing',on:data.on===true,from:id},id);
      } else if (Array.isArray(data.ids)) {
        const ids=data.ids.slice(0,40).filter(key=>typeof key==='string' && key.length<100);
        if (!state.lkRoom && state.isHost && data.to && data.to!==state.myPeerId) {
          direct(data.to,{type:'read',ids,from:id});
          return true;
        }
        for (const key of ids) {
          const ack=receipts.get(key);
          if (!ack) continue;
          ack.readers.set(id,state.participants.get(id).name);
          ack.badge.textContent=ack.readers.size===1?'Okundu':'Okundu · '+ack.readers.size;
          ack.badge.title=[...ack.readers.values()].join(', ');
          ack.badge.classList.add('seen');
        }
      }
      return true;
    }

    function buzz(type) {
      if (vibration.checked && !document.hidden && navigator.vibrate) {
        try { navigator.vibrate(type==='join'?[45,45,45]:60); } catch {}
      }
    }
    function bind() {
      saver.checked=localStorage.getItem('peekroom_saver')==='1';
      vibration.disabled=typeof navigator.vibrate!=='function';
      vibration.checked=!vibration.disabled && localStorage.getItem('peekroom_buzz')==='1';
      if (vibration.disabled) byId('buzz-label').textContent='Titreşim desteklenmiyor';
      vibration.onchange=()=>{
        localStorage.setItem('peekroom_buzz',vibration.checked?'1':'0');
        buzz('message');
      };
      saver.onchange=()=>{
        localStorage.setItem('peekroom_saver',saver.checked?'1':'0');
        policy=qualityPolicy(); autoLow=false;
        applyQuality(); report();
        showToast(saver.checked?'İzlerken düşük veri kullanımı açık':'Otomatik izleme kalitesi açık','info');
      };
      for (const field of [el.chatInput,el.fsChatInput]) {
        field.addEventListener('input',input);
        field.addEventListener('blur',stopTyping);
      }
      el.chatMessages.addEventListener('scroll',checkRead,{passive:true});
      for (const button of [el.sidebarTabChat,el.btnToggleSidebar,el.btnFullscreen]) button.addEventListener('click',checkRead);
      document.addEventListener('fullscreenchange',checkRead);
      document.addEventListener('visibilitychange',()=>{
        if (document.hidden) stopTyping();
        applyQuality();report();checkRead();
      });
      window.addEventListener('resize',checkRead);
    }

    function enter() {
      title.classList.toggle('hidden',!state.isHost);
      saver.disabled=!state.lkRoom;
      saver.parentElement.title=state.lkRoom?'İzlerken düşük kalite kullanır. Arka planda videoyu durdurur.':'Yalnızca LiveKit odalarında kullanılabilir';
      clearInterval(timer);
      timer=setInterval(()=>{
        if (Date.now()-lastReport>3500) report();
        draw();
      },2000);
      report();checkRead();
    }
    function leave() {
      clearInterval(timer);timer=null;reconnect=false;
      clearTimeout(typingTimer);lastTyping=0;
      for (const t of writers.values()) clearTimeout(t);
      for (const map of [writers,unread,receipts,reports,rows,recent]) map.clear();
      clearSample();showWriters();
      departed.textContent='';departed.classList.add('hidden');
      title.classList.add('hidden');
    }
    return {bind,enter,leave,sample,clearSample,beginRows:()=>rows.clear(),row,message,receive,buzz,stopTyping,
      subscribe(pub){publication=pub;applyQuality();},
      recovering(id){record(id,{status:3});},
      reconnecting(value){reconnect=value;report();},
      depart(id,name){
        if (state.isHost) recent.set(id,{name:name||'Katılımcı',time:Date.now()});
        reports.delete(id);rows.delete(id);writing(id,false);draw();
      }
    };
  }
  window.PeekTools={create,qualityPolicy,estimateDelay};
})();
