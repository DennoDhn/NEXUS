// The published page as it is: security policy active, offline start, storage. usage: node hosted.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const hits = [], srv = createServer((q, r) => { hits.push(q.url); const f = { '/nexus/': ['index.html', 'text/html'], '/nexus/sw.js': ['sw.js', 'text/javascript'] }[q.url]; if (!f) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': f[1] }).end(readFileSync(new URL(`../../docs/${f[0]}`, import.meta.url))); }).listen(0);
const url = `http://localhost:${srv.address().port}/nexus/`, b = await chromium.launch(), c = await b.newContext(), p = await c.newPage(); p.setDefaultTimeout(10000); const errors = [];
p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto(url); await p.waitForSelector('body[data-ready]'); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(500);
await p.evaluate(() => nx.store.addRecords([{ session: 'x', seq: 1, at: 1, data: { t: 'loss', i: 1 } }]));
for (const t of ['funde', 'ir', 'test', 'daten', 'start']) await p.click(`nav button[data-tab=${t}]`);
await p.reload(); await p.waitForSelector('body[data-ready]'); assert.deepEqual([...new Set(hits)].filter(u => !/favicon/.test(u)).sort(), ['/nexus/', '/nexus/sw.js']);
srv.close(); srv.closeAllConnections(); await p.reload(); await p.waitForSelector('body[data-ready]'); assert.equal(await p.evaluate(() => nx.rows().length), 1);
assert.deepEqual(errors.filter(e => !/favicon|404/.test(e)), []); await b.close(); console.log('OK offline start, data kept, only', new Set(hits), errors);
