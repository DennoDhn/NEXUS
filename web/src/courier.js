// Automatic exchange between the two browser databases of one phone. The stick carries a compressed parcel to the other browser
// and erases it after delivery. Nothing depends on the parcel: what did not arrive is computed and sent again next time.
import { crc32 } from './link.js';
import { delta, cut, counterpart, checkBackup } from './sync.js';
const PART = 1000, bytes = s => new Response(s).arrayBuffer().then(b => new Uint8Array(b));
export async function pack(obj) {
  const raw = new TextEncoder().encode(JSON.stringify(obj)), zip = globalThis.CompressionStream && await bytes(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw')));
  const out = new Uint8Array(1 + (zip ?? raw).length); out[0] = zip ? 1 : 0; out.set(zip ?? raw, 1); return out;
}
export async function unpack(b) {
  const body = b.subarray(1); if (b[0] > 1) throw new Error('Unbekanntes Paketformat');
  if (b[0] === 1 && !globalThis.DecompressionStream) throw new Error('Dieser Browser kann das Paket nicht entpacken. Nutze die Sicherung unter „Daten“');
  return JSON.parse(new TextDecoder().decode(b[0] ? await bytes(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'))) : body));
}
/** Identifies the contents of a parcel, so that an unchanged one is not written to flash again. */
export const tagOf = d => crc32(new TextEncoder().encode(JSON.stringify([d.covers, d.remotes.map(r => [r.id, r.v])])));
export class Courier {
  /** check: validates a remote; free(): false while a measurement runs; merged(result): new data arrived */
  constructor({ dev, store, app, check, free, merged }) { Object.assign(this, { dev, store, app, check, free, merged }); this.parts = []; dev.addEventListener('part', e => this.parts.push(e.detail)); }
  /** Sends a command and waits for its answer line. */
  #ask(cmd, t) {
    return new Promise((ok, no) => {
      const end = (f, v) => { clearTimeout(timer); this.dev.removeEventListener('live', live); this.dev.removeEventListener('state', off); f(v); };
      const live = e => { const d = e.detail.data; if (d.t === t) d.error ? end(no, new Error(d.error === 'full' ? 'Der Zwischenspeicher des Sticks ist belegt' : `Stick meldet: ${d.error}`)) : end(ok, d); }, off = () => end(no, new Error('Verbindung getrennt'));
      const timer = setTimeout(() => end(no, new Error('Der Stick antwortet nicht')), 15000);
      this.dev.addEventListener('live', live); this.dev.addEventListener('state', off); this.dev.send(cmd).catch(e => end(no, e));
    });
  }
  #yield() { if (!this.free()) throw new Error('busy'); }
  async announce() {
    const { self, seen } = await this.store.state(), l = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return (await this.#ask(`db ${self.id} ${self.n} ${self.kind}${l.map(([id, n]) => ` ${id}:${n}`).join('')}`, 'dbs')).list;
  }
  /** One exchange: collect what lies here, then leave what the other browser is missing. Returns {got, left, more}. */
  async run() {
    const { self } = await this.store.state(), out = { got: null, left: 0, more: 0 };
    let list = await this.announce(), mail = await this.#ask('mail', 'mail'); const ok = await this.store.kvGet('partners') ?? {};
    const mine = mail.list.find(p => p.to === self.id && ok[p.from]);
    if (mine) {
      let parcel = null; const b = await this.#fetch(mine);
      if (b) { try { parcel = checkBackup(await unpack(b), this.check); } catch (e) { if (!(e instanceof SyntaxError)) throw e; } }
      if (parcel) { out.got = await this.store.merge(parcel); list = await this.announce(); this.merged(out.got); }     // stored first, erased afterwards
      mail = await this.#ask(`maildel ${self.id}`, 'mail');
    }
    const to = counterpart(self, list); if (!to || !ok[to.id]) return out;
    for (const p of mail.list) if (p.from === self.id && p.to !== to.id) mail = await this.#ask(`maildel ${p.to}`, 'mail');        // that database no longer exists
    const s = await this.store.snapshot(), all = delta(s, to, s.records, s.remotes), there = mail.list.find(p => p.to === to.id);
    if (!all) { if (there?.from === self.id) await this.#ask(`maildel ${to.id}`, 'mail'); return out; }
    let d = all, b = await this.#parcel(d, s);
    while (b.length > mail.cap) {
      if (!d.records.length) throw new Error('Die Fernbedienungen passen nicht in den Zwischenspeicher. Nutze die Sicherung unter „Daten“');
      d = cut(all, Math.min(d.records.length - 1, Math.floor(d.records.length * mail.cap / b.length * 0.9))); b = await this.#parcel(d, s);
    }
    out.left = d.records.length; out.more = all.records.length - d.records.length;
    const tag = tagOf(d); if (there?.from === self.id && there.tag === tag) return out;
    this.#yield(); await this.#ask(`post ${to.id} ${self.id} ${b.length} ${crc32(b)} ${tag}`, 'post');
    for (let at = 0; at < b.length; at += PART) {
      this.#yield(); const part = b.subarray(at, at + PART), m = new Uint8Array(5 + part.length); m[0] = 2; new DataView(m.buffer).setUint32(1, at, true); m.set(part, 5);
      if ((await this.#ask(m, 'post')).at !== at + part.length) throw new Error('Übertragung zum Stick gestört');
    }
    return out;
  }
  #parcel(d, s) { return pack({ format: 'nexus-backup', version: 2, app: this.app, from: { id: s.self.id, kind: s.self.kind }, ...d }); }
  async #fetch(p) {
    this.#yield(); this.parts = []; const { len } = await this.#ask(`fetch ${p.to}`, 'fetch'), b = new Uint8Array(p.len); let at = 0;
    for (const x of this.parts) { if (new DataView(x.buffer, x.byteOffset).getUint32(0, true) !== at || at + x.length - 4 > b.length) break; b.set(x.subarray(4), at); at += x.length - 4; }
    this.parts = []; if (len !== p.len || at !== p.len) throw new Error('Paket unvollständig gelesen'); return crc32(b) === p.crc ? b : null;
  }
}
