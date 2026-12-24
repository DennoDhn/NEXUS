import test from 'node:test';
import assert from 'node:assert/strict';
import { delta, cut, counterpart } from '../src/sync.js';
import { pack, unpack, tagOf } from '../src/courier.js';
const A = 'aaaaaaaa', B = 'bbbbbbbb', C = 'cccccccc', rec = (o, n) => ({ k: `${o}/${n}`, o, n, session: o, at: n, data: { t: 'ap', n } });
const s = { self: { id: A, kind: 's', n: 10 }, seen: { [B]: 7, [C]: 3 } }, records = [...Array.from({ length: 9 }, (_, i) => rec(A, i + 1)), rec(B, 1), rec(C, 2)], remotes = [{ id: 'r', v: { [A]: 10 } }, { id: 'q', v: { [B]: 7 } }];
test('only what the other side lacks is sent, never its own changes', () => {
  const d = delta(s, { id: B, s: { [A]: 6 } }, records, remotes);
  assert.deepEqual(d.covers, { [A]: [6, 10], [C]: [0, 3] }); assert.deepEqual(d.records.map(r => r.k), [`${A}/7`, `${A}/8`, `${A}/9`, `${C}/2`]); assert.deepEqual(d.remotes.map(r => r.id), ['r']);
  assert.equal(delta(s, { id: B, s: { [A]: 10, [C]: 3 } }, records, remotes), null);
});
test('a parcel that is too large is split without claiming more than it holds', () => {
  const d = delta(s, { id: B }, records, remotes), c = cut(d, 4);
  assert.deepEqual(c.covers, { [A]: [0, 4] }); assert.equal(c.records.length, 4); assert.deepEqual(cut(d, 9).covers, { [A]: [0, 10] }); assert.deepEqual(cut(d, 0).covers, {}); assert.equal(cut(d, 99), d);
});
test('repeated portions deliver everything', () => {
  const have = new Map(), has = {}; let rounds = 0;
  for (let d; (d = delta(s, { id: B, s: has }, records, remotes)) && rounds < 20; rounds++) { const c = cut(d, 3); for (const r of c.records) have.set(r.k, r); for (const [o, [from, to]] of Object.entries(c.covers)) { assert.ok(from <= (has[o] ?? 0)); has[o] = to; } }
  assert.equal(have.size, 10); assert.ok(rounds < 6, rounds);
});
test('partner is the last used database on the other path', () => {
  assert.equal(counterpart(s.self, [{ id: A, k: 's' }, { id: 'x', k: 's' }, { id: C, k: 'b' }, { id: B, k: 'b' }]).id, C); assert.equal(counterpart(s.self, [{ id: B, k: 'w' }]), undefined);
});
test('parcel survives packing, compression helps, tag follows the contents', async () => {
  const o = { records, text: 'Müller 📺' }, b = await pack(o); assert.deepEqual(await unpack(b), o); assert.ok((await pack({ x: 'abc'.repeat(5000) })).length < 200);
  await assert.rejects(unpack(Uint8Array.from([1, 9, 9, 9]))); const d = delta(s, { id: B }, records, remotes); assert.equal(tagOf(d), tagOf(structuredClone(d))); assert.notEqual(tagOf(d), tagOf(cut(d, 4)));
});
