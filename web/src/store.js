// Everything lives in the phone's IndexedDB. A record is confirmed to the stick only after its transaction completed.
// Browsers keep one database per app and address. Each database therefore has an identity and counts its own changes,
// so that two databases can be compared (see sync.js) and merged without loss and without duplicates.
import { planRemote, keyOf } from './sync.js';
let db;
const newId = () => crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let args, reopening;
export async function open(kind = 'w', name = 'nexus') {
  args = [kind, name]; db = await new Promise((ok, no) => {
    const r = indexedDB.open(name, 2);
    r.onupgradeneeded = e => {
      const d = r.result, t = r.transaction;
      if (e.oldVersion < 1) { d.createObjectStore('remotes', { keyPath: 'id' }); d.createObjectStore('kv'); }
      const rec = d.createObjectStore('rec', { keyPath: 'k' }), self = { id: newId(), kind, n: 0 }, done = () => t.objectStore('kv').put(self, 'self');
      if (e.oldVersion < 1) { done(); return; }
      t.objectStore('records').openCursor().onsuccess = c => {                 // version 0.2.0 kept records without identity
        const x = c.target.result;
        if (x) { self.n++; rec.put({ ...x.value, k: keyOf(x.value), o: self.id, n: self.n }); x.continue(); } else {
          d.deleteObjectStore('records');
          t.objectStore('remotes').openCursor().onsuccess = c2 => { const y = c2.target.result; if (y) { if (!y.value.v) y.update({ ...y.value, v: { [self.id]: ++self.n } }); y.continue(); } else done(); };
        }
      };
    };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('NEXUS ist noch in einem anderen Tab offen. Schließe ihn und lade neu'));
  });
  const mine = db; mine.onversionchange = () => mine.close(); mine.onclose = () => { if (db === mine) db = null; };
}
/** One atomic transaction. fn may await requests of this transaction only, and may run twice: iOS sometimes drops the connection
 * to its database service while the page is open. The aborted transaction left nothing behind, so it is repeated once on a new connection. */
async function tx(stores, mode, fn) {
  try { return await once(stores, mode, fn); }
  catch (e) { if (db && !['InvalidStateError', 'UnknownError', 'AbortError'].includes(e?.name)) throw e; reopening ??= (async () => { try { db?.close(); } catch { /* gone */ } await open(...args); })().finally(() => { reopening = null; }); await reopening; return once(stores, mode, fn); }
}
async function once(stores, mode, fn) {
  if (!db) throw new DOMException('Datenbank getrennt', 'InvalidStateError');
  const t = db.transaction(stores, mode, { durability: 'strict' }), end = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error ?? new Error('Speichern abgebrochen')); });
  let out; try { out = await fn(...[stores].flat().map(s => t.objectStore(s))); } catch (e) { end.catch(() => {}); try { t.abort(); } catch { /* already over */ } throw e; }
  await end; return out;
}
/** Returns for each record whether it was new. A record can arrive twice if its confirmation got lost. */
export const addRecords = list => tx(['rec', 'kv'], 'readwrite', async (rec, kv) => {
  const self = await req(kv.get('self'));
  const fresh = []; for (const x of list) { x.k ??= keyOf(x); const is = await req(rec.getKey(x.k)) === undefined; fresh.push(is); if (is) { x.o = self.id; x.n = ++self.n; rec.add(x); } }
  kv.put(self, 'self'); return fresh;
});
const byTime = (a, b) => a.at - b.at || (a.o === b.o ? a.n - b.n : a.o < b.o ? -1 : 1);
export const allRecords = async () => (await tx('rec', 'readonly', s => req(s.getAll()))).sort(byTime);
export const clearRecords = () => tx('rec', 'readwrite', s => req(s.clear()));
export const dropRecords = keys => tx('rec', 'readwrite', async s => { for (const k of keys) await req(s.delete(k)); });
/** Documents: remote controls {id, name, buttons} and notes {id: 'n:…', name, text, own, type} about a device address or an investigation. */
export const docs = async () => (await tx('remotes', 'readonly', s => req(s.getAll()))).filter(r => !r.deleted);
const change = make => tx(['remotes', 'kv'], 'readwrite', async (s, kv) => { const self = await req(kv.get('self')), r = make(); const old = await req(s.get(r.id)); r.v = { ...old?.v, ...r.v, [self.id]: ++self.n }; s.put(r); kv.put(self, 'self'); });
export const putDoc = r => change(() => r);
export const delDoc = id => change(() => ({ id, deleted: true }));              // kept as a marker, else a merge would bring it back
export const kvGet = k => tx('kv', 'readonly', s => req(s.get(k)));
/** Existing value, or the one made now. Two open tabs agree on the same value. */
export const kvInit = (k, make) => tx('kv', 'readwrite', async s => { const v = await req(s.get(k)); if (v !== undefined) return v; const n = make(); await req(s.put(n, k)); return n; });
export const kvSet = (k, v) => tx('kv', 'readwrite', s => req(s.put(v, k)));
/** {self: {id, kind, n}, seen: {id: n}}: what this database contains of itself and of others. */
export const state = () => tx('kv', 'readonly', async s => ({ self: await req(s.get('self')), seen: await req(s.get('seen')) ?? {} }));
export const dump = app => tx(['rec', 'remotes', 'kv'], 'readonly', async (rec, rem, kv) => {
  const self = await req(kv.get('self')), seen = await req(kv.get('seen')) ?? {};
  return { format: 'nexus-backup', version: 3, app, created: new Date().toISOString(), from: { id: self.id, kind: self.kind }, vector: { ...seen, [self.id]: self.n }, records: await req(rec.getAll()), remotes: await req(rem.getAll()) };
});
/** Everything needed to compute what another database is missing, from one consistent moment. */
export const snapshot = () => tx(['rec', 'remotes', 'kv'], 'readonly', async (rec, rem, kv) => ({ self: await req(kv.get('self')), seen: await req(kv.get('seen')) ?? {}, records: await req(rec.getAll()), remotes: await req(rem.getAll()) }));
/** Adds what is missing here. Never removes a record; two independent edits of a remote are both kept. All or nothing. */
export const merge = b => tx(['rec', 'remotes', 'kv'], 'readwrite', async (rec, rem, kv) => {
  const self = await req(kv.get('self')), seen = await req(kv.get('seen')) ?? {}, out = { added: 0, known: 0, remotes: 0, copies: 0 };
  for (const r of b.records) {
    const x = { ...r, k: r.k ?? keyOf(r) };
    if (await req(rec.getKey(x.k)) !== undefined) { out.known++; continue; }
    if (b.version === 1) { x.o = self.id; x.n = ++self.n; }                      // no origin known: counts as entered here
    rec.add(x); out.added++;
  }
  for (const r of b.remotes) {
    for (const p of planRemote(await req(rem.get(r.id)), r, self)) { rem.put(p); out[p.copy ? 'copies' : 'remotes']++; delete p.copy; }
  }
  for (const [id, n] of Object.entries(b.vector ?? {})) if (id !== self.id) seen[id] = Math.max(seen[id] ?? 0, n);
  else self.n = Math.max(self.n, n);
  // A parcel from the courier may start later than what is known here. Then its records are kept, but the gap stays visible.
  for (const [id, [from, to]] of Object.entries(b.covers ?? {})) if (id !== self.id && from <= (seen[id] ?? 0)) seen[id] = Math.max(seen[id] ?? 0, to);
  kv.put(self, 'self'); kv.put(seen, 'seen'); return out;
});
