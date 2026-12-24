import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { encode, parseIrFile, toIrFile, parsePronto, PROTOCOLS } from '../src/ir.js';
const close = (a, b) => Math.abs(a - b) <= Math.max(0.3 * b, 200);

test('NEC frame has the documented shape', () => {
  const { hz, us } = encode({ type: 'parsed', protocol: 'NEC', address: 4, command: 8 });
  assert.equal(hz, 38000); assert.equal(us.length, 67);
  assert.equal(us.reduce((a, b) => a + b), 9000 + 4500 + 16 * 1120 + 16 * 2250 + 560);
});
test('out-of-range values and unknown protocols are refused', () => {
  assert.throws(() => encode({ type: 'parsed', protocol: 'NEC', address: 0x104, command: 1 }), /Adresse/);
  assert.throws(() => encode({ type: 'parsed', protocol: 'Foo', address: 1, command: 1 }), /nicht unterst/);
  assert.throws(() => encode({ type: 'raw', hz: 38000, us: [30000, 500, 500] }), /zu langen Impuls/);
});
test('every protocol survives export and import', () => {
  const buttons = Object.entries(PROTOCOLS).map(([protocol, p]) => ({ name: protocol, signal: { type: 'parsed', protocol, address: 2 ** p.addr - 2, command: 2 ** p.cmd - 3 } }));
  buttons.push({ name: 'Kühlen 22', signal: { type: 'raw', hz: 38000, us: [9000, 4500, 560] } });
  assert.deepEqual(parseIrFile(toIrFile(buttons)), { buttons, skipped: [] });
});
test('Pronto import', () => {
  const s = parsePronto('0000 006D 0002 0000 0157 00AC 0015 0689');
  assert.equal(s.us.length, 4); assert.ok(Math.abs(s.hz - 38028) < 60); assert.ok(close(s.us[0], 9000));
});
// Reference recordings from the Flipper Zero test suite (GPL, not shipped): set FLIPPER_IRTESTS to their folder.
const dir = process.env.FLIPPER_IRTESTS;
test('timings match Flipper reference recordings', { skip: !dir || !existsSync(dir) }, () => {
  const le = s => s.split(' ').reduce((v, b, i) => v + parseInt(b, 16) * 256 ** i, 0);
  const seen = {}; let mismatched = [];
  for (const file of readdirSync(dir)) {
    const blocks = Object.fromEntries(readFileSync(`${dir}/${file}`, 'utf8').split(/\nname: /).slice(1).map(b => [b.slice(0, b.indexOf('\n')), b]));
    for (const [name, body] of Object.entries(blocks)) {
      const m = /^decoder_input(\d+)$/.exec(name); const exp = m && blocks[`decoder_expected${m[1]}`];
      if (!exp) continue;
      const raw = /data: (.*)/.exec(body)[1].trim().split(/\s+/).map(Number).slice(1);
      const first = /protocol: (\S+)\naddress: (.*)\ncommand: (.*)\nrepeat: false/.exec(exp);
      if (!first || !PROTOCOLS[first[1]]) continue;
      const signal = { type: 'parsed', protocol: first[1], address: le(first[2]), command: le(first[3]) };
      const p = PROTOCOLS[signal.protocol];
      const ok = [0, 1].some(toggle => { const f = p.make(signal.address, signal.command, toggle); return f.every((t, i) => raw[i] !== undefined && close(raw[i], t)); });
      (seen[signal.protocol] ??= [0, 0])[ok ? 0 : 1]++;
      if (!ok) mismatched.push(`${file} ${name}`);
    }
  }
  console.log('reference frames ok/bad', JSON.stringify(seen), mismatched.join('; '));
  assert.equal(mismatched.length, 0); assert.ok(Object.keys(seen).length >= 10);
});
import { expandBasics, keyInfo, sortKeys, powerVariants } from '../src/ir.js';
const J = f => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url))), basics = expandBasics(J('ir-basics.json')), packs = [...basics, ...J('ir-extra.json').profiles, ...J('ir-pack.json').profiles];
test('every shipped key can be sent, TV brands with priority are complete', () => {
  for (const p of packs) for (const b of p.buttons) encode(b.signal);
  for (const brand of ['Samsung', 'LG', 'Sony', 'Philips', 'Panasonic', 'Hisense', 'TCL']) {
    const list = packs.filter(p => p.brand === brand && p.category === 'TVs'), v = powerVariants(list); assert.ok(v.length, brand);
    for (const p of basics.filter(p => p.brand === brand)) { const l = p.buttons.map(b => keyInfo(b.name).label); for (const need of ['Ein/Aus', 'Lauter', 'Leiser', 'Stumm']) assert.ok(l.includes(need), `${brand} ${need}`); assert.equal(new Set(p.buttons.map(b => JSON.stringify(b.signal))).size, p.buttons.length, `${brand} ${p.model}: ein Code doppelt`); }
  }
});
test('own basic profiles agree with independent recordings (SmartIR)', () => {
  const extra = J('ir-extra.json').profiles.filter(p => p.source.startsWith('SmartIR') && p.category === 'TVs'); let same = 0; const other = [];
  for (const b of basics) for (const key of b.buttons) { const l = keyInfo(key.name).label; if (!['Lauter', 'Leiser', 'Stumm', 'Programm +', 'Programm −'].includes(l)) continue;
    for (const e of extra.filter(p => p.brand === b.brand)) for (const x of e.buttons) if (keyInfo(x.name).label === l && x.signal.protocol === key.signal.protocol && x.signal.address === key.signal.address) x.signal.command === key.signal.command ? same++ : other.push(`${b.brand} ${l}`); }
  console.log('agreeing keys', same, 'different', other.join('; ')); assert.ok(same > 40); assert.equal(other.length, 0);
});
test('key names are unified and sorted', () => {
  assert.deepEqual(['VOL+', 'Vol_dn', 'POWER', 'Ch_next', 'Num_7', 'Netflix'].map(n => keyInfo(n).label), ['Lauter', 'Leiser', 'Ein/Aus', 'Programm +', '7', 'Netflix']);
  assert.deepEqual(sortKeys([{ name: 'X' }, { name: 'Vol_up' }, { name: 'Power' }]).map(b => b.name), ['Power', 'Vol_up', 'X']);
});
test('held key: complete frame first, then the repeated part, both end with a pause', async () => {
  const { encode, encodeHold } = await import('../src/ir.js');
  for (const [protocol, address, command] of [['NEC', 4, 8], ['Samsung32', 7, 2], ['SIRC', 1, 21], ['RC5', 0, 12], ['RC6', 0, 12], ['Kaseikyo', 0x20020, 0x3d], ['Pioneer', 0xa5, 0x1c], ['RCA', 15, 0x2a]]) {
    const s = { type: 'parsed', protocol, address, command }, h = encodeHold(s), one = encode(s); assert.deepEqual(h.us.slice(0, h.first - 1), one.us, protocol); assert.equal(h.first % 2, 0); assert.equal(h.us.length % 2, 0); assert.ok(h.us.length > h.first && h.us[h.first - 1] >= 5000 && h.us.at(-1) >= 5000);
  }
  assert.deepEqual(encodeHold({ type: 'parsed', protocol: 'NEC', address: 4, command: 8 }).us.slice(-4, -1), [9000, 2250, 560]); assert.equal(encodeHold({ type: 'raw', hz: 38000, us: Array(601).fill(500) }), null);
});
test('common keys carry a German label, each label once', async () => {
  const { keyInfo } = await import('../src/ir.js'); for (const [n, l] of [['Next', 'Vor'], ['prev', 'Zurück (Titel)'], ['Vol_dn', 'Leiser'], ['HDMI 2', 'HDMI 2'], ['bt', 'Bluetooth'], ['Temp+', 'Wärmer'], ['up_arrow', 'Hoch'], ['Fast_ba', 'Rückspulen'], ['Open/Close', 'Auswerfen'], ['Sonst_was', 'Sonst was']]) assert.equal(keyInfo(n).label, l);
});
