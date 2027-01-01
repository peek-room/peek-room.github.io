import {RoomGate} from './cloudflare-worker.js';
import assert from 'node:assert/strict';
import test from 'node:test';
test('Oda girişleri, izinler ve tekrar kullanılan kod', async () => {
  const db = new Map();
  const gate = new RoomGate({storage: {
    get: k => db.get(k), put: (k,v) => db.set(k,v),
    setAlarm() {}, deleteAll: () => db.clear()
  }}, {LIVEKIT_API_KEY:'test', LIVEKIT_API_SECRET:crypto.randomUUID()});
  const call = (action,opts={}) => gate.handle({action,password:'test',clientId:'A',...opts});
  const host = await (await call('create')).json();
  assert.equal(host.isHost,true);
  assert.equal((await call('create')).status,409);
  const guest = await (await call('join',{isHost:true})).json();
  assert.equal(guest.isHost,false);
  const claims = data => JSON.parse(Buffer.from(data.token.split('.')[1],'base64url'));
  assert.equal(claims(guest).video.roomAdmin,false);
  for (const member of [host, guest]) {
    assert.deepEqual(claims(member).video.canPublishSources, ['screen_share','screen_share_audio']);
  }
  assert.equal(claims(host).video.room,claims(guest).video.room);
  assert.equal((await call('resume',{session:guest.session,password:''})).status,200);
  assert.equal((await call('join',{password:'bad'})).status,403);
  assert.equal((await call('settings',{session:guest.session})).status,403);
  assert.equal((await call('settings',{session:host.session,settings:{locked:true}})).status,200);
  assert.equal((await call('join')).status,403);
  assert.equal((await call('close',{session:host.session})).status,200);
  assert.equal((await call('join')).status,404);
  assert.notEqual(claims(await (await call('create')).json()).video.room,claims(host).video.room);
});
