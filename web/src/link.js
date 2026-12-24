// Receiver for the stick's packet stream (see firmware/probe/main/link.h).
let table;
export function crc32(bytes) {
  table ??= Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? n >>> 1 ^ 0xEDB88320 : n >>> 1; return n >>> 0; });
  let c = 0xFFFFFFFF;
  for (const b of bytes) c = table[(c ^ b) & 255] ^ c >>> 8;
  return ~c >>> 0;
}
export class Receiver {
  constructor() { this.last = 0; this.stats = { packets: 0, bytes: 0, resyncs: 0, duplicates: 0, droppedAtSource: 0 }; this.reset(); }
  /** Call before every (re)connect and after every resync request. */
  reset() { this.synced = false; this.parts = null; }
  /** Returns {record}, {resync:true} (ask the stick to resend) or {}. */
  feed(p) {
    this.stats.packets++; this.stats.bytes += p.length;
    const [ctr, flags] = p;
    if (flags & 4) { this.synced = true; this.ctr = ctr; this.parts = null; }
    else if (!this.synced) return {};
    if (ctr !== this.ctr) return this.#lost();
    this.ctr = (ctr + 1) & 255;
    if (flags & 1) this.parts = []; else if (!this.parts) return this.#lost();
    this.parts.push(p.subarray(2));
    if (!(flags & 2)) return {};
    const raw = new Uint8Array(this.parts.reduce((n, x) => n + x.length, 0));
    let o = 0; for (const x of this.parts) { raw.set(x, o); o += x.length; }
    this.parts = null;
    if (raw.length < 9) return this.#lost();
    const v = new DataView(raw.buffer), body = raw.subarray(9), check = new Uint8Array(5 + body.length);
    check.set(raw.subarray(0, 5)); check.set(body, 5);
    if (crc32(check) !== v.getUint32(5, true)) return this.#lost();
    const seq = v.getUint32(0, true);
    if (seq <= this.last) { this.stats.duplicates++; return { duplicate: seq }; }
    // The counter was continuous, so a jump here means the stick itself had no room left.
    const missing = seq - this.last - 1;
    this.stats.droppedAtSource += missing;
    this.last = seq;
    return { record: { seq, type: raw[4], payload: body, missing } };
  }
  #lost() { this.stats.resyncs++; this.reset(); return { resync: true }; }
}
