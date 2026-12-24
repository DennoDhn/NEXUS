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
assert.deepEqual(errors.filter(e => !/favicon|404/.test(e)), []); 
// iOS may cut the connection to its database service while the page is open: nothing may be lost or doubled.
const cut = await p.evaluate(async () => {
  const real = IDBDatabase.prototype.transaction; let n = 0; const add = seq => nx.store.addRecords([{ session: 'cut', seq, at: seq, data: { t: 'loss', i: seq } }]);
  IDBDatabase.prototype.transaction = function (...a) { if (n++ === 0) throw new DOMException('Connection to Indexed Database server lost', 'UnknownError'); return real.apply(this, a); }; await add(1);
  n = 0; IDBDatabase.prototype.transaction = function (...a) { const t = real.apply(this, a); if (n++ === 0) queueMicrotask(() => { try { t.abort(); } catch {} }); return t; }; await Promise.all([add(2), add(3), add(4)]);
  IDBDatabase.prototype.transaction = real; return (await nx.store.allRecords()).filter(r => r.session === 'cut').map(r => r.seq);
}); assert.deepEqual(cut, [1, 2, 3, 4]);
await b.close();
// Change of the Pages folder: first published at /NEXUS/docs/, now at /NEXUS/. Same domain, so the same storage.
{
  let phase = 1; const dir = new URL('../../docs/', import.meta.url), type = f => f.endsWith('js') ? 'text/javascript' : 'text/html';
  const site = createServer((q, r) => { let f = q.url.replace(/^\/NEXUS\//, ''); if (phase === 1) f = f.startsWith('docs/') ? f.slice(5) : 'x'; if (f === '' || f.endsWith('/')) f += 'index.html'; try { const d = readFileSync(new URL(f, dir)); r.writeHead(200, { 'content-type': type(f) }).end(d); } catch { r.writeHead(404).end('404'); } }).listen(0);
  const o = `http://localhost:${site.address().port}/NEXUS/`, br = await chromium.launch(), q = await (await br.newContext()).newPage(); q.setDefaultTimeout(10000);
  await q.goto(o + 'docs/'); await q.waitForSelector('body[data-ready]'); await q.evaluate(() => navigator.serviceWorker.ready); const id = await q.evaluate(async () => { await nx.store.addRecords([{ session: 'alt', seq: 1, at: 1, data: { t: 'loss', i: 1 } }]); await nx.store.putRemote({ id: 'r', name: 'TV', buttons: [] }); return (await nx.store.state()).self.id; });
  phase = 2; await q.goto(o); await q.waitForSelector('body[data-ready]'); const seen = () => q.evaluate(async () => [(await nx.store.state()).self.id, nx.rows().length, (await nx.store.remotes()).length]); assert.deepEqual(await seen(), [id, 1, 1]);
  await q.goto(o + 'docs/'); await q.waitForURL(o); await q.waitForSelector('body[data-ready]'); assert.deepEqual(await seen(), [id, 1, 1]); await br.close(); site.close(); console.log('address change keeps the data, the old address forwards');
}
console.log('OK offline start, data kept, only', new Set(hits), errors);
