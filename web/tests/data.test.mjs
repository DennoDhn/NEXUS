import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadVendors, vendor, security, assess, buildExport, camera, runs, collect, compare, advert, dns, announced, report } from '../src/data.js';
loadVendors(JSON.parse(readFileSync(new URL('../data/vendors.json', import.meta.url))));
const ap = { t: 'ap', bssid: '00:00:0c:11:22:33', ssid: 'Familie Muster', ch: 6, width: 20, rssi: [-70, -60, -50], n: 9, passes: 3, rsn: 1, wpa1: 0, privacy: 1, akm: 1 << 2 | 1 << 8, cipher: 1 << 4, pmf: [1, 0], dev: 'Kamera Flur', model: 'X', mfr: 'Y' };
const wifi = { t: 'wifi', err: 0, ms: 1, passes: 3, planned: 3, dropped: 0 }, bt = { t: 'bt', addr: 'cc:bb:cc:dd:ee:ff', kind: 'static', rssi: [-80, -70, -60], n: 4, connectable: 1, adv: '0201060aff4c001005031811223344', rsp: '0d09416e6e6173206950686f6e65' };
const session = (s, l, at = 1000) => [{ t: 'begin', cmd: 'all', arg: 2, mode: 0, fw: '0.4.0' }, ...l, { t: 'done', cmd: 'all', stopped: 0 }].map((d, i) => ({ k: `${s}/${i + 1}`, session: s, seq: i + 1, at, data: d }));
const hex = b => Buffer.from(b).toString('hex'), nm = s => [...s.split('.').flatMap(x => [Buffer.byteLength(x), ...Buffer.from(x)]), 0], rr = (n, type, d) => [...n, 0, type, 0, 1, 0, 0, 0, 120, d.length >> 8, d.length & 255, ...d], msg = (...r) => hex([0, 0, 0x84, 0, 0, 0, 0, r.length, 0, 0, 0, 0, ...r.flat()]);
const secret = [{ t: 'host', mac: 'a0:b1:c2:d3:e4:f5', ip: '192.168.77.5', ports: [554], gateway: 0 }, { t: 'mdns', ip: '192.168.77.5', raw: msg(rr(nm('_ipp._tcp.local'), 12, nm('Drucker Oma._ipp._tcp.local'))) }, { t: 'net', ip: '192.168.77.9', gw: '192.168.77.1', dns: '192.168.77.1', bssid: '00:00:0c:11:22:33', rssi: -50, prefix: 24 }, { t: 'net_end', hosts: 1, complete: 1 }, { t: 'unreadable', text: 'Geheimer Text' }, { t: 'neu', irgendwas: 'Unbekannter Text', tief: { langer_schluesselname: 1, a: 'Text' }, liste: ['Listentext', 3] }];
test('vendor and security', () => {
  assert.match(vendor('00:00:0c:11:22:33').name, /cisco/i); assert.ok(vendor('02:00:0c:11:22:33').random);
  assert.equal(security(ap).text, 'WPA2/WPA3'); assert.equal(security({ privacy: 0 }).level, 2); assert.equal(security({ privacy: 1 }).text, 'WEP (gebrochen)'); assert.equal(security({ rsn: 1, akm: 4, cipher: 1 << 2 }).level, 1); assert.equal(security({ rsn: 1, akm: 1 << 9 }).text, 'WPA3');
  assert.ok(assess(ap).every(x => x.length === 3 && x[2]));
});
test('shared export contains no address, network name, device name or unknown text', () => {
  const rows = session('abcd1234', [wifi, ap, bt, ...secret]), list = runs(rows), notes = new Map([['a0:b1:c2:d3:e4:f5', { name: 'Omas Drucker', text: 'steht im Keller' }], [list[0].id, { name: 'Bei Tante Erna' }]]), diag = secret.map((d, i) => ({ session: 'abcd1234', seq: i, at: 1, data: d }));
  const s = JSON.stringify(buildExport(list, { shared: true, notes, diag }));
  for (const x of ['Muster', '11:22:33', 'Annas', 'dd:ee', 'Flur', 'd3:e4', 'abcd1234', '192.168', 'Oma', 'Keller', 'Erna', 'Geheimer', 'Unbekannter', 'Listentext', 'langer', '416e6e6173']) assert.ok(!s.includes(x), x);
  assert.match(s, /Netz-1/); assert.match(s, /_ipp/); assert.match(s, /not_checked/); const full = JSON.stringify(buildExport(list, { shared: false, notes })); for (const x of ['Muster', 'Annas', 'Omas Drucker', 'Keller', 'Erna', 'Drucker Oma']) assert.ok(full.includes(x), x);
  notes.get('a0:b1:c2:d3:e4:f5').own = true; const own = JSON.stringify(buildExport(list, { shared: true, own: true, notes })); assert.ok(own.includes('Omas Drucker') && own.includes('a0:b1') && !own.includes('Muster') && !own.includes('Annas') && !own.includes('Keller'));
});
test('camera hint needs a reason', () => { assert.deepEqual(camera({ vendor: 'AVM', ports: [80] }), []); assert.equal(camera({ vendor: 'Hangzhou Hikvision', ports: [554] }).length, 2); });
test('investigations are found, their quality is judged, old data still shows', () => {
  const rows = [...session('a', [wifi, ap]), ...session('b', [{ ...wifi, passes: 1 }, ap], 5000).slice(0, -1), { session: 'c', seq: 5, at: 1, data: { t: 'bt', addr: '00:00:0c:00:00:01', rssi: -50, name: 'Alt', company: 76, kind: 'public' } }], l = runs(rows);
  assert.deepEqual(l.map(r => r.id), ['b/1', 'a/1', 'c/0']); assert.equal(l[0].q.level, 1); assert.ok(l[0].q.notes.some(n => /Kein Ende/.test(n)) && l[0].q.notes.some(n => /1 von 3/.test(n))); assert.equal(l[1].q.level, 0); assert.ok(l[1].q.missing.includes('Bluetooth')); assert.equal(l[1].keys.length, 4);
  const c = collect(l); assert.equal(c.ap[0].seen, 2); assert.equal(c.ap[0].history.length, 2); assert.equal(c.bt[0].name, 'Alt'); assert.deepEqual(c.bt[0].companies, [76]); assert.ok(report(l[1]).length >= 3);
});
test('comparison names only what both have measured', () => {
  const [b, a] = runs([...session('a', [wifi, ap, { ...ap, bssid: '00:00:0c:00:00:09' }]), ...session('b', [wifi, { ...ap, ch: 11, rssi: [-90, -75, -70] }, bt, { t: 'bt_end' }], 5000)]), c = compare(a, b);
  assert.deepEqual(Object.keys(c), ['ap']); assert.equal(c.ap.gone.length, 1); assert.equal(c.ap.added.length, 0); assert.deepEqual(c.ap.changed[0].changes, ['Kanal: 6 → 11', 'Pegel: -60 → -75 dBm']);
});
test('Bluetooth announcements', () => {
  const x = advert(bt.adv, bt.rsp); assert.equal(x.name, 'Annas iPhone'); assert.deepEqual(x.companies, [76]);
  const y = advert('03020f180319c1000 20af4'.replace(' ', ''), '1106' + '9ecadc240ee5a9e093f3a3b50100406e'); assert.deepEqual(y.services, ['Akkustand']); assert.equal(y.look, 'Uhr'); assert.equal(y.tx, -12); assert.ok(y.uuids.includes('6e400001-b5a3-f393-e0a9-e50e24dcca9e'));
  assert.ok(advert('09ff4c').cut); for (let i = 0; i < 50000; i++) advert(hex(Array.from({ length: Math.random() * 31 }, () => Math.random() * 256)));
});
test('DNS answers of devices', () => {
  const inst = nm('Wohnzimmer._googlecast._tcp.local'), raw = msg(rr(nm('_googlecast._tcp.local'), 12, inst), rr(inst, 16, ['md=Chromecast', 'fn=Fernseher oben'].flatMap(s => [s.length, ...Buffer.from(s)])));
  const a = announced([{ t: 'mdns', raw }, { t: 'upnp', name: 'Box &amp; &#x41;', mfr: 'AVM', model: 'FRITZ!Box', number: '7590' }]); assert.deepEqual(a.names, ['Wohnzimmer', 'Fernseher oben', 'Box & A']); assert.equal(a.model, 'Chromecast'); assert.equal(a.mfr, 'AVM'); assert.deepEqual(a.services, ['_googlecast', 'UPnP']);
  assert.deepEqual(dns(hex([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0xc0, 12, 0, 12])), []);                       // pointer to itself must not hang
  const good = Buffer.from(raw, 'hex'); for (let i = 0; i < 50000; i++) { const b = Buffer.from(good); for (let k = 0; k < 4; k++) b[Math.random() * b.length | 0] = Math.random() * 256; announced([{ t: 'mdns', raw: hex(b.subarray(0, Math.random() * b.length)) }]); }
});
