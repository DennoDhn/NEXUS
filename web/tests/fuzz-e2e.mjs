// Random and damaged messages against the running firmware, before and after admission. It must neither restart nor hang. usage: node fuzz-e2e.mjs <url>
import { createRequire } from 'node:module'; import assert from 'node:assert/strict'; import { connect, get } from './helper.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright'), url = process.argv[2], b = await chromium.launch(), p = await (await b.newContext()).newPage(); p.setDefaultTimeout(60000);
const sess = async () => (await get(url + 'session')).split(' ')[0], start = await sess();
const words = ['hello', 'pair', 'db', 'dbdel', 'mail', 'post', 'fetch', 'maildel', 'open', 'ack', 'info', 'note', 'wifi', 'bt', 'all', 'net\t', 'soak x', 'loss 3', 'through 1', 'wat'];
await p.goto(url); await p.waitForSelector('body[data-ready]');
const shoot = (words, own, ms) => p.evaluate(async ([words, own, ms]) => {
  const R = n => Math.random() * n | 0, w = own ? null : new WebSocket(`ws://${location.host}/ws`); let n = 0; if (w) { w.binaryType = 'arraybuffer'; await new Promise(r => w.onopen = r); }
  const end = Date.now() + ms; while (Date.now() < end) {
    let u; const k = R(5);
    if (k === 0) u = crypto.getRandomValues(new Uint8Array(R(500))); else if (k === 1) u = new Uint8Array([R(4), ...crypto.getRandomValues(new Uint8Array(R(480)))]);                      // broken parts
    else if (k === 2) u = new Uint8Array([3, [1, 2, 3, 4][R(4)], ...crypto.getRandomValues(new Uint8Array(R(400)))]);                                                             // damaged binary commands (infrared, parcel parts)
    else { const t = `${words[R(words.length)]} ${[R(1e9), 'ffffffff', '-1', '4294967296', 'ä'.repeat(R(200)), '%n%s%x', 'a:1 '.repeat(R(90)), '', '0'.repeat(R(300))][R(9)]} ${['', R(99999), 'x'.repeat(R(120))][R(3)]}`; u = new Uint8Array([3, ...new TextEncoder().encode(t)]).slice(0, 500); }
    try { if (own) await nx.dev.t.write(u); else { if (w.readyState !== 1) break; w.send(u); } n++; } catch { break; } if (n % 8 === 0) await new Promise(r => setTimeout(r, 25));
  } w?.close(); return n; }, [words, own, ms]);
let n = 0; for (let i = 0; i < 3; i++) n += await shoot(words, false, 4000); await p.waitForTimeout(500); assert.equal(await sess(), start, 'restarted'); console.log(`${n} messages of a stranger, no restart`); assert.ok(n > 200);
await fetch(url + 'press?b').catch(() => {}); await connect(p, url); n = 0; for (let i = 0; i < 6; i++) { if (await p.evaluate(() => nx.dev.state) !== 'on') await p.waitForFunction(() => nx.dev.state === 'on'); n += await shoot(words, true, 4000); }
await p.waitForTimeout(3000); assert.equal(await sess(), start, 'restarted'); console.log(`${n} messages of an admitted phone, no restart`); assert.ok(n > 200);
await p.evaluate(() => { nx.dev.disconnect(); }); await p.waitForTimeout(1500); await p.reload(); await p.waitForSelector('body[data-ready]'); await connect(p, url); const r = await p.evaluate(() => new Promise(ok => { for (const t of ['live', 'record']) nx.dev.addEventListener(t, e => e.detail.data.t === 'info' && ok(e.detail.data)); nx.dev.send('info'); })); console.log('OK still answers, heap', r.heap, r.heap_min); await b.close();
