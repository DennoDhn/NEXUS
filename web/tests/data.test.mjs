import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadVendors, vendor, security, buildExport, camera, summarize } from '../src/data.js';
loadVendors(JSON.parse(readFileSync(new URL('../data/vendors.json', import.meta.url))));
const ap = { t: 'ap', bssid: '00:00:0c:11:22:33', ssid: 'Familie Muster', rsn: 1, wpa1: 0, privacy: 1, akm: 1 << 2 | 1 << 8, dev: 'Kamera Flur', model: 'X', mfr: 'Y' };
const row = d => ({ session: 'abcd1234', seq: 1, at: 1, data: d });
test('vendor and security', () => {
  assert.match(vendor('00:00:0c:11:22:33').name, /cisco/i); assert.ok(vendor('02:00:0c:11:22:33').random);
  assert.equal(security(ap).text, 'WPA2/WPA3'); assert.equal(security({ privacy: 0 }).level, 2); assert.equal(security({ privacy: 1 }).text, 'WEP (gebrochen)');
});
test('shared export contains no address, network name or device name', () => {
  const s = JSON.stringify(buildExport([row(ap), row({ t: 'bt', addr: 'aa:bb:cc:dd:ee:ff', name: 'Annas iPhone', company: 76 }), row({ t: 'host', mac: 'a0:b1:c2:d3:e4:f5', ip: '192.168.1.5', ports: [554] })], { shared: true }));
  for (const x of ['Muster', '11:22:33', 'Annas', 'dd:ee', 'Flur', 'd3:e4', 'abcd1234']) assert.ok(!s.includes(x), x);
  assert.match(s, /Netz-\d/); assert.match(JSON.stringify(buildExport([row(ap)], { shared: false })), /Muster/);
});
test('camera hint needs a reason, summary keeps history', () => {
  assert.deepEqual(camera({ vendor: 'AVM', ports: [80] }), []); assert.equal(camera({ vendor: 'Hangzhou Hikvision', ports: [554] }).length, 2);
  const s = summarize([row(ap), { ...row({ ...ap, ssid: 'neu' }), at: 9 }]); assert.equal(s.ap[0].seen, 2); assert.equal(s.ap[0].first, 1); assert.equal(s.ap[0].ssid, 'neu');
});
