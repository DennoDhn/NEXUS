// Connection to the stick: Web Bluetooth (Bluefy) or WebSocket (page served by the stick). Same packets on both.
import { Receiver } from './link.js';
import { keyOf } from './sync.js';
import { hex, shared, proof, admitCode, parseSession } from './auth.js';
const id = n => `6e657875-732d-7072-6f62-65000000000${n}`;
class Ble {
  chunk = 160;
  async choose() { this.dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [id(1)] }] }); this.dev.addEventListener('gattserverdisconnected', () => this.onclose?.()); }
  async open(onpacket) {
    if (!this.dev) await this.choose();
    const s = await (await this.dev.gatt.connect()).getPrimaryService(id(1));
    const data = await s.getCharacteristic(id(2)); this.cmd = await s.getCharacteristic(id(3));
    const session = new TextDecoder().decode(await data.readValue());          // starts the Bluetooth pairing on first use
    if (this.data !== data) { data.addEventListener('characteristicvaluechanged', e => onpacket(new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength)))); this.data = data; }
    await data.startNotifications();
    return session;
  }
  async session() { return new TextDecoder().decode(await this.data.readValue()); }
  write(b) { return this.cmd.writeValueWithResponse ? this.cmd.writeValueWithResponse(b) : this.cmd.writeValue(b); }
  close() { this.dev?.gatt.disconnect(); }
}
class Ws {
  chunk = 1000;
  async open(onpacket) {
    await new Promise((ok, no) => {
      const w = this.w = new WebSocket(`ws://${location.host}/ws`); w.binaryType = 'arraybuffer';
      const t = setTimeout(() => { w.close(); no(new Error('Zeitüberschreitung')); }, 6000);
      w.onopen = () => { clearTimeout(t); ok(); };
      w.onmessage = e => this.w === w && onpacket(new Uint8Array(e.data));
      w.onclose = () => { clearTimeout(t); no(new Error('Verbindung abgelehnt')); if (this.w === w) { this.w = null; this.onclose?.(); } };
    });
    return this.session();                                                       // read afterwards: the challenge belongs to this connection
  }
  async session() { return (await fetch('/session', { cache: 'no-store', signal: AbortSignal.timeout(6000) })).text(); }
  async write(b) { if (this.w?.readyState !== 1) throw new Error('Nicht verbunden'); this.w.send(b); }
  close() { this.w?.close(); }
}
/** Status messages that concern only this moment; they are not measurements and are not stored. */
const LIVE = new Set(['dbs', 'mail', 'post', 'fetch', 'step', 'rest', 'usb', 'wifipass', 'ready', 'off', 'mode']);
const isLive = (d, busy) => LIVE.has(d.t) || !busy && d.t === 'info' || d.t === 'ir' && !d.rc || d.t === 'done' && ['info', 'ir', 'note', 'mode', 'off', 'wifipass'].includes(d.cmd);
const wait = ms => new Promise(r => setTimeout(r, ms));
export class Device extends EventTarget {
  /** me(): {id, kind, sec, pub} of this database. sticks: {get, add} remembers the public keys of admitted sticks. */
  constructor({ bluetooth, store, me, sticks }) { super(); this.t = bluetooth ? new Ble() : new Ws(); this.store = store; this.me = me; this.sticks = sticks; this.rx = new Receiver(); this.state = 'off'; this.pending = []; this.chain = Promise.resolve(); this.acked = 0; this.boot = {}; this.t.onclose = () => this.#closed(); }
  #set(state) { this.state = state; this.dispatchEvent(new Event('state')); }
  async connect() {
    this.wanted = true;
    if (this.state !== 'off') return;
    this.#set('connecting');
    try {
      let s = parseSession(await this.t.open(p => this.#packet(p)));
      if (s.session !== this.session) { this.session = s.session; this.rx.last = 0; this.acked = 0; }
      // Records before `first` are already confirmed or belong to another phone; they are not a loss.
      this.rx.last = Math.max(this.rx.last, s.first - 1); this.acked = Math.max(this.acked, s.first - 1);
      const me = await this.me(); this.secret = shared(me.sec, s.pub); this.id = me.id; this.nonce = s.nonce;
      const login = async () => { await this.#hello(); let x; for (let i = 0; i < 6; i++) { x = parseSession(await this.t.session()); if (x.state === 3) break; await wait(150 * i); }     // over Wi-Fi the question can overtake the login
        if (x.state === 3 && x.mac !== proof(this.secret, 'nexus-stick', this.nonce)) throw new Error('Der Stick konnte sich nicht ausweisen'); return x; };
      const known = await this.sticks.get(s.pub); if (known) s = await login();
      if (s.state !== 3) {
        if (this.again) { this.wanted = false; throw new Error('Der Stick kennt diesen Browser nicht mehr. Verbinde neu und bestätige am Stick'); }   // never ask by surprise
        const pub = hex(me.pub); this.code = admitCode(s.pub, pub); this.#set('asking'); await this.send(`pair ${me.id} ${me.kind} ${pub}`);
        let seen = false, miss = 0; for (let i = 0; i < 90 && this.state === 'asking'; i++) { await wait(800); if (this.state !== 'asking') break; try { s = parseSession(await this.t.session()); } catch (e) { if (++miss > 4) throw e; continue; } if (s.state === 2) seen = true; if (s.state === 4 || s.state === 1 && (seen || i > 3)) break; }
        if (this.state !== 'asking') throw new Error('Verbindung getrennt');
        if (s.state === 1) s = await login();
        if (s.state !== 3) throw new Error('Am Stick wurde nicht mit Taste A bestätigt');
        await this.sticks.add(s.pub);
      }
      this.stick = s.pub; this.busy = s.busy; this.#set('on'); this.tries = 0; await this.send('info');
      if (s.rest) await this.send(`open ${hex(shared(me.sec, s.rest))}`);                // measurements from before switching off, sealed for this browser
    } catch (e) { this.t.close(); if (this.state !== 'off') this.#set('off'); this.error = e.message; if (!this.again) throw e; }
  }
  #closed() {
    if (this.state === 'off') return;
    const was = this.state; this.#set('off'); if (!this.wanted || was !== 'on') return;
    const retry = () => setTimeout(async () => { if (!this.wanted || this.state !== 'off') return; this.again = true; await this.connect(); this.again = false; if (this.state !== 'on' && this.wanted) { if (++this.tries < 60) retry(); else { this.wanted = false; this.dispatchEvent(new Event('state')); } } }, Math.min(300 * 2 ** (this.tries ??= 0), 5000));
    retry();
  }
  disconnect() { this.wanted = false; this.t.close(); this.#set('off'); }
  drop() { this.t.close(); }                                                   // test: cut the link, automatic reconnect follows
  #hello() { this.rx.reset(); const s = `${this.session} ${this.#safe()} ${this.id}`; return this.send(`hello ${s} ${proof(this.secret, 'nexus-hello', `${this.nonce}|${s.replaceAll(' ', '|')}`)}`); }
  // Never confirm more than what is stored: unsaved records are fetched again.
  #safe() { return this.pending.length || this.saving ? this.acked : this.rx.last; }
  #packet(p) {
    const e = this.rx.feed(p);
    if (e.resync) { this.#hello().catch(() => {}); return; }
    if (!e.record) return;
    let { seq, type, payload, missing } = e.record, old = null;
    if (type === 4 && payload.length > 9) { const v = new DataView(payload.buffer, payload.byteOffset); old = { session: v.getUint32(0, true).toString(16).padStart(8, '0'), seq: v.getUint32(4, true) }; type = payload[8]; payload = payload.subarray(9); if (type === 3) type = 2; }
    this.pending.push({ seq, old, type, missing, at: Date.now(), json: type === 1 ? new TextDecoder().decode(payload) : null, size: payload.length, part: type === 3 ? payload : null });
    clearTimeout(this.timer); this.timer = setTimeout(() => this.#flush(), this.pending.length >= 16 ? 0 : 60);
  }
  async #flush() {
    if (this.saving || !this.pending.length) return;
    this.saving = true; const list = this.pending; this.pending = [];
    try {
      const rows = [];
      for (const x of list) {
        if (x.missing) this.gap = (this.gap ?? 0) + x.missing;
        if (x.part) this.dispatchEvent(new CustomEvent('part', { detail: x.part }));
        if (x.type !== 1) continue;
        const row = { session: this.session, seq: x.seq, ...x.old, at: x.at }; let data; try { data = JSON.parse(x.json); } catch { data = { t: 'unreadable', text: x.json }; }
        // The stick has no clock. Its running time turns the arrival time into the real one, if the record had to wait.
        if (data.t === 'info' && !x.old) { this.boot[this.session] = x.at - data.uptime_s * 1000; this.dispatchEvent(new Event('boot')); }
        if (data.up !== undefined) { const b = this.boot[row.session]; if (b) row.at = Math.min(x.at, Math.round(b + data.up * 1000)); else if (x.old) row.late = true; }
        rows.push({ ...row, data });
      }
      for (const r of rows) { if (r.data.t === 'begin') this.inRun = true; r.live = isLive(r.data, this.inRun); if (!r.live && this.gap) { r.gap = this.gap; this.gap = 0; } if (r.data.t === 'done') this.inRun = false; }
      const keep = rows.filter(r => !r.live); if (keep.length) { const fresh = await this.store(keep.map(({ live, ...r }) => r)); keep.forEach((r, i) => { r.known = !fresh[i]; }); }
      this.acked = list.at(-1).seq;
      await this.send(`ack ${this.acked}`).catch(() => {});
      for (const { live, known, ...row } of rows) if (!known) this.dispatchEvent(new CustomEvent(live ? 'live' : 'record', { detail: { ...row, k: keyOf(row) } }));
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
  /** first given: the key is held. The first `first` times are sent once, the rest repeats until release(). */
  sendIr({ hz, us, first }) {
    const b = first ? [3, hz & 255, hz >> 8, first & 255, first >> 8] : [1, hz & 255, hz >> 8];
    for (let t of us) { while (t > 127) { b.push(t & 127 | 128); t >>= 7; } b.push(t); }
    return this.send(Uint8Array.from(b));
  }
  release() { return this.send(Uint8Array.of(4)); }
}
