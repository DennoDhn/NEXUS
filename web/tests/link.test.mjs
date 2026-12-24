import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Receiver } from '../src/link.js';
const fw = new URL('../../firmware/probe/', import.meta.url).pathname;
function rng(seed) { return () => (seed = seed * 48271 % 2147483647) / 2147483647; }
test('firmware sender (C) and receiver (JS) lose nothing on a bad link', async t => {
  const exe = mkdtempSync(tmpdir() + '/nx-') + '/linksim';
  execFileSync('cc', ['-O1', '-g', '-Wall', '-Wextra', '-fsanitize=address,undefined', `${fw}tests/linksim.c`, `${fw}main/link.c`, '-o', exe]);
  let resyncs = 0, sent = 0, gaps = 0, dupes = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const rnd = rng(seed), p = spawn(exe), it = createInterface({ input: p.stdout })[Symbol.asyncIterator]();
    t.after(() => p.kill()); p.stderr.on('data', d => { throw new Error(String(d)); });
    const ask = async s => { p.stdin.write(s + '\n'); return (await it.next()).value; };
    const rx = new Receiver(), want = new Map(), got = new Map(); let seq = 0, stored = 0;
    const restart = async () => { rx.reset(); await ask('R'); await ask(`A ${stored = rx.last}`); };
    for (let step = 0; step < 2500 || got.size < want.size; step++) {
      if (step > 20000) assert.fail('link does not converge');
      if (step < 2500 && rnd() < 0.25) {
        const hex = Array.from({ length: Math.floor(rnd() * 400) }, () => Math.floor(rnd() * 256).toString(16).padStart(2, '0')).join('');
        seq++; if (await ask('P ' + hex) === '1') want.set(seq, hex); else gaps++;
      }
      if (rnd() < 0.01) await restart();                                    // disconnect
      const pkt = await ask(`N ${[20, 100, 244][Math.floor(rnd() * 3)]}`);
      if (pkt === '') { if (stored < rx.last) await ask(`A ${stored = rx.last}`); else if (step >= 2500) await restart(); continue; }
      sent++; const r = rnd();
      if (r < 0.03) continue;                                               // packet vanished
      const bytes = Uint8Array.from(Buffer.from(pkt, 'hex'));
      if (r < 0.05) bytes[Math.floor(rnd() * bytes.length)] ^= 1 << Math.floor(rnd() * 8);
      const e = rx.feed(bytes);
      if (e.record) { assert.ok(!got.has(e.record.seq)); got.set(e.record.seq, Buffer.from(e.record.payload).toString('hex')); if (rnd() < 0.3) await ask(`A ${stored = rx.last}`); }
      if (e.resync) await restart();
    }
    assert.deepEqual([...got], [...want]);
    resyncs += rx.stats.resyncs; dupes += rx.stats.duplicates; p.stdin.end();
  }
  console.log(`packets ${sent}, resyncs ${resyncs}, duplicates filtered ${dupes}, rejected because full ${gaps}`);
});
