// Infrared: protocol -> pulse timings, file import/export. No dependencies, no hardware knowledge.
// Timings are microseconds, alternating mark/space, starting with a mark.
const bits = (value, n) => Array.from({ length: n }, (_, i) => Math.floor(value / 2 ** i) & 1);   // LSB first
const inv = (value, n) => 2 ** n - 1 - (value % 2 ** n);

function pulseDistance(data, { head, one, zero, stop }) {
  const us = [...head];
  for (const b of data) us.push(...(b ? one : zero));
  if (stop) us.push(stop);
  return us;
}
// Bi-phase codes: list of [level, duration] merged into alternating timings.
function merge(levels) {
  const us = [];
  let last = 0;
  for (const [level, t] of levels) {
    if (!us.length && !level) continue;
    if (us.length && level === last) us[us.length - 1] += t; else us.push(t);
    last = level;
  }
  if (!last) us.pop();
  return us;
}
const nec = data => pulseDistance(data, { head: [9000, 4500], one: [560, 1690], zero: [560, 560], stop: 560 });
const sirc = (a, c, n) => {
  const us = pulseDistance([...bits(c, 7), ...bits(a, n)], { head: [2400, 600], one: [1200, 600], zero: [600, 600] });
  us.pop();
  return us;
};
const rc5 = (a, c, toggle, extended) => {
  // .ir files use "RC5X" for frames whose second start bit is 0, with the remaining 6 command bits.
  const frame = [1, extended ? 0 : 1, toggle, ...bits(a, 5).reverse(), ...bits(c, 6).reverse()];
  return merge(frame.flatMap(b => (b ? [[0, 889], [1, 889]] : [[1, 889], [0, 889]])));
};
const rc6 = (a, c, toggle) => {
  const bit = (b, t) => (b ? [[1, t], [0, t]] : [[0, t], [1, t]]);
  const data = [...bits(a, 8).reverse(), ...bits(c, 8).reverse()];
  return merge([[1, 2666], [0, 889], ...[1, 0, 0, 0].flatMap(b => bit(b, 444)), ...bit(toggle, 889), ...data.flatMap(b => bit(b, 444))]);
};
const kaseikyo = (a, c) => {
  const vendor = [(a >>> 8) & 255, (a >>> 16) & 255];
  const x = vendor[0] ^ vendor[1];
  const b2 = ((x ^ (x >> 4)) & 15) | (((a >>> 4) & 15) << 4);
  const b3 = (a & 15) | ((c & 15) << 4);
  const b4 = (((a >>> 24) & 3) << 6) | ((c >> 4) & 63);
  return pulseDistance([...vendor, b2, b3, b4, b2 ^ b3 ^ b4].flatMap(b => bits(b, 8)),
    { head: [3456, 1728], one: [432, 1296], zero: [432, 432], stop: 432 });
};
// addr/cmd = usable bits, sends = frames a receiver needs, period = start-to-start, gap = pause between frames.
export const PROTOCOLS = {
  NEC: { addr: 8, cmd: 8, hz: 38000, sends: 1, period: 110000, make: (a, c) => nec([...bits(a, 8), ...bits(inv(a, 8), 8), ...bits(c, 8), ...bits(inv(c, 8), 8)]), repeat: [9000, 2250, 560] },
  NECext: { addr: 16, cmd: 16, hz: 38000, sends: 1, period: 110000, make: (a, c) => nec([...bits(a, 16), ...bits(c, 16)]), repeat: [9000, 2250, 560] },
  NEC42: { addr: 13, cmd: 8, hz: 38000, sends: 1, period: 110000, make: (a, c) => nec([...bits(a, 13), ...bits(inv(a, 13), 13), ...bits(c, 8), ...bits(inv(c, 8), 8)]), repeat: [9000, 2250, 560] },
  NEC42ext: { addr: 26, cmd: 16, hz: 38000, sends: 1, period: 110000, make: (a, c) => nec([...bits(a, 26), ...bits(c, 16)]), repeat: [9000, 2250, 560] },
  Samsung32: { addr: 8, cmd: 8, hz: 38000, sends: 1, period: 108000, make: (a, c) => pulseDistance([...bits(a, 8), ...bits(a, 8), ...bits(c, 8), ...bits(inv(c, 8), 8)], { head: [4500, 4500], one: [550, 1650], zero: [550, 550], stop: 550 }) },
  RC5: { addr: 5, cmd: 6, hz: 36000, sends: 1, period: 114000, toggle: true, make: (a, c, t) => rc5(a, c, t, false) },
  RC5X: { addr: 5, cmd: 6, hz: 36000, sends: 1, period: 114000, toggle: true, make: (a, c, t) => rc5(a, c, t, true) },
  RC6: { addr: 8, cmd: 8, hz: 36000, sends: 1, period: 107000, toggle: true, make: rc6 },
  SIRC: { addr: 5, cmd: 7, hz: 40000, sends: 3, period: 45000, make: (a, c) => sirc(a, c, 5) },
  SIRC15: { addr: 8, cmd: 7, hz: 40000, sends: 3, period: 45000, make: (a, c) => sirc(a, c, 8) },
  SIRC20: { addr: 13, cmd: 7, hz: 40000, sends: 3, period: 45000, make: (a, c) => sirc(a, c, 13) },
  Kaseikyo: { addr: 26, cmd: 10, hz: 37000, sends: 1, period: 130000, make: kaseikyo },
  RCA: { addr: 4, cmd: 8, hz: 38000, sends: 1, gap: 8000, make: (a, c) => pulseDistance([...bits(a, 4), ...bits(c, 8), ...bits(inv(a, 4), 4), ...bits(inv(c, 8), 8)], { head: [4000, 4000], one: [500, 2000], zero: [500, 1000], stop: 500 }) },
  Pioneer: { addr: 8, cmd: 8, hz: 40000, sends: 2, gap: 26000, make: (a, c) => pulseDistance([...bits(a, 8), ...bits(inv(a, 8), 8), ...bits(c, 8), ...bits(inv(c, 8), 8)], { head: [8500, 4225], one: [500, 1500], zero: [500, 500], stop: 500 }) },
};

export const MAX_ENTRIES = 1024;
/** signal -> {hz, us}. hold = extra repeats while a key is kept pressed. */
export function encode(signal, { toggle = 0, hold = 0 } = {}) {
  if (signal.type === 'raw') {
    if (!(signal.hz >= 20000 && signal.hz <= 60000)) throw new Error(`Trägerfrequenz ${signal.hz} Hz nicht möglich`);
    return checked({ hz: signal.hz, us: signal.us.slice() });
  }
  const p = PROTOCOLS[signal.protocol];
  if (!p) throw new Error(`Protokoll ${signal.protocol} wird nicht unterstützt`);
  const { address: a, command: c } = signal;
  if (!(a >= 0 && a < 2 ** p.addr)) throw new Error(`Adresse 0x${a.toString(16)} passt nicht zu ${signal.protocol}`);
  if (!(c >= 0 && c < 2 ** p.cmd)) throw new Error(`Befehl 0x${c.toString(16)} passt nicht zu ${signal.protocol}`);
  const frame = p.make(a, c, toggle);
  const us = frame.slice();
  let length = frame.reduce((x, y) => x + y, 0);
  for (let i = 1; i < p.sends + hold; i++) {
    const next = p.repeat && i >= p.sends ? p.repeat : frame;
    us.push(Math.max(p.gap ?? p.period - length, 5000), ...next);
    length = next.reduce((x, y) => x + y, 0);
  }
  return checked({ hz: p.hz, us });
}
/** For a held key: {hz, us, first}. The first `first` times (with pause) are sent once, the rest (with pause) repeats on the stick, so nothing depends on the radio link. */
export function encodeHold(signal, { toggle = 0 } = {}) {
  const one = encode(signal, { toggle }), p = PROTOCOLS[signal.protocol], sum = l => l.reduce((x, y) => x + y, 0);
  if (!p) { const us = [...one.us, 40000]; return us.length * 2 > MAX_ENTRIES ? null : { hz: one.hz, us: [...us, ...us], first: us.length }; }   // recorded signal: as a whole
  const frame = p.make(signal.address, signal.command, toggle), next = p.repeat ?? frame, pause = f => Math.max(p.gap ?? p.period - sum(f), 5000);
  const us = [...one.us, pause(frame)]; return { hz: p.hz, us: [...us, ...next, pause(next)], first: us.length };
}
function checked(out) {
  if (out.us.length % 2 === 0) out.us.pop();
  if (!out.us.length || out.us.length > MAX_ENTRIES) throw new Error(`Signal hat ${out.us.length} Zeiten, erlaubt sind 1 bis ${MAX_ENTRIES}`);
  if (out.us.some(t => !(Number.isInteger(t) && t > 0 && t <= 500000))) throw new Error('Signal enthält ungültige Zeiten');
  // An LED must not stay on: longest mark in any supported protocol is 9 ms.
  if (out.us.some((t, i) => i % 2 === 0 && t > 20000)) throw new Error('Signal enthält einen zu langen Impuls');
  return out;
}

const hexLE = s => s.trim().split(/\s+/).reduce((v, b, i) => v + parseInt(b, 16) * 256 ** i, 0);
const toHexLE = v => [0, 1, 2, 3].map(i => (Math.floor(v / 256 ** i) & 255).toString(16).padStart(2, '0').toUpperCase()).join(' ');

/** Flipper .ir text -> {buttons, skipped}. Unknown entries are reported, never guessed. */
export function parseIrFile(text) {
  if (!/^\uFEFF?Filetype: IR (signals|library) file/m.test(text)) throw new Error('Keine .ir-Datei (Kopfzeile fehlt)');
  const buttons = [], skipped = [];
  for (const block of text.split(/\r?\n(?=name:)/)) {
    const f = {};
    for (const line of block.split(/\r?\n/)) {
      const m = /^([a-z_]+):\s*(.*)$/.exec(line);
      if (m) f[m[1]] = m[2].trim();
    }
    if (f.name === undefined) continue;
    const signal = f.type === 'raw'
      ? { type: 'raw', hz: +f.frequency, us: (f.data || '').split(/\s+/).filter(Boolean).map(Number) }
      : { type: 'parsed', protocol: f.protocol, address: hexLE(f.address || 'x'), command: hexLE(f.command || 'x') };
    // RC5 commands 64..127 are sent with an inverted second start bit; .ir files call that RC5X.
    if (signal.protocol === 'RC5' && signal.command >= 64 && signal.command < 128) { signal.protocol = 'RC5X'; signal.command -= 64; }
    try { encode(signal); buttons.push({ name: f.name, signal }); } catch (e) { skipped.push({ name: f.name, reason: e.message }); }
  }
  return { buttons, skipped };
}
export function toIrFile(buttons) {
  const out = ['Filetype: IR signals file', 'Version: 1'];
  for (const { name, signal: s } of buttons) {
    out.push('#', `name: ${name}`, `type: ${s.type}`);
    if (s.type === 'raw') out.push(`frequency: ${s.hz}`, 'duty_cycle: 0.330000', `data: ${s.us.join(' ')}`);
    else out.push(`protocol: ${s.protocol}`, `address: ${toHexLE(s.address)}`, `command: ${toHexLE(s.command)}`);
  }
  return out.join('\n') + '\n';
}
/** Learned Pronto hex ("0000 006D ...") -> raw signal. */
export function parsePronto(text) {
  const w = text.trim().split(/\s+/).map(x => parseInt(x, 16));
  if (w.length < 6 || w.some(Number.isNaN) || w[0] !== 0 || !w[1]) throw new Error('Kein gelernter Pronto-Code (muss mit 0000 beginnen)');
  const unit = w[1] * 0.241246, count = 2 * (w[2] || w[3]), start = w[2] ? 4 : 4 + 2 * w[2];
  if (!count || w.length < start + count) throw new Error('Pronto-Code ist unvollständig');
  const signal = { type: 'raw', hz: Math.round(1e6 / unit), us: w.slice(start, start + count).map(x => Math.round(x * unit)) };
  encode(signal);
  return signal;
}

// Uniform German key names and a sensible order, independent of how a source spells a key.
const KEYS = [['Ein/Aus', /^(power|pwr|power_?toggle|on_?off|tv_?power)$/], ['Ein', /^(on|power_?on)$/], ['Aus', /^(off|power_?off)$/], ['Quelle', /^(source|input|av|tv_av)$/], ['Stumm', /^mute$/],
  ['Lauter', /^vol(ume)?_?(up|plus|\+)$/], ['Leiser', /^vol(ume)?_?(dn|down|minus|-)$/], ['Programm +', /^(ch|chan|channel)_?(next|up|plus|\+)$/], ['Programm −', /^(ch|chan|channel)_?(prev|dn|down|minus|-)$/],
  ['Hoch', /^((nav_?)?up|up_arrow)$/], ['Runter', /^((nav_?)?down|down_arrow)$/], ['Links', /^((nav_?)?left|left_arrow)$/], ['Rechts', /^((nav_?)?right|right_arrow)$/], ['OK', /^(ok|enter|select)$/], ['Zurück', /^(back|return)$/], ['Startseite', /^(home|smart_?hub)$/], ['Menü', /^menu$/], ['Info', /^info$/], ['Verlassen', /^exit$/], ['Programmführer', /^(guide|epg)$/],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(n => [String(n), new RegExp(`^(num_?|digit_?)?${n}$`)]),
  ['Wiedergabe', /^play$/], ['Pause', /^pause$/], ['Wiedergabe/Pause', /^play_?pause$/], ['Stopp', /^stop$/], ['Rot', /^red$/], ['Grün', /^green$/], ['Gelb', /^yellow$/], ['Blau', /^blue$/],
  ['Vor', /^next$/], ['Zurück (Titel)', /^prev(ious)?$/], ['Vorspulen', /^(ff|fast_?fo(rward)?|forward)$/], ['Rückspulen', /^(rew|rewind|rearward|fast_?ba(ck(ward)?)?)$/], ['Aufnahme', /^rec(ord)?$/], ['Wiederholen', /^repeat$/], ['Zufall', /^(random|shuffle)$/], ['Auswerfen', /^(eject|open_?close)$/],
  ...[1, 2, 3, 4].map(n => [`HDMI ${n}`, new RegExp(`^hdmi_?${n}$`)]), ['HDMI', /^hdmi$/], ['USB', /^usb$/], ['Bluetooth', /^(bluetooth|bt)$/], ['Optisch', /^opt(ical)?$/], ['Koaxial', /^coax(ial)?$/], ['AUX', /^aux$/], ['AUX 1', /^aux_?1$/], ['AUX 2', /^aux_?2$/], ['CD', /^cd$/], ['DVD', /^dvd$/], ['TV', /^tv$/], ['VGA', /^vga$/], ['Phono', /^phono$/], ['Radio', /^(tuner|radio)$/], ['UKW', /^fm$/],
  ['Netflix', /^netflix$/], ['YouTube', /^youtube$/], ['Prime Video', /^prime_?video$/], ['Suche', /^search$/], ['Einstellungen', /^(settings?|setup)$/], ['Optionen', /^options?$/], ['Untertitel', /^(subtitles?|cc)$/], ['Videotext', /^(text|txt)$/], ['Tonspur', /^audio$/], ['Bildmodus', /^picture_?mode$/], ['Bildformat', /^aspect(_ratio)?$/], ['Zoom', /^zoom$/], ['Trapezkorrektur', /^keystone$/], ['Standbild', /^freeze$/], ['Bild aus', /^blank$/], ['Fokus', /^focus$/],
  ['Bass +', /^bass_?(up|\+)$/], ['Bass −', /^bass_?(dn|down|-)$/], ['Höhen +', /^treble_?(up|\+)$/], ['Höhen −', /^treble_?(dn|down|-)$/], ['Klangregler', /^eq$/], ['Raumklang', /^surround$/],
  ['Wärmer', /^temp(erature)?_?(up|\+)$/], ['Kälter', /^temp(erature)?_?(dn|down|-)$/], ['Schwenken', /^(swing|oscillat(e|ion)|rotation)$/], ['Stufe', /^(speed|fan_speed)$/], ['Schneller', /^speed_?(up|\+)$/], ['Langsamer', /^speed_?(dn|down|-)$/], ['Heller', /^bright(ness)?_?(up|\+)$/], ['Dunkler', /^bright(ness)?_?(dn|down|-)$/],
  ['Betriebsart', /^mode$/], ['Anzeige', /^display$/], ['Dimmer', /^dimmer$/], ['Einschlaftimer', /^sleep$/], ['Timer', /^timer$/], ['Uhr', /^clock$/], ['Nacht', /^night(_mode)?$/], ['Löschen', /^clear$/], ['Zurücksetzen', /^reset$/]];
export function keyInfo(name) {
  const n = name.trim().toLowerCase().replace(/[\s/]+/g, '_'), i = KEYS.findIndex(([, r]) => r.test(n));
  return i < 0 ? { label: name.replaceAll('_', ' '), rank: 999 } : { label: KEYS[i][0], rank: i };
}
export const sortKeys = buttons => buttons.map((b, i) => [keyInfo(b.name).rank, i, b]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
/** Distinct on/off signals of a brand, most common first, each with its most complete profile. Used to find a remote without knowing the model. */
export function powerVariants(profiles) {
  const m = new Map();
  for (const p of profiles) {
    const b = ['Ein/Aus', 'Aus'].map(l => p.buttons.find(b => keyInfo(b.name).label === l)).find(Boolean); if (!b) continue;
    const k = JSON.stringify(b.signal), v = m.get(k) ?? { button: b, weight: 0, profiles: [] };
    v.profiles.push(p); v.weight += p.seen?.[0] ?? 1; m.set(k, v);
  }
  const useful = p => new Set(p.buttons.map(b => keyInfo(b.name).rank).filter(r => r < 40)).size;
  return [...m.values()].map(v => ({ ...v, profiles: v.profiles.sort((a, b) => useful(b) - useful(a)) })).sort((a, b) => b.weight - a.weight);
}
/** Compact form of data/ir-basics.json -> profiles. */
export const expandBasics = d => d.profiles.map(({ brand, model, seen, p, a, b }) => ({ category: 'TVs', brand, model, seen, source: 'NEXUS-Grundprofil', buttons: Object.entries(b).map(([name, c]) => { const [protocol, address, command] = c.includes(':') ? c.split(':') : [p, a, c]; return { name, signal: { type: 'parsed', protocol, address: parseInt(address, 16), command: parseInt(command, 16) } }; }) }));
