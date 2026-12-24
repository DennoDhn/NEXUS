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
  assert.equal(counterpart(s.self, [{ id: A, k: 's' }, { id: 'x', k: 's', key: 'k' }, { id: C, k: 'b' }, { id: B, k: 'b', key: 'k' }]).id, B); assert.equal(counterpart(s.self, [{ id: B, k: 'w', key: 'k' }]), undefined);
});
test('parcel survives packing, compression helps, tag follows the contents', async () => {
  const o = { records, text: 'Müller 📺' }, b = await pack(o); assert.deepEqual(await unpack(b), o); assert.ok((await pack({ x: 'abc'.repeat(5000) })).length < 200);
  await assert.rejects(unpack(Uint8Array.from([1, 9, 9, 9]))); const d = delta(s, { id: B }, records, remotes); assert.equal(tagOf(d), tagOf(structuredClone(d))); assert.notEqual(tagOf(d), tagOf(cut(d, 4)));
});
import { createRequire } from 'node:module';
import * as crypto from 'node:crypto';
globalThis.nacl = createRequire(import.meta.url)('../vendor/nacl.cjs');
const { newKey, seal, unseal, pairCode } = await import('../src/courier.js');
test('only the partner can open a parcel, nothing readable remains, any change is noticed', () => {
  const a = newKey(), b = newKey(), other = newKey(), m = new TextEncoder().encode('Heimnetz a0:b1:c2:d3:e4:f5'.repeat(20)), p = seal(m, b.pub, a.sec);
  assert.match(a.pub, /^[\w-]{43}$/); assert.deepEqual(unseal(p, a.pub, b.sec), m); assert.ok(!Buffer.from(p).includes('Heim')); assert.equal(p.length, m.length + 41);
  assert.equal(unseal(p, a.pub, other.sec), null); assert.equal(unseal(p, other.pub, b.sec), null); assert.notDeepEqual(seal(m, b.pub, a.sec), p);
  for (const i of [0, 5, 30, p.length - 1]) { const q = p.slice(); q[i] ^= 1; assert.equal(unseal(q, a.pub, b.sec), null, `byte ${i}`); }
  assert.equal(unseal(Uint8Array.from([0, 1, 2]), a.pub, b.sec), null); assert.equal(unseal(new Uint8Array(0), a.pub, b.sec), null);
});
test('the key agreement matches an independent implementation (OpenSSL)', () => {
  const a = newKey(), o = crypto.generateKeyPairSync('x25519'), raw = o.publicKey.export({ format: 'jwk' }).x, sec = Buffer.from(o.privateKey.export({ format: 'jwk' }).d, 'base64url');
  const shared = crypto.diffieHellman({ privateKey: o.privateKey, publicKey: crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: a.pub }, format: 'jwk' }) });
  assert.deepEqual(Buffer.from(nacl.scalarMult(a.sec, Buffer.from(raw, 'base64url'))), shared); assert.deepEqual(unseal(seal(Uint8Array.of(7, 8), raw, a.sec), a.pub, new Uint8Array(sec)), Uint8Array.of(7, 8));
});
test('both sides see the same code, a replaced key changes it', () => { const a = newKey().pub, b = newKey().pub; assert.equal(pairCode(a, b), pairCode(b, a)); assert.match(pairCode(a, b), /^\d{4} \d{4} \d{4}$/); assert.notEqual(pairCode(a, b), pairCode(a, newKey().pub)); });
