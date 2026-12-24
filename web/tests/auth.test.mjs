import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
globalThis.nacl = createRequire(import.meta.url)('../vendor/nacl.cjs');
const { hmac, proof, admitCode, parseSession, shared, hex } = await import('../src/auth.js');
test('HMAC-SHA512 matches OpenSSL', () => { for (const n of [0, 1, 32, 128, 200]) { const k = nacl.randomBytes(n), t = 'ä'.repeat(n); assert.equal(hex(hmac(k, t)), createHmac('sha512', k).update(t).digest('hex')); } });
test('proof depends on secret, purpose and challenge', () => {
  const a = nacl.box.keyPair(), b = nacl.box.keyPair(), s = shared(a.secretKey, hex(b.publicKey)); assert.deepEqual(s, shared(b.secretKey, hex(a.publicKey))); assert.match(proof(s, 'x', 'y'), /^[0-9a-f]{32}$/);
  assert.notEqual(proof(s, 'x', 'y'), proof(s, 'y', 'y')); assert.notEqual(proof(s, 'x', 'y'), proof(s, 'x', 'z')); assert.match(admitCode(hex(a.publicKey), hex(b.publicKey)), /^\d{3} \d{3}$/);
});
test('session line', () => {
  const l = `0a0b0c0d 7 ${'a'.repeat(32)} ${'b'.repeat(64)} 3 ${'c'.repeat(32)} all ${'d'.repeat(64)}`; const s = parseSession(l); assert.equal(s.first, 7); assert.equal(s.busy, 'all'); assert.equal(s.rest.length, 64); assert.equal(parseSession(l.replace(' all ', ' - ')).busy, null);
  assert.throws(() => parseSession('0a0b0c0d 7'), /ältere/); assert.throws(() => parseSession(l.replace('aaaa', 'zzzz')));
});
