// Automatic exchange between two browser databases through the stick (firmware in QEMU). usage: node courier-e2e.mjs http://localhost:8180/ <exchange|recovery|protect> [screenshots]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fakeBluetooth, flags } from './bridge.mjs';
import { connect as link, get } from './helper.mjs';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const [url, part, shots] = process.argv.slice(2), b = await chromium.launch({ args: flags }), html = readFileSync(new URL('../../docs/index.html', import.meta.url), 'utf8');
const open = async hosted => {
  const c = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, locale: 'de-DE', bypassCSP: hosted, serviceWorkers: 'block' }), p = await c.newPage(); p.setDefaultTimeout(20000);
  p.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; }); p.on('dialog', d => d.accept('Testgerät'));
  if (hosted) { await p.route('**/full', r => r.fulfill({ contentType: 'text/html', body: html })); await p.addInitScript(fakeBluetooth); } else await p.addInitScript(() => Object.defineProperty(globalThis, 'isSecureContext', { value: false }));
  await p.goto(url + (hosted ? 'full' : '')); await p.waitForSelector('body[data-ready]'); return p;
};
const connect = async p => { await p.evaluate(() => { globalThis.runs = 0; const r = nx.courier.run; if (!nx.wrapped) { nx.wrapped = true; nx.courier.run = async function () { try { return globalThis.last = await r.call(this); } finally { globalThis.runs++; } }; } }); await link(p, url); };
const synced = async p => { const n = await p.evaluate(() => globalThis.runs); await p.waitForFunction(n => globalThis.runs > n, n, { timeout: 60000 }); await p.waitForTimeout(150); return p.evaluate(() => globalThis.last); };
const leave = p => p.evaluate(() => nx.dev.disconnect()), keys = p => p.evaluate(async () => (await nx.store.allRecords()).map(r => r.k).sort()), names = p => p.evaluate(async () => (await nx.store.docs()).map(r => r.name).sort());
const mail = p => p.evaluate(() => new Promise(ok => { const f = e => { if (e.detail.data.t === 'mail') { nx.dev.removeEventListener('live', f); ok(e.detail.data.list); } }; nx.dev.addEventListener('live', f); nx.dev.send('mail'); }));
const remote = (p, name) => p.evaluate(async name => { await nx.store.putDoc({ id: name, name, buttons: [{ name: 'Power', signal: { type: 'parsed', protocol: 'NEC', address: 4, command: 8 }, fav: false }] }); }, name);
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
await a.evaluate(async () => { await nx.store.delDoc('Aus Bluefy'); }); await leave(a); await connect(a); await synced(a); await leave(a); await connect(c); await synced(c); assert.deepEqual(await names(c), ['Aus Safari']); step('deletion arrived');
// 5. a large stock needs several portions and survives cuts during the transfer
await c.evaluate(async () => { const r = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16)).join(''); await nx.store.addRecords(Array.from({ length: 1300 }, (_, i) => ({ session: 'gross', seq: i + 1, at: i, data: { t: 'ap', bssid: r(6), ssid: r(40), rssi: -50 } }))); });
let cuts = 0, rounds = 0; await leave(c);
while (!has(await keys(a), (await keys(c)).slice(-1)) || (await keys(a)).length < (await keys(c)).length) {
  assert.ok(++rounds < 12, 'too many rounds'); await connect(c);
  if (cuts < 2) { await c.waitForTimeout(3300); await c.evaluate(() => nx.dev.drop()); cuts++; await c.waitForFunction(() => nx.dev.state === 'on'); await c.waitForFunction(() => globalThis.runs > 0, null, { timeout: 60000 }); await c.evaluate(() => nx.dev.disconnect()); await connect(c); }
  const r = await synced(c); m = await mail(c); assert.equal(m.length, 1); await leave(c); await connect(a); await synced(a); await leave(a); step(`portion ${rounds}: ${m[0].len} B, ${r.left} records, ${r.more} later`);
}
assert.ok(rounds > 1); assert.deepEqual(await keys(a), await keys(c));
} else if (part === 'protect') {
const ask = (p, cmd, t) => p.evaluate(([cmd, t]) => new Promise(ok => { const d = nx.dev, to = setTimeout(() => { d.removeEventListener('live', f); ok(null); }, 2500), f = e => { if (e.detail.data.t === t) { clearTimeout(to); d.removeEventListener('live', f); ok(e.detail.data); } }; d.addEventListener('live', f); d.send(cmd); }), [cmd, t]);
const a = await open(false), c = await open(true); await connect(a); await synced(a); await leave(a); await connect(c); await yes(c); await leave(c); await connect(a); await yes(a);
await a.evaluate(() => nx.store.addRecords(Array.from({ length: 30 }, (_, i) => ({ session: 'geheim', seq: i + 1, at: i, data: { t: 'ap', ssid: 'Heimnetz Muster', bssid: 'a0:b1:c2:d3:e4:f5' } })))); await leave(a); await connect(a); await synced(a);
let m = await mail(a); assert.equal(m.length, 1); const [{ to, from }] = m, bytes = Buffer.from(await a.evaluate(({ from }) => new Promise(ok => { const d = nx.dev, parts = [], g = e => parts.push(...e.detail.slice(4)); d.addEventListener('part', g); d.addEventListener('live', function f(e) { if (e.detail.data.t === 'fetch') { d.removeEventListener('live', f); d.removeEventListener('part', g); ok([parts, e.detail.data.len]); } }); d.send(`fetch ${from}`); }), m[0]).then(x => x[0]));
assert.equal(bytes.length, 0); await leave(a); step('the sender cannot fetch it back, only the recipient can');
// a phone that was not admitted: gets nothing, changes nothing
{ const x = await open(false), log = await x.evaluate(async ([to, from]) => {
    const s = (await (await fetch('/session')).text()).split(' '), w = new WebSocket(`ws://${location.host}/ws`), got = []; w.binaryType = 'arraybuffer'; await new Promise(r => w.onopen = r); w.onmessage = e => got.push(e.data.byteLength);
    const send = t => { const b = new TextEncoder().encode(t), o = new Uint8Array(b.length + 1); o[0] = 3; o.set(b, 1); w.send(o); }; const now = await (await fetch('/session')).text(), sess = now.split(' ')[0];
    for (const t of [`hello ${sess} 0`, `hello ${sess} 0 ${to} ${'0'.repeat(32)}`, `hello ${sess} 0 ${from} ${'a'.repeat(32)}`, 'ack 4294967295', 'info', 'mail', `maildel ${to} ${from}`, 'maildel all', `fetch ${from}`, `post ${to} 60 1 1`, 'db 999', `dbdel ${to}`, 'wifipass', 'mode 1', 'loss 5', 'stop', 'off', `open ${'0'.repeat(64)}`]) { send(t); await new Promise(r => setTimeout(r, 60)); }
    await new Promise(r => setTimeout(r, 1500)); const end = (await (await fetch('/session')).text()).split(' '); w.close(); return { got: got.length, state: end[4], same: end[0] === sess, first: [now.split(' ')[1], end[1]], fresh: s[2] !== end[2] }; }, [to, from]);
  assert.equal(log.got, 0); assert.equal(log.state, '1'); assert.ok(log.same && log.fresh); assert.equal(log.first[0], log.first[1]); await x.waitForTimeout(500); step('18 commands of a stranger: no answer, no effect'); }
// button B refuses, the next try with A works
const x = await open(true); await x.evaluate(() => { nx.dev.connect().catch(() => {}); }); await x.waitForFunction(() => nx.dev.state === 'asking'); while (!await get(url + 'press?peek')) await x.waitForTimeout(100); await get(url + 'press?b'); await x.waitForFunction(() => nx.dev.state === 'off' && /nicht mit Taste A/.test(nx.dev.error)); await x.evaluate(() => { nx.dev.wanted = false; }); step('refused with button B');
// another admitted phone: does not see, fetch, delete or replace parcels of others
await connect(x); await synced(x); assert.deepEqual(await mail(x), []); assert.equal((await ask(x, `fetch ${from}`, 'fetch')).len, 0); assert.deepEqual((await ask(x, `maildel ${to} ${from}`, 'mail')).list, []); await ask(x, 'maildel all', 'mail');
assert.equal((await ask(x, `post ${to} 60 1 1`, 'post')).at, 0); assert.equal((await ask(x, 'post deadbeef 60 1 1', 'post')).error, 'unknown_recipient'); assert.ok(!(await keys(x)).some(k => k.startsWith('geheim'))); await leave(x);
await connect(c); await synced(c); assert.equal((await keys(c)).filter(k => k.startsWith('geheim')).length, 30); step('another admitted phone could not touch the parcel, it arrived');
// admission withdrawn: the phone is out and is not asked by surprise
const gone = await x.evaluate(async () => (await nx.store.state()).self.id); const left = await ask(c, `dbdel ${gone}`, 'dbs'); assert.ok(!left.list.some(d => d.id === gone)); assert.equal(left.list.length, 2); await leave(c);
await x.evaluate(() => { nx.dev.connect().catch(() => {}); }); await x.waitForFunction(() => nx.dev.state === 'asking'); await get(url + 'press?b'); await x.waitForFunction(() => nx.dev.state === 'off'); step('admission withdrawn');
// unconfirmed measurements survive a restart and switching off
await connect(a); await a.evaluate(() => { nx.store.addRecords; nx.dev.disconnect(); }); await a.waitForTimeout(300); await connect(a); const before = (await keys(a)).length;
await a.evaluate(async () => { await nx.dev.send('loss 40'); await new Promise(r => setTimeout(r, 200)); nx.dev.wanted = false; nx.dev.drop(); }); await a.waitForTimeout(4500); await fetch(url + 'press?off').catch(() => {}); await a.waitForTimeout(6000); step('stick switched off with unconfirmed records');
await connect(a); await a.waitForFunction(() => new Set(nx.rows().filter(r => r.data.t === 'loss').map(r => r.seq + r.session)).size >= 40, null, { timeout: 20000 }); const l = await a.evaluate(() => nx.rows().filter(r => r.data.t === 'loss').map(r => r.data.i)); assert.equal(l.length, 40); assert.equal(new Set(l).size, 40); assert.equal(new Set((await a.evaluate(() => nx.rows().filter(r => r.data.t === 'loss').map(r => r.session)))).size, 1); step('all 40 arrived once, after switching off and on');
await a.waitForTimeout(500); assert.equal((await a.evaluate(async () => (await (await fetch('/session')).text()).split(' ')[7])).trim(), '-');
await a.evaluate(async () => { await nx.dev.send('loss 30'); await nx.dev.send('mode 0'); await new Promise(r => setTimeout(r, 200)); nx.dev.wanted = false; nx.dev.drop(); }); await a.waitForTimeout(9000); await connect(a); await a.waitForFunction(() => nx.rows().filter(r => r.data.t === 'loss').length >= 70, null, { timeout: 20000 }); assert.equal(await a.evaluate(() => nx.rows().filter(r => r.data.t === 'loss').length), 70); step('all 30 arrived once, after a restart');
} else {
const a = await open(false), c = await open(true); await connect(a); await a.evaluate(() => nx.run('loss 60', 'x')); await synced(a); await leave(a);
await connect(c); await c.evaluate(() => nx.run('loss 60', 'x')); await yes(c); await leave(c); await connect(a); await yes(a); await leave(a); await connect(c); await synced(c); await leave(c); step('both paired');
// 6. a restart of the stick keeps the parcel; an emptied browser gets everything back after consent
await remote(c, 'Nach Neustart'); await connect(c); await synced(c); await c.evaluate(() => nx.dev.send('mode 1')); await c.waitForTimeout(6000); await leave(c); await connect(c); await synced(c); assert.equal((await mail(c)).length, 1); await leave(c);
await connect(a); await synced(a); assert.ok((await names(a)).includes('Nach Neustart')); await leave(a); step('parcel survived the restart');
const e = await open(false); await connect(e); await yes(e); await leave(e); await connect(c); await yes(c); await leave(c); await connect(e); const back = await synced(e); assert.ok(back.got.added > 100, JSON.stringify(back)); await leave(e); step(`emptied browser: ${back.got.added} records back`);
// 7. emptying the buffer and withdrawing consent
await connect(c); await synced(c); await nav(c, 'daten'); await c.click('text=Zwischenspeicher leeren'); await c.waitForTimeout(3000); assert.deepEqual(await mail(c), []); await c.click('text=Abgleich beenden'); await c.waitForTimeout(3500); await remote(c, 'Geheim'); await leave(c); await connect(c); await synced(c); assert.deepEqual(await mail(c), []);
}
await b.close(); console.log(process.exitCode ? 'FAILED' : 'OK');
