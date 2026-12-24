// Automatic exchange between two browser databases through the stick (firmware in QEMU). usage: node courier-e2e.mjs http://localhost:8180/ <exchange|recovery|protect> [screenshots]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fakeBluetooth, flags } from './bridge.mjs';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const [url, part, shots] = process.argv.slice(2), b = await chromium.launch({ args: flags }), html = readFileSync(new URL('../../docs/index.html', import.meta.url), 'utf8');
const open = async hosted => {
  const c = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, locale: 'de-DE', bypassCSP: hosted, serviceWorkers: 'block' }), p = await c.newPage(); p.setDefaultTimeout(20000);
  p.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; }); p.on('dialog', d => d.accept('Testgerät'));
  if (hosted) { await p.route('**/full', r => r.fulfill({ contentType: 'text/html', body: html })); await p.addInitScript(fakeBluetooth); } else await p.addInitScript(() => Object.defineProperty(globalThis, 'isSecureContext', { value: false }));
  await p.goto(url + (hosted ? 'full' : '')); await p.waitForSelector('body[data-ready]'); return p;
};
const connect = async p => { await p.evaluate(() => { globalThis.runs = 0; const r = nx.courier.run; if (!nx.wrapped) { nx.wrapped = true; nx.courier.run = async function () { try { return globalThis.last = await r.call(this); } finally { globalThis.runs++; } }; } }); await p.click('#conn'); await p.waitForFunction(() => nx.dev.state === 'on'); };
const synced = async p => { const n = await p.evaluate(() => globalThis.runs); await p.waitForFunction(n => globalThis.runs > n, n, { timeout: 60000 }); await p.waitForTimeout(150); return p.evaluate(() => globalThis.last); };
const leave = p => p.evaluate(() => nx.dev.disconnect()), keys = p => p.evaluate(async () => (await nx.store.allRecords()).map(r => r.k).sort()), names = p => p.evaluate(async () => (await nx.store.remotes()).map(r => r.name).sort());
const mail = p => p.evaluate(() => new Promise(ok => { const f = e => { if (e.detail.data.t === 'mail') { nx.dev.removeEventListener('live', f); ok(e.detail.data.list); } }; nx.dev.addEventListener('live', f); nx.dev.send('mail'); }));
const remote = (p, name) => p.evaluate(async name => { await nx.store.putRemote({ id: name, name, buttons: [{ name: 'Power', signal: { type: 'parsed', protocol: 'NEC', address: 4, command: 8 }, fav: false }] }); }, name);
const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png`, fullPage: true }), nav = (p, t) => p.click(`nav button[data-tab=${t}]`), step = t => console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s ${t}`), t0 = Date.now();
const yes = async p => { await nav(p, 'start'); await p.waitForSelector('text=Automatisch abgleichen?'); codes.push(/\d{4} \d{4} \d{4}/.exec(await p.innerText('main'))[0]); await p.click('text=Ja, abgleichen'); await synced(p); };
const codes = [];
const has = (all, part) => part.every(k => all.includes(k));

if (part === 'exchange') {
// 1. nothing is handed over before consent
const a = await open(false); await connect(a); await a.evaluate(() => nx.run('loss 60', 'x')); await remote(a, 'Aus Safari'); await synced(a); assert.deepEqual(await mail(a), []); const ka = await keys(a); await leave(a);
const c = await open(true); await connect(c); await c.evaluate(() => nx.run('loss 15', 'x')); await remote(c, 'Aus Bluefy'); await c.waitForSelector('text=Automatisch abgleichen?'); await shot(c, 'abgleich-frage'); assert.deepEqual(await mail(c), []);
await yes(c); assert.equal((await mail(c)).length, 1); await leave(c); step('consent in the Bluetooth browser, parcel stored');
// 2. the other side takes nothing before it agrees as well, then both directions work
await connect(a); await synced(a); assert.deepEqual(await keys(a), ka); await yes(a); const ka2 = await keys(a); assert.ok(ka2.length > ka.length); assert.deepEqual(await names(a), ['Aus Bluefy', 'Aus Safari']);
let m = await mail(a); assert.equal(m.length, 1); await nav(a, 'daten'); await shot(a, 'abgleich-status'); await leave(a); assert.equal(codes[0], codes[1]); step('Safari has everything, answer stored, same code on both sides');
await connect(c); await synced(c); assert.ok(has(await keys(c), ka)); assert.deepEqual(await names(c), ['Aus Bluefy', 'Aus Safari']); m = await mail(c); assert.ok(m.length <= 1); await leave(c);
await connect(a); await synced(a); assert.deepEqual(await keys(a), await keys(c)); assert.deepEqual(await mail(a), []); step(`both identical, ${(await keys(a)).length} records, stick empty`);
// 3. nothing changed: no further parcel
await leave(a); await connect(a); await synced(a); assert.deepEqual(await mail(a), []);
// 4. deletion of a remote travels
await a.evaluate(async () => { await nx.store.delRemote('Aus Bluefy'); }); await leave(a); await connect(a); await synced(a); await leave(a); await connect(c); await synced(c); assert.deepEqual(await names(c), ['Aus Safari']); step('deletion arrived');
// 5. a large stock needs several portions and survives cuts during the transfer
await c.evaluate(async () => { const r = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16)).join(''); await nx.store.addRecords(Array.from({ length: 1500 }, (_, i) => ({ session: 'gross', seq: i + 1, at: i, data: { t: 'ap', bssid: r(6), ssid: r(40), rssi: -50 } }))); });
let cuts = 0, rounds = 0; await leave(c);
while (!has(await keys(a), (await keys(c)).slice(-1)) || (await keys(a)).length < (await keys(c)).length) {
  assert.ok(++rounds < 12, 'too many rounds'); await connect(c);
  if (cuts < 2) { await c.waitForTimeout(3300); await c.evaluate(() => nx.dev.drop()); cuts++; await c.waitForFunction(() => nx.dev.state === 'on'); await c.waitForFunction(() => globalThis.runs > 0, null, { timeout: 60000 }); await c.evaluate(() => nx.dev.disconnect()); await connect(c); }
  const r = await synced(c); m = await mail(c); assert.equal(m.length, 1); await leave(c); await connect(a); await synced(a); await leave(a); step(`portion ${rounds}: ${m[0].len} B, ${r.left} records, ${r.more} later`);
}
assert.ok(rounds > 1); assert.deepEqual(await keys(a), await keys(c));
} else if (part === 'protect') {
const raw = p => p.evaluate(() => new Promise(ok => { const d = nx.dev, parts = [], g = e => parts.push(...e.detail.slice(4)), f = e => { if (e.detail.data.t === 'fetch') { d.removeEventListener('live', f); d.removeEventListener('part', g); ok(parts); } }; d.addEventListener('part', g); d.addEventListener('live', f); d.send(`fetch ${nx.target}`); }));
const a = await open(false), c = await open(true); await connect(a); await synced(a); await leave(a); await connect(c); await yes(c); await leave(c); await connect(a); await yes(a);
await a.evaluate(() => nx.store.addRecords(Array.from({ length: 30 }, (_, i) => ({ session: 'geheim', seq: i + 1, at: i, data: { t: 'ap', ssid: 'Heimnetz Muster', bssid: 'a0:b1:c2:d3:e4:f5' } })))); await leave(a); await connect(a); await synced(a);
let m = await mail(a); assert.equal(m.length, 1); await a.evaluate(t => { nx.target = t; }, m[0].to); const bytes = Buffer.from(await raw(a)); assert.equal(bytes.length, m[0].len); assert.equal(bytes[0], 2); assert.ok(!bytes.includes('Heimnetz') && !bytes.includes('geheim')); await leave(a); step('parcel on the stick is encrypted');
// another phone: sees the parcel, cannot open it, gets nothing unasked
const x = await open(true); await connect(x); await synced(x); await x.evaluate(t => { nx.target = t; }, m[0].to); const theirs = Buffer.from(await raw(x)); assert.deepEqual(theirs, bytes); assert.equal(await x.evaluate(async b => { const k = await nx.courier.key(), o = await nx.store.kvGet('others'); return o.every(d => !d.key || nacl.box.open(Uint8Array.from(b.slice(25)), Uint8Array.from(b.slice(1, 25)), Uint8Array.from(atob(d.key.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)), k.sec) === null); }, [...theirs]), true); assert.ok(!(await keys(x)).some(k => k.startsWith('geheim'))); await leave(x); step('another phone cannot read it');
// a forged parcel in the name of the partner is thrown away, the real one comes again
await connect(x); await x.evaluate(async ([to, from]) => { const d = nx.dev, wait = () => new Promise(ok => d.addEventListener('live', function f(e) { if (e.detail.data.t === 'post') { d.removeEventListener('live', f); ok(e.detail.data); } })); let w = wait(); await d.send(`post ${to} ${from} 60 ${0x7b3b0f0b} 1 ${Math.floor(Date.now() / 1000)}`); await w; }, [m[0].to, m[0].from]); await leave(x);
await connect(c); await synced(c); assert.ok(!(await keys(c)).some(k => k.startsWith('geheim'))); await leave(c); await connect(a); await synced(a); await leave(a); await connect(c); await synced(c); assert.equal((await keys(c)).filter(k => k.startsWith('geheim')).length, 30); await leave(c); step('disturbed parcel replaced, everything arrived');
// parcels nobody collects disappear: by age, and without any phone after 20 starts
await remote(a, 'Alt'); await connect(a); await synced(a); assert.equal((await mail(a)).length, 1);
const at = d => a.evaluate(d => new Promise(ok => { nx.dev.addEventListener('live', function f(e) { if (e.detail.data.t === 'mail') { nx.dev.removeEventListener('live', f); ok([e.detail.data.list.length, e.detail.data.clean]); } }); nx.dev.send(`mail ${Math.floor(Date.now() / 1000) + d * 86400}`); }), d);
assert.deepEqual(await at(6), [1, 1]); assert.deepEqual(await at(8), [0, 1]); await leave(a); step('expired after 7 days');
} else {
const a = await open(false), c = await open(true); await connect(a); await a.evaluate(() => nx.run('loss 60', 'x')); await synced(a); await leave(a);
await connect(c); await c.evaluate(() => nx.run('loss 60', 'x')); await yes(c); await leave(c); await connect(a); await yes(a); await leave(a); await connect(c); await synced(c); await leave(c); step('both paired');
// 6. a restart of the stick keeps the parcel; an emptied browser gets everything back after consent
await remote(c, 'Nach Neustart'); await connect(c); await synced(c); await c.evaluate(() => nx.dev.send('mode 1')); await c.waitForTimeout(6000); await leave(c); await connect(c); await synced(c); assert.equal((await mail(c)).length, 1); await leave(c);
await connect(a); await synced(a); assert.ok((await names(a)).includes('Nach Neustart')); await leave(a); step('parcel survived the restart');
const e = await open(false); await connect(e); await yes(e); await leave(e); await connect(c); await yes(c); await leave(c); await connect(e); const back = await synced(e); assert.ok(back.got.added > 100, JSON.stringify(back)); await leave(e); step(`emptied browser: ${back.got.added} records back`);
// 7. emptying the buffer and withdrawing consent
await connect(c); await synced(c); await nav(c, 'daten'); await c.click('text=Zwischenspeicher des Sticks leeren'); await c.waitForTimeout(3000); assert.deepEqual(await mail(c), []); await c.click('text=Abgleich beenden'); await c.waitForTimeout(3500); await remote(c, 'Geheim'); await leave(c); await connect(c); await synced(c); assert.deepEqual(await mail(c), []);
}
await b.close(); console.log(process.exitCode ? 'FAILED' : 'OK');
