// Connection to the stick: Web Bluetooth (Bluefy) or WebSocket (page served by the stick). Same packets on both.
import { Receiver } from './link.js';
const id = n => `6e657875-732d-7072-6f62-65000000000${n}`;
class Ble {
  chunk = 160;
  async choose() { this.dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [id(1)] }] }); this.dev.addEventListener('gattserverdisconnected', () => this.onclose?.()); }
  async open(onpacket) {
    if (!this.dev) await this.choose();
    const s = await (await this.dev.gatt.connect()).getPrimaryService(id(1));
    const data = await s.getCharacteristic(id(2)); this.cmd = await s.getCharacteristic(id(3));
    const session = new TextDecoder().decode(await data.readValue());          // starts pairing on first use
    if (this.data !== data) { data.addEventListener('characteristicvaluechanged', e => onpacket(new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength)))); this.data = data; }
    await data.startNotifications();
    return session;
  }
  write(b) { return this.cmd.writeValueWithResponse ? this.cmd.writeValueWithResponse(b) : this.cmd.writeValue(b); }
  close() { this.dev?.gatt.disconnect(); }
}
class Ws {
  chunk = 1000;
  async open(onpacket) {
    const session = await (await fetch('/session', { cache: 'no-store', signal: AbortSignal.timeout(6000) })).text();
    await new Promise((ok, no) => {
      const w = this.w = new WebSocket(`ws://${location.host}/ws`); w.binaryType = 'arraybuffer';
      const t = setTimeout(() => { w.close(); no(new Error('Zeitüberschreitung')); }, 6000);
      w.onopen = () => { clearTimeout(t); ok(); };
      w.onmessage = e => this.w === w && onpacket(new Uint8Array(e.data));
      w.onclose = () => { clearTimeout(t); no(new Error('Verbindung abgelehnt')); if (this.w === w) { this.w = null; this.onclose?.(); } };
    });
    return session;
  }
  async write(b) { if (this.w?.readyState !== 1) throw new Error('Nicht verbunden'); this.w.send(b); }
  close() { this.w?.close(); }
}
/** Status messages that concern only this moment; they are not measurements and are not stored. */
const isLive = (d, inAll) => ['dbs', 'mail', 'post', 'fetch'].includes(d.t) || !inAll && d.t === 'info' || d.t === 'ir' && !d.rc || d.t === 'done' && ['db', 'info', 'ir'].includes(d.cmd);
export class Device extends EventTarget {
  constructor({ bluetooth, store }) { super(); this.t = bluetooth ? new Ble() : new Ws(); this.store = store; this.rx = new Receiver(); this.state = 'off'; this.pending = []; this.chain = Promise.resolve(); this.acked = 0; this.t.onclose = () => this.#closed(); }
  #set(state) { this.state = state; this.dispatchEvent(new Event('state')); }
  async connect() {
    this.wanted = true;
    if (this.state === 'on' || this.state === 'connecting') return;
    this.#set('connecting');
    try {
      const [session, first] = (await this.t.open(p => this.#packet(p))).trim().split(' ');
      if (session !== this.session) { this.session = session; this.rx.last = 0; }
      // Records before `first` are already confirmed or belong to another phone; they are not a loss.
      this.rx.last = Math.max(this.rx.last, +first - 1);
      await this.#hello(); this.#set('on'); this.tries = 0;
    } catch (e) { this.t.close(); this.#set('off'); this.error = e.message; if (!this.again) throw e; }
  }
  #closed() {
    if (this.state === 'off') return;
    this.#set('off'); if (!this.wanted) return;
    const retry = () => setTimeout(async () => { if (!this.wanted || this.state === 'on') return; this.again = true; await this.connect(); this.again = false; if (this.state !== 'on' && ++this.tries < 60) retry(); }, Math.min(300 * 2 ** (this.tries ??= 0), 5000));
    retry();
  }
  disconnect() { this.wanted = false; this.t.close(); this.#set('off'); }
  drop() { this.t.close(); }                                                   // test: cut the link, automatic reconnect follows
  #hello() { this.rx.reset(); return this.send(`hello ${this.session} ${this.#safe()}`); }
  // Never confirm more than what is stored: unsaved records are fetched again.
  #safe() { return this.pending.length || this.saving ? this.acked : this.rx.last; }
  #packet(p) {
    const e = this.rx.feed(p);
    if (e.resync) { this.#hello().catch(() => {}); return; }
    if (!e.record) return;
    const { seq, type, payload, missing } = e.record;
    this.pending.push({ seq, type, missing, at: Date.now(), json: type === 1 ? new TextDecoder().decode(payload) : null, size: payload.length, part: type === 3 ? payload : null });
    clearTimeout(this.timer); this.timer = setTimeout(() => this.#flush(), this.pending.length >= 16 ? 0 : 60);
  }
  async #flush() {
    if (this.saving || !this.pending.length) return;
    this.saving = true; const list = this.pending; this.pending = [];
    try {
      const rows = [];
      for (const x of list) {
        if (x.missing) this.dispatchEvent(new CustomEvent('gap', { detail: x.missing }));
        if (x.part) this.dispatchEvent(new CustomEvent('part', { detail: x.part }));
        if (x.type !== 1) continue;
        try { rows.push({ session: this.session, seq: x.seq, at: x.at, data: JSON.parse(x.json) }); } catch { rows.push({ session: this.session, seq: x.seq, at: x.at, data: { t: 'unreadable', text: x.json } }); }
      }
      for (const r of rows) { if (r.data.t === 'all_begin') this.inAll = true; if (r.data.t === 'all_end') this.inAll = false; r.live = isLive(r.data, this.inAll); }
      const keep = rows.filter(r => !r.live).map(({ live, ...r }) => r); if (keep.length) await this.store(keep);
      this.acked = list.at(-1).seq;
      await this.send(`ack ${this.acked}`).catch(() => {});
      for (const row of rows) this.dispatchEvent(new CustomEvent(row.live ? 'live' : 'record', { detail: row }));
      this.fill = (this.fill ?? 0) + list.filter(x => x.type === 2).length;
    } catch (e) { this.pending = [...list, ...this.pending]; this.dispatchEvent(new CustomEvent('storage-error', { detail: e })); await new Promise(r => setTimeout(r, 1000)); }
    finally { this.saving = false; }
    if (this.pending.length) this.timer = setTimeout(() => this.#flush(), 0);
  }
  send(cmd) {
    const data = typeof cmd === 'string' ? new TextEncoder().encode(cmd) : cmd;
    const job = async () => {
      for (let i = 0; i < data.length; i += this.t.chunk) {
        const part = data.subarray(i, i + this.t.chunk), b = new Uint8Array(part.length + 1);
        b[0] = (i ? 0 : 1) | (i + this.t.chunk >= data.length ? 2 : 0); b.set(part, 1); await this.t.write(b);
      }
    };
    return this.chain = this.chain.catch(() => {}).then(job);
  }
  sendIr({ hz, us }) {
    const b = [1, hz & 255, hz >> 8];
    for (let t of us) { while (t > 127) { b.push(t & 127 | 128); t >>= 7; } b.push(t); }
    return this.send(Uint8Array.from(b));
  }
}
