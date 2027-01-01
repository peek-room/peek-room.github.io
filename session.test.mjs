import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('room-gate.js', import.meta.url), 'utf8');
function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, text) => values.set(key, text),
    removeItem: key => values.delete(key),
    entries: () => [...values.values()]
  };
}
function tab(localStorage, time = 0) {
  const window = {};
  runInNewContext(source, {window, localStorage, sessionStorage:storage(), Date:{now:()=>time}});
  return window.PeekGate;
}
test('Misafir aynı tarayıcıda geri döner, farklı davet veya süre sonu otomatik giriş yapmaz', () => {
  const disk = storage();
  tab(disk).remember('Ece','ABC-123',{isHost:false,session:'ticket',password:'secret',token:'jwt'});
  const reopened = tab(disk);
  assert.equal(reopened.savedRoom()?.name,'Ece');
  assert.equal(reopened.savedRoom('abc123')?.session,'ticket');
  assert.equal(reopened.savedRoom('DIF-789'),undefined);
  assert(!disk.entries().join('').match(/secret|jwt/));
  assert.equal(tab(disk,12*3600000).savedRoom(),undefined);
  assert.equal(disk.entries().length,0);
});
test('Oda sahibi bileti kalıcı kaydedilmez, ayrılınca misafir bileti silinir', () => {
  const disk=storage(), host=tab(disk);
  host.remember('A','ABC-123',{isHost:true,session:'owner'});
  assert.equal(host.savedRoom('ABC-123').session,'owner');
  assert.equal(tab(disk).savedRoom(),undefined);
  const guest=tab(disk);
  guest.remember('G','ABC-123',{isHost:false,session:'new'});
  guest.forget('ABC-123','old');
  assert.equal(guest.savedRoom().session,'new');
  guest.forget('ABC123');
  assert.equal(guest.savedRoom(),undefined);
  assert.equal(tab(disk).savedRoom(),undefined);
});
