// Browser <-> real firmware in QEMU. usage: node e2e.mjs http://localhost:8180/ [screenshot folder]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { connect } from './helper.mjs';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const [url, shots] = process.argv.slice(2), b = await chromium.launch(), ctx = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, locale: 'de-DE' }), p = await ctx.newPage(); p.setDefaultTimeout(12000);
p.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; }); p.on('dialog', d => d.accept('Testgerät'));
const nav = t => p.click(`nav button[data-tab=${t}]`), shot = n => shots && p.screenshot({ path: `${shots}/${n}.png`, fullPage: true });
await p.goto(url); await p.waitForSelector('body[data-ready]'); await connect(p, url);
await p.waitForFunction(() => document.querySelector('main').innerText.includes('Firmware')); await p.waitForTimeout(400); await shot('start');
const th = await p.evaluate(async () => { await nx.run('through 5', 'x'); return { r: nx.rows().findLast(r => r.data.t === 'through').data, fill: nx.dev.fill, st: nx.dev.rx.stats }; });
console.log('through', JSON.stringify(th)); assert.ok(th.fill >= th.r.records);
const loss = await p.evaluate(() => nx.lossTest(300, 5)); console.log('loss', JSON.stringify(loss), JSON.stringify(await p.evaluate(() => nx.dev.rx.stats))); assert.equal(loss.missing, 0);
await nav('ir'); await p.fill('input[type=search]', 'samsung tv'); await p.waitForTimeout(200); await shot('ir-suche');
await p.click('text=Übernehmen >> nth=0'); await p.waitForSelector('.keys button'); await shot('ir'); const before = await p.evaluate(() => nx.rows().filter(r => r.data.t === 'ir').length);
await p.locator('.keys button').first().click(); await p.waitForFunction(n => nx.rows().filter(r => r.data.t === 'ir').length > n, before);
const ir = await p.evaluate(() => nx.rows().findLast(r => r.data.t === 'ir').data); console.log('ir', JSON.stringify(ir)); assert.ok(ir.count > 0);
await p.click('text=Bearbeiten'); await p.locator('text=Favorit').first().click(); await shot('ir-bearbeiten'); await p.click('text=Fertig'); await p.click('text=Alle Geräte'); assert.ok(await p.isVisible('text=Favoriten')); await shot('ir-liste');
await nav('daten'); await p.click('text=Technische Messreihe'); await shot('diagnose'); await nav('daten');
// two investigations with invented devices: names are never treated as HTML, comparison and notes work
await p.evaluate(async () => {
  const adv = '02010607095369656b6f0aff4c0010050318', rec = (s, l) => l.map((d, i) => ({ session: s, seq: i + 1, at: Date.now() + (s === 'zwei' ? 1000 : 0), data: d }));
  const ap = o => ({ t: 'ap', bssid: '00:00:0c:00:00:01', ssid: 'Heimnetz', ch: 6, width: 20, rssi: [-70, -60, -50], sd: 3.1, n: 30, passes: 3, ht: 1, he: 0, privacy: 1, rsn: 1, wpa1: 0, akm: 4, cipher: 16, pmf: [0, 0], mfr: '', model: '', dev: '', ...o }), stat = { t: 'wifi', err: 0, ms: 9000, passes: 3, planned: 3, aps: 2, mgmt_frames: 400, dropped: 0 };
  await nx.store.addRecords([...rec('eins', [{ t: 'begin', cmd: 'all', arg: 2, mode: 0, fw: 'x' }, stat, ap({ ssid: '<img src=x onerror=alert(1)>', stations: 4, util: 31, wps: 1 }), ap({ bssid: '00:00:0c:00:00:02', rsn: 0, privacy: 0, akm: 0, dev: 'IP Camera' }), { t: 'bt', addr: '5a:00:00:00:00:01', kind: 'private', rssi: [-80, -71, -65], n: 9, connectable: 1, adv, rsp: '' }, { t: 'bt_end', rc: 0, seconds: 18, packets: 9, unique: 1, dropped: 0 }, { t: 'done', cmd: 'all', stopped: 0 }]),
    ...rec('zwei', [{ t: 'begin', cmd: 'all', arg: 2, mode: 0, fw: 'x' }, stat, ap({ ssid: '<img src=x onerror=alert(1)>', ch: 11 }), ap({ bssid: '00:00:0c:00:00:03', ssid: 'Neu' }), { t: 'net', ip: '192.168.1.9', gw: '192.168.1.1', prefix: 24, rssi: -50 }, { t: 'line', sent: 30, lost: 1, ms: [2, 5, 40], rssi: -50 }, { t: 'host', ip: '192.168.1.20', mac: 'a0:b1:c2:d3:e4:f5', gateway: 0, ports: [554] }, { t: 'upnp', ip: '192.168.1.20', name: 'Türkamera', mfr: 'Muster', model: 'K1', number: '', type: '', server: '' }, { t: 'net_end', hosts: 1, complete: 1 }, { t: 'done', cmd: 'all', stopped: 0 }])]);
});
await p.reload(); await p.waitForSelector('body[data-ready]'); await p.waitForSelector('text=Letztes Ergebnis'); await shot('start-ergebnis'); assert.equal(await p.locator('main img').count(), 0);
await p.click('text=Mit vorheriger vergleichen'); await p.waitForSelector('text=Kanal: 6 → 11'); await p.waitForSelector('h3:text("Neu (1)")'); await p.waitForSelector('h3:text("Nicht mehr empfangen (1)")'); await shot('vergleich');
await nav('funde'); await shot('funde'); await p.click('.item >> nth=0'); await shot('geraet-wlan'); await p.fill('input[name=title2]', 'Mein Router'); await p.check('input[name=own]'); await p.selectOption('select[name=type]', 'Router'); await p.click('form button:text("Speichern")'); await p.waitForSelector('h2:text("Mein Router")'); await nav('funde');
await p.check('text=Nur eigene Geräte'); await p.waitForSelector('text=1 von 2'); assert.ok(await p.isVisible('text=Mein Router')); await p.uncheck('text=Nur eigene Geräte'); await p.fill('input[type=search]', 'neu'); await p.waitForSelector('text=1 von 2'); await p.fill('input[type=search]', '');
await p.click('.seg button:text("Heimnetz")'); assert.ok(await p.isVisible('text=Mögliche Kamera')); await p.click('.item:has-text("Türkamera")'); await shot('geraet-heim');
await nav('daten'); await shot('daten'); await p.click('section:has-text("Untersuchungen (") .item >> nth=1'); await p.waitForSelector('text=Untersuchung löschen'); await shot('untersuchung'); await p.click('text=Untersuchung löschen'); await p.waitForSelector('text=Gelöscht'); assert.equal(await p.evaluate(() => nx.rows().filter(r => r.session === 'eins').length), 0); assert.equal(await p.evaluate(() => nx.rows().filter(r => r.session === 'zwei').length), 10);
await p.reload(); await p.waitForSelector('body[data-ready]'); const n = await p.evaluate(() => nx.rows().length); assert.ok(n > 300); await p.reload(); await p.waitForSelector('body[data-ready]'); assert.equal(await p.evaluate(() => nx.rows().length), n); console.log('after reload', n, 'records kept');
await connect(p, url); console.log('missing after reload', await p.evaluate(() => nx.dev.rx.stats.droppedAtSource));
await b.close(); console.log(process.exitCode ? 'FAILED' : 'OK');
