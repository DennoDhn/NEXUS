import test from 'node:test';
import assert from 'node:assert/strict';
import { planRemote, checkBackup, behind, keyOf } from '../src/sync.js';
const R = (v, name = 'TV', more = {}) => ({ id: 'r', name, buttons: [], v, ...more }), me = () => ({ id: 'aaaaaaaa', n: 10 });
test('later version wins in both directions, equal content needs nothing', () => {
  assert.deepEqual(planRemote(R({ a: 1 }), R({ a: 2 }, 'neu'), me()).map(r => r.name), ['neu']);
  assert.deepEqual(planRemote(R({ a: 2 }, 'neu'), R({ a: 1 }), me()), []);
  assert.deepEqual(planRemote(R({ a: 1 }), R({ a: 1 }), me()), []);
});
test('independent edits are both kept, a second merge adds nothing', () => {
  const have = R({ a: 2 }, 'hier'), got = R({ a: 1, b: 5 }, 'dort'), p = planRemote(have, got, me());
  assert.deepEqual(p.map(r => r.name), ['hier', 'dort (zweite Fassung)']); assert.notEqual(p[0].id, p[1].id);
  assert.deepEqual(planRemote(p[0], got, me()), []);
});
test('a deletion travels, but never removes an independent edit', () => {
  assert.equal(planRemote(R({ a: 1 }), { id: 'r', deleted: true, v: { a: 1, b: 1 } }, me())[0].deleted, true);
  assert.equal(planRemote(R({ a: 2 }), { id: 'r', deleted: true, v: { a: 1, b: 1 } }, me())[0].name, 'TV');
  assert.deepEqual(planRemote({ id: 'r', deleted: true, v: { a: 2 } }, R({ a: 1 }), me()), []);
});
test('damaged or foreign files are refused as a whole', () => {
  const ok = { format: 'nexus-backup', version: 2, vector: {}, records: [{ k: 'a/1', o: 'aaaaaaaa', n: 1, session: 'a', at: 1, data: { t: 'ap' } }], remotes: [] };
  checkBackup(ok, () => {});
  for (const bad of [{}, null, { ...ok, version: 4 }, { ...ok, records: [{}] }, { ...ok, records: undefined }, { ...ok, vector: { x: 1 } }]) assert.throws(() => checkBackup(bad, () => {}));
});
test('missing changes in other databases are noticed', () => {
  const s = { self: { id: 'aaaaaaaa', kind: 's', n: 9 }, seen: { bbbbbbbb: 12 } };
  assert.deepEqual(behind(s, [{ id: 'aaaaaaaa', n: 9, k: 's' }, { id: 'bbbbbbbb', n: 12, k: 'b' }]), []);
  const l = behind(s, [{ id: 'bbbbbbbb', n: 15, k: 'b' }, { id: 'cccccccc', n: 4, k: 's' }]);
  assert.deepEqual(l.map(x => [x.id, x.missing, x.sameKind]), [['bbbbbbbb', 3, false], ['cccccccc', 4, true]]);
  assert.equal(keyOf({ session: 'x', seq: 4, at: 1 }), 'x/4'); assert.equal(keyOf({ session: 'x', seq: 0, at: 7 }), 'x/L7');
});
test('notes about devices stay one note, both texts survive', () => {
  const N = (v, more) => ({ id: 'n:aa', name: 'Router', text: 'x', own: true, v, ...more });
  assert.deepEqual(planRemote(N({ a: 1 }), N({ a: 1, b: 2 }, { text: 'neu' }), me())[0].text, 'neu'); const p = planRemote(N({ a: 2 }), N({ b: 2 }, { text: 'y', own: false }), me()); assert.equal(p.length, 1); assert.equal(p[0].text, 'x\ny'); assert.equal(p[0].own, true); assert.deepEqual(planRemote(p[0], N({ b: 2 }, { text: 'y' }), me()), []);
});
