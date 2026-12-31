(() => {
  'use strict';

  async function request(url, body) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), keepalive: body.action === 'close',
      signal: AbortSignal.timeout(15000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Oda servisine ulaşılamadı.');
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
      close() {
        clearInterval(timer);
        send('close').catch(console.warn);
      }
    };
  }

  window.PeekGate = { request, open };
})();
