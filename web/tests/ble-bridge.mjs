// Hosted page + Web Bluetooth code path. The radio is replaced by a bridge to the firmware in QEMU; real Bluetooth is NOT covered.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fakeBluetooth, flags } from './bridge.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const base = process.argv[2], b = await chromium.launch({ args: flags }), p = await (await b.newContext({ bypassCSP: true })).newPage(); p.setDefaultTimeout(12000);
p.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
await p.route('**/full', r => r.fulfill({ contentType: 'text/html', body: readFileSync(new URL('../../docs/index.html', import.meta.url), 'utf8') }));
await p.addInitScript(fakeBluetooth);
await p.goto(base + 'full'); await p.waitForSelector('body[data-ready]'); await p.click('#conn'); await p.waitForFunction(() => nx.dev.state === 'on');
const loss = await p.evaluate(() => nx.lossTest(200, 3)); console.log(await p.evaluate(() => JSON.stringify([nx.dev.state, nx.dev.error, opens, nx.dev.pending.length, nx.rows().slice(-3).map(r=>r.data)]))); console.log('loss', JSON.stringify(loss), JSON.stringify(await p.evaluate(() => nx.dev.rx.stats))); assert.equal(loss.missing, 0);
await p.evaluate(() => nx.dev.sendIr({ hz: 38000, us: Array(1023).fill(560) })); await p.waitForFunction(() => nx.rows().some(r => r.data.t === 'ir'));
assert.equal(await p.evaluate(() => nx.rows().findLast(r => r.data.t === 'ir').data.count), 1023); console.log('longest write', await p.evaluate(() => maxWrite), 'connections', await p.evaluate(() => opens));
await b.close(); console.log(process.exitCode ? 'FAILED' : 'OK');
