// Builds data/ir-extra.json from MIT-licensed sources: SmartIR (media players) and infrared-protocols (LG, Samsung TVs).
// usage: node build-ir-extra.mjs <SmartIR checkout> <unpacked infrared-protocols wheel>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { encode, PROTOCOLS } from './src/ir.js';
const [smart, hai] = process.argv.slice(2);
const near = (a, b) => Math.abs(a - b) <= Math.max(0.3 * b, 200);
const matches = (raw, f) => f.length <= raw.length + 1 && f.every((t, i) => raw[i] !== undefined && near(raw[i], t)) && (raw.length <= f.length + 1 || raw[f.length] > 4000);
const lsb = (b, i, n) => b.slice(i, i + n).reduce((v, x, k) => v + x * 2 ** k, 0);
/** Raw timings -> parsed signal, accepted only if our encoder reproduces the recording. */
function identify(raw) {
  const space = (from, limit) => { const b = []; for (let i = from + 1; i < raw.length && raw[i] < 4000; i += 2) b.push(raw[i] > limit ? 1 : 0); return b; };
  const tries = [];
  if (near(raw[0], 9000) || near(raw[0], 4500) || near(raw[0], 8500)) { const b = space(2, 1100); if (b.length >= 32) tries.push(['NEC', lsb(b, 0, 8), lsb(b, 16, 8)], ['Samsung32', lsb(b, 0, 8), lsb(b, 16, 8)], ['NECext', lsb(b, 0, 16), lsb(b, 16, 16)]); }
  if (near(raw[0], 3456)) { const b = space(2, 860); if (b.length >= 48) { const B = i => lsb(b, i * 8, 8); tries.push(['Kaseikyo', (B(4) >> 6) * 2 ** 24 + B(1) * 65536 + B(0) * 256 + (B(2) >> 4) * 16 + (B(3) & 15), (B(3) >> 4) + (B(4) & 63) * 16]); } }
  if (near(raw[0], 4000)) { const b = space(2, 1500); if (b.length >= 24) tries.push(['RCA', lsb(b, 0, 4), lsb(b, 4, 8)]); }
  if (near(raw[0], 2400)) { const b = []; for (let i = 2; i < raw.length; i += 2) { b.push(raw[i] > 900 ? 1 : 0); if ((raw[i + 1] ?? 9999) > 4000) break; } const p = { 12: 'SIRC', 15: 'SIRC15', 20: 'SIRC20' }[b.length]; if (p) tries.push([p, lsb(b, 7, b.length - 7), lsb(b, 0, 7)]); }
  if (raw[0] < 2000 && raw[0] > 600) for (const p of ['RC5', 'RC5X']) for (let a = 0; a < 32; a++) for (let c = 0; c < 64; c++) tries.push([p, a, c]);
  if (near(raw[0], 2666)) for (const a of [0, 4, 5, 8, 16, 20, 21]) for (let c = 0; c < 256; c++) tries.push(['RC6', a, c]);
  for (const [protocol, address, command] of tries) for (const t of PROTOCOLS[protocol].toggle ? [0, 1] : [0]) { let f; try { f = PROTOCOLS[protocol].make(address, command, t); } catch { continue; } const tight = f.length > 60 || /RC/.test(protocol); if (tight && matches(raw, f)) return { type: 'parsed', protocol, address, command }; }
  return null;
}
function broadlink(b64) {
  const d = Buffer.from(b64, 'base64'); if (d[0] !== 0x26) return null;
  const end = Math.min(4 + d.readUInt16LE(2), d.length), us = []; let i = 4;
  while (i < end) { let v = d[i++]; if (!v) { if (i + 2 > d.length) break; v = d.readUInt16BE(i); i += 2; } us.push(Math.round(v * 8192 / 269)); }
  return { us, hz: 38000 };
}
function signal(code, enc) {
  let r = null;
  if (enc === 'Base64') r = broadlink(code); else if (enc === 'Raw') r = { hz: 38000, us: (Array.isArray(code) ? code : JSON.parse(code)).map(x => Math.abs(x)) };
  if (!r || r.us.length < 20) return null;
  const s = identify(r.us); if (s) return s;
  // Unknown protocol: keep the first two frames, because Sharp and others send a second, inverted frame.
  const gaps = r.us.flatMap((t, i) => i % 2 && t > 8000 ? [i] : []), us = r.us.slice(0, gaps[1] ?? undefined); if (us.length % 2 === 0) us.pop();
  const raw = { type: 'raw', hz: r.hz, us }; try { encode(raw); } catch { return null; } return raw;
}
const AUDIO = /^(Yamaha|RME|Logitech|Pioneer|JBL|Edifier|Kanto|Onkyo|JVC|Dialog|Denon|Cambridge Audio|Grunding)$/, BOX = /^(Pace|Silver|Sky|ZTE)$/, PROJ = /^(OPTOMA|Epson)$/;
const NAME = { off: 'Off', on: 'On', power: 'Power', previousChannel: 'Ch_prev', nextChannel: 'Ch_next', volumeDown: 'Vol_dn', volumeUp: 'Vol_up', mute: 'Mute' };
const profiles = [], stat = { parsed: 0, raw: 0, dropped: 0 };
for (const f of readdirSync(`${smart}/codes/media_player`).filter(f => f.endsWith('.json')).sort()) {
  const d = JSON.parse(readFileSync(`${smart}/codes/media_player/${f}`, 'utf8')), buttons = [];
  const add = (name, code) => { if (typeof code !== 'string' && !Array.isArray(code) || !code.length) return; const s = signal(Array.isArray(code) && typeof code[0] === 'string' ? code[0] : code, d.commandsEncoding); stat[s ? s.type : 'dropped']++; if (s) buttons.push({ name, signal: s }); };
  for (const [k, v] of Object.entries(d.commands)) if (k === 'sources') for (const [n, c] of Object.entries(v)) add(n.replace(/^Channel (\d)$/, '$1'), c); else add(NAME[k] ?? k, v);
  const on = buttons.find(b => b.name === 'On'), off = buttons.find(b => b.name === 'Off');
  if (on && off && JSON.stringify(on.signal) === JSON.stringify(off.signal)) { on.name = 'Power'; buttons.splice(buttons.indexOf(off), 1); }
  if (!buttons.length) continue;
  const brand = d.manufacturer.replace('Grunding', 'Grundig').replace('OPTOMA', 'Optoma'), models = [...new Set(d.supportedModels.map(m => m.replace(new RegExp(`^${brand} `, 'i'), '')))];
  profiles.push({ category: AUDIO.test(d.manufacturer) || f === '1041.json' ? 'Audio_and_Video_Receivers' : BOX.test(d.manufacturer) ? 'Streaming_Devices' : PROJ.test(d.manufacturer) ? 'Projectors' : 'TVs', brand, model: models.slice(0, 4).join(', ') + (models.length > 4 ? ` und ${models.length - 4} weitere` : ''), source: `SmartIR media_player/${f}`, buttons });
}
for (const [file, brand, protocol, address, cls] of [['lg', 'LG', 'NEC', 4, 'LGTVCode'], ['samsung', 'Samsung', 'Samsung32', 7, 'SamsungTVCode']]) {
  const src = readFileSync(`${hai}/infrared_protocols/codes/${file}/tv.py`, 'utf8').split(`class ${cls}(`)[1].split(/\n    def |\nclass /)[0];
  const T = { VOLUME_UP: 'Vol_up', VOLUME_DOWN: 'Vol_dn', CHANNEL_UP: 'Ch_next', CHANNEL_DOWN: 'Ch_prev', POWER_ON: 'On', POWER_OFF: 'Off', INPUT: 'Source', RETURN: 'Back' };
  // Service codes open factory menus and can misconfigure a TV: left out on purpose.
  const buttons = [...src.matchAll(/^ {4}([A-Z0-9_]+) = 0x([0-9A-F]+)$/gm)].filter(([, n]) => !/^(IN_START|EZ_ADJUST|FACTORY|SERVICE)/.test(n)).map(([, n, c]) => ({ name: T[n] ?? n.replace(/^NAV_|^NUM_/, '').toLowerCase().replace(/^./, x => x.toUpperCase()), signal: { type: 'parsed', protocol, address, command: parseInt(c, 16) } }));
  profiles.push({ category: 'TVs', brand, model: 'Alle Tasten', source: `infrared-protocols ${file}/tv.py`, buttons });
}
for (const p of profiles) for (const b of p.buttons) encode(b.signal);
writeFileSync('data/ir-extra.json', JSON.stringify({ license: 'MIT', profiles }));
console.log(profiles.length, 'profiles', profiles.reduce((n, p) => n + p.buttons.length, 0), 'buttons', stat);
for (const p of profiles.filter(p => p.category === 'TVs')) { const c = {}; for (const b of p.buttons) { const k = b.signal.type === 'raw' ? 'raw' : `${b.signal.protocol}:${b.signal.address.toString(16)}`; c[k] = (c[k] ?? 0) + 1; } console.log(p.brand, '|', p.model.slice(0, 40), JSON.stringify(c)); }
