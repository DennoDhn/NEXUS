// Rules for comparing and merging databases. No storage, no user interface.
export const KINDS = { b: 'Bluetooth-Browser (Web-App)', s: 'Safari am Stick (192.168.4.1)', w: 'Browser ohne Bluetooth (Web-App)' };
/** The same measurement has the same key in every database: random session of the stick + running number. */
export const keyOf = r => r.seq > 0 ? `${r.session}/${r.seq}` : `${r.session}/L${r.at}`;
const newer = (a, b) => Object.keys(a ?? {}).some(k => a[k] > (b?.[k] ?? 0));     // a contains a change that b does not know
const body = d => JSON.stringify(Object.entries(d).filter(([k]) => k !== 'v' && k !== 'copy').sort(([a], [b]) => a < b ? -1 : 1)), same = (a, b) => a.deleted && b.deleted || body(a) === body(b);
const join = (a, b) => { const v = { ...a }; for (const k in b) v[k] = Math.max(v[k] ?? 0, b[k]); return v; };
/** Which documents (remote controls, notes about devices and investigations) to write when `got` arrives and `have` exists. */
export function planRemote(have, got, self) {
  got = { ...got, v: got.v ?? {} };
  if (!have) return got.deleted ? [got] : [got.v && Object.keys(got.v).length ? got : { ...got, v: { [self.id]: ++self.n } }];
  if (same(have, got)) return newer(got.v, have.v) ? [{ ...have, v: join(have.v, got.v) }] : [];
  const a = newer(have.v, got.v), b = newer(got.v, have.v);
  if (!b && a) return [];                                                          // ours is a later version of theirs
  if (b && !a) return [got];
  const v = { ...join(have.v, got.v), [self.id]: ++self.n };                       // edited in both places
  if (have.deleted) return [{ ...got, v }];
  if (got.deleted) return [{ ...have, v }];
  if (have.id.startsWith('n:')) return [{ ...got, ...have, own: !!(have.own || got.own), text: got.text && got.text !== have.text ? [have.text, got.text].filter(Boolean).join('\n') : have.text ?? '', v }];   // a note stays one note
  return [{ ...have, v }, { ...got, id: `${got.id}~${self.id}${self.n}`, name: `${got.name} (zweite Fassung)`, v: { [self.id]: ++self.n }, copy: true }];
}
export function checkBackup(b, checkRemote) {
  if (b?.format !== 'nexus-backup') throw new Error('Das ist keine NEXUS-Sicherung');
  if (![1, 2, 3].includes(b.version)) throw new Error('Diese Sicherung stammt aus einer neueren NEXUS-Version. Lade die App neu');
  if (!Array.isArray(b.records) || !Array.isArray(b.remotes)) throw new Error('Die Sicherung ist unvollständig');
  for (const r of b.records) if (typeof r?.data?.t !== 'string' || typeof r.at !== 'number' || typeof r.session !== 'string' || b.version >= 2 && !(typeof r.k === 'string' && typeof r.o === 'string' && r.n > 0)) throw new Error('Die Sicherung enthält beschädigte Einträge. Es wurde nichts übernommen');
  if (b.version >= 2) for (const [id, n] of Object.entries(b.vector ?? {})) if (!/^[0-9a-f]{8}$/.test(id) || !Number.isInteger(n) || n < 0) throw new Error('Die Sicherung ist beschädigt');
  if (b.covers) for (const [id, c] of Object.entries(b.covers)) if (!/^[0-9a-f]{8}$/.test(id) || !Array.isArray(c) || c.length !== 2 || !c.every(n => Number.isInteger(n) && n >= 0)) throw new Error('Die Sicherung ist beschädigt');
  for (const r of b.remotes) if (!r?.deleted) checkRemote(r);
  return b;
}
/** The stick remembers id and change counter of every database it talked to: [{id, n, k}]. Returns those with changes unknown here. */
export function behind({ self, seen }, list) {
  return list.filter(d => d.id !== self.id && d.n > (seen[d.id] ?? 0)).map(d => ({ ...d, missing: d.n - (seen[d.id] ?? 0), sameKind: d.k === self.kind }));
}

/** What database `to` {id, s: {id: n}} does not have yet. covers {origin: [from, up to]} says which changes are complete in it. null: nothing. */
export function delta({ self, seen }, to, records, remotes) {
  const has = o => to.s?.[o] ?? 0, covers = {};
  for (const [o, n] of Object.entries({ ...seen, [self.id]: self.n })) if (o !== to.id && n > has(o)) covers[o] = [has(o), n];
  if (!Object.keys(covers).length) return null;
  return { covers, records: records.filter(r => r.o in covers && r.n > has(r.o)).sort((a, b) => a.o === b.o ? a.n - b.n : a.o < b.o ? -1 : 1),
    remotes: remotes.filter(r => Object.entries(r.v ?? {}).some(([o, n]) => o !== to.id && n > has(o))) };
}
/** First `count` records of a delta. An origin that is cut off is covered only up to its last record; the rest follows next time. */
export function cut(d, count) {
  if (count >= d.records.length) return d;
  const records = d.records.slice(0, count), rest = new Set(d.records.slice(count).map(r => r.o)), covers = {};
  for (const [o, c] of Object.entries(d.covers)) { if (!rest.has(o)) covers[o] = c; else { const last = records.findLast(r => r.o === o); if (last) covers[o] = [c[0], last.n]; } }
  return { ...d, records, covers };
}
/** The database on the other connection path of the same phone: the one used last. */
export const counterpart = (self, list) => list.find(d => d.id !== self.id && d.k !== self.kind && d.k !== 'w' && d.key);
