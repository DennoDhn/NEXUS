// Two separate browser databases on one stick (firmware in QEMU). usage: node sync-e2e.mjs http://localhost:8180/ [screenshots]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fakeBluetooth, flags } from './bridge.mjs';
import { connect as link } from './helper.mjs';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const [url, shots] = process.argv.slice(2), b = await chromium.launch({ args: flags }), html = readFileSync(new URL('../../docs/index.html', import.meta.url), 'utf8');
const open = async (hosted, opt = {}) => {
  const c = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, locale: 'de-DE', bypassCSP: hosted && !opt.csp, serviceWorkers: 'block' }), p = await c.newPage(); p.setDefaultTimeout(12000);
  p.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; }); p.on('dialog', d => d.accept('Testgerät'));
  if (hosted) { await p.route('**/full', r => r.fulfill({ contentType: 'text/html', body: html })); if (!opt.csp) await p.addInitScript(fakeBluetooth); }
  else await p.addInitScript(() => Object.defineProperty(globalThis, 'isSecureContext', { value: false }));       // as on http://192.168.4.1
  if (opt.before) { await p.route('**/seed', r => r.fulfill({ contentType: 'text/html', body: 'x' })); await p.goto(url + 'seed'); await p.evaluate(opt.before); }
  await p.goto(url + (hosted ? 'full' : '')); await p.waitForSelector('body[data-ready]'); return p;
};
const connect = p => link(p, url);
const leave = async p => { await p.waitForTimeout(2500); await p.evaluate(() => nx.dev.disconnect()); };
const nav = (p, t) => p.click(`nav button[data-tab=${t}]`), keys = p => p.evaluate(async () => (await nx.store.allRecords()).map(r => r.k).sort()), shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png`, fullPage: true });
const adopt = async (p, q) => { await nav(p, 'ir'); await p.fill('input[type=search]', q); await p.click('text=Übernehmen >> nth=0'); await p.waitForSelector('.keys button'); await p.click('text=Alle Geräte'); };
const copyOut = async p => { await nav(p, 'daten'); await p.click('button:text("Alles sichern")'); const t = await p.locator('main textarea[readonly]').inputValue(); await p.click('text=Ja, erledigt'); return t; };
const pasteIn = async (p, t) => { await nav(p, 'daten'); await p.evaluate(() => { document.querySelector('#toast').hidden = true; }); if (!await p.isVisible('textarea[name=text]')) await p.click('summary:text("als Text")'); await p.fill('textarea[name=text]', t); await p.click('form button:text("Zusammenführen")'); await p.waitForSelector('#toast:not([hidden])'); return p.locator('#toast').innerText(); };

// 1. measure in Safari on the stick, one remote
const a = await open(false); await connect(a); await a.evaluate(() => nx.run('loss 40', 'x')); await adopt(a, 'panasonic viera'); await nav(a, 'start'); await shot(a, 'sync-stick'); await a.waitForSelector('text=Sicherung empfohlen'); await leave(a);
// 2. the Bluetooth browser notices the gap
const c = await open(true); await connect(c); await c.evaluate(() => nx.run('loss 15', 'x')); await adopt(c, 'lg grundtasten'); await nav(c, 'start'); await c.waitForSelector('text=Safari am Stick'); await shot(c, 'sync-warnung'); await nav(c, 'daten'); await shot(c, 'sync-daten');
// 3. merge there: nothing missing, nothing twice
const own = await keys(c), fromA = await copyOut(a), ka = await keys(a); console.log(await pasteIn(c, fromA)); const kc = await keys(c);
for (const k of [...own, ...ka]) assert.ok(kc.includes(k), k); assert.equal(new Set(kc).size, kc.length);
assert.match(await pasteIn(c, fromA), /^0 Einträge neu/); await nav(c, 'start'); await c.waitForFunction(() => !document.body.innerText.includes('Daten an mehreren Orten')); await nav(c, 'daten'); assert.ok(await c.isVisible('text=Hier vollständig enthalten'));
// 4. and back: both databases hold the same
const back = await c.evaluate(async () => JSON.stringify(await nx.store.dump('t'))); await leave(c); console.log(await pasteIn(a, back));
assert.deepEqual(await keys(a), (JSON.parse(back)).records.map(r => r.k).sort()); const names = p => p.evaluate(async () => (await nx.store.docs()).filter(r => r.buttons).map(r => r.name).sort()); assert.deepEqual(await names(a), await names(c)); console.log('both', (await keys(a)).length, 'records', await names(a));
// 5. a damaged file changes nothing
const n = (await keys(a)).length; assert.match(await pasteIn(a, back.slice(0, -40)), /unvollständig/); const bad = JSON.parse(back); bad.records.push({}); assert.match(await pasteIn(a, JSON.stringify(bad)), /beschädigt/); assert.equal((await keys(a)).length, n);
// 6. emptied browser storage is noticed, the backup brings everything back
const e = await open(false); await connect(e); await e.waitForSelector('text=Speicher geleert'); await shot(e, 'sync-geleert'); await pasteIn(e, back); const full = await keys(e); for (const k of kc) assert.ok(full.includes(k)); await leave(e);
// 7. data of version 0.2.0 survives the update
const old = await open(false, { before: () => new Promise(ok => { const r = indexedDB.open('nexus', 1); r.onupgradeneeded = () => { const s = r.result.createObjectStore('records', { autoIncrement: true }); r.result.createObjectStore('remotes', { keyPath: 'id' }).add({ id: 'x', name: 'Alt', buttons: [] }); r.result.createObjectStore('kv'); for (let i = 1; i < 30; i++) s.add({ session: 'old', seq: i, at: i, data: { t: 'loss', i } }); }; r.onsuccess = () => { r.result.close(); ok(); }; }) });
assert.equal((await keys(old)).length, 29); assert.deepEqual(await names(old), ['Alt']); assert.equal(await old.evaluate(() => nx.store.state().then(s => s.self.n)), 30);
// 8. the hosted page cannot contact any server
const s = await open(true, { csp: true }); assert.equal(await s.evaluate(() => fetch('/session').then(() => 'sent', () => 'blocked')), 'blocked'); assert.equal(await s.evaluate(() => { try { return navigator.sendBeacon('/x', 'y') ? new Promise(ok => { document.addEventListener('securitypolicyviolation', () => ok('blocked')); setTimeout(() => ok('sent'), 800); }) : 'blocked'; } catch { return 'blocked'; } }), 'blocked');
await nav(s, 'ir'); await s.selectOption('select >> nth=1', 'Hisense'); await s.click('text=Passende Fernbedienung suchen'); await shot(s, 'ir-finder'); await s.click('text=Nächster Code'); await s.click('text="Reagiert"'); await s.waitForSelector('.keys button'); assert.ok(await s.locator('.keys button').count() > 5); await shot(s, 'ir-hisense');
await b.close(); console.log(process.exitCode ? 'FAILED' : 'OK');
