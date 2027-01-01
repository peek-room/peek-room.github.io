(() => {
  'use strict';

  async function request(url, body) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), keepalive: body.action === 'close',
      signal: AbortSignal.timeout(15000)
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || 'Oda servisine ulaşılamadı.'), { status: response.status });
    return data;
  }

  function open(url, roomCode, { session, isHost }) {
    if (!isHost) return null;
    const send = (action, settings) => request(url, { roomCode, session, action, settings, password: '' });
    const timer = setInterval(() => send('heartbeat').catch(console.warn), 60000);
    let queue = Promise.resolve();
    return {
      update(settings) {
        queue = queue.catch(() => {}).then(() => send('settings', settings));
        return queue;
      },
      close(endRoom = true) {
        clearInterval(timer);
        if (endRoom) send('close').catch(console.warn);
      }
    };
  }

  const tabKey = 'peekroom_active_session';
  const guestKey = 'peekroom_last_guest';
  const lifetime = 12 * 60 * 60 * 1000;
  const canonical = code => String(code || '').toUpperCase().replaceAll('-', '');

  function read(store, key) {
    try {
      const entry = JSON.parse(store.getItem(key));
      if (!entry) return null;
      if (typeof entry !== 'object' || 'password' in entry || !entry.name ||
          !entry.roomCode || (key === guestKey && (!entry.session || entry.isHost ||
          !Number.isFinite(entry.until))) || (entry.until && entry.until <= Date.now())) {
        store.removeItem(key);
        return null;
      }
      return entry;
    } catch { return null; }
  }

  function savedRoom(code) {
    const tab = read(sessionStorage, tabKey);
    const guest = read(localStorage, guestKey);
    return [tab, guest].find(entry => entry &&
      (code ? canonical(entry.roomCode) === canonical(code) : !!entry.session));
  }

  function remember(name, roomCode, { session, isHost }) {
    const entry = { name, roomCode, session, isHost };
    if (!isHost) entry.until = Date.now() + lifetime;
    const json = JSON.stringify(entry);
    try { sessionStorage.setItem(tabKey, json); } catch {}
    // Never persist an owner's credential beyond this tab.
    if (!isHost) {
      try { localStorage.setItem(guestKey, json); } catch {}
    }
  }

  function forget(code, ticket) {
    for (const [store, key] of [[sessionStorage, tabKey], [localStorage, guestKey]]) {
      const entry = read(store, key);
      if (entry && canonical(entry.roomCode) === canonical(code) &&
          (!ticket || ticket === entry.session)) store.removeItem(key);
    }
  }

  window.PeekGate = { request, open, savedRoom, remember, forget };
})();
