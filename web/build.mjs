// Bundles everything into one HTML file. ../docs: hosted version (GitHub Pages). firmware stick.html.gz: small version served by the stick.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { expandBasics } from './src/ir.js';
const read = f => readFileSync(new URL(f, import.meta.url), 'utf8'), { version } = JSON.parse(read('package.json'));
const mods = { ir: ['encode', 'encodeHold', 'parseIrFile', 'parsePronto', 'toIrFile', 'PROTOCOLS', 'keyInfo', 'sortKeys', 'powerVariants'], link: ['Receiver', 'crc32'], sync: ['planRemote', 'keyOf', 'checkBackup', 'behind', 'KINDS', 'delta', 'cut', 'counterpart'], store: null, auth: ['hex', 'unhex', 'shared', 'proof', 'admitCode', 'parseSession'], device: ['Device'], courier: ['Courier', 'pairCode', 'rawKey', 'dbList'], data: ['vendor', 'company', 'security', 'assess', 'standard', 'camera', 'runs', 'collect', 'compare', 'channels', 'label', 'report', 'buildExport', 'loadVendors'] };
const strip = s => s.replace(/^import .*$/gm, '').replace(/^export (?=const|function|class|async)/gm, '');
let js = `(function(){${read('vendor/nacl.cjs')}}).call(globalThis);\nconst nacl=globalThis.nacl;\n`;
for (const [m, names] of Object.entries(mods)) { const src = read(`src/${m}.js`), all = [...src.matchAll(/^export (?:async )?(?:const|function|class) (\w+)/gm)].map(x => x[1]); js += m === 'store' ? `const store=(()=>{${strip(src)}\nreturn{${all}}})();\n` : `const {${names}}=(()=>{${strip(src)}\nreturn{${names}}})();\n`; }
js += strip(read('src/app.js')).replace('__VERSION__', version);
const safe = s => s.replaceAll('</', '<\\/').replaceAll('<!--', '<\\!--');
// The policy is enforced by the browser: the hosted page has no permission to contact any server, so no data can leave the phone unnoticed.
const page = (pre, connect) => {
  const script = safe(pre + js), hash = createHash('sha256').update(script).digest('base64');
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src ${connect}; worker-src 'self'; form-action 'none'; base-uri 'none'`;
  return read('src/index.html').replace('/*CSP*/', () => csp).replace('/*CSS*/', () => read('src/style.css')).replace('/*JS*/', () => script);
};
const cc0 = JSON.parse(read('data/ir-pack.json')), all = [...expandBasics(JSON.parse(read('data/ir-basics.json'))), ...JSON.parse(read('data/ir-extra.json')).profiles, ...cc0.profiles];
// Same signals under a second name are left out, also televisions with only one or two keys: they would hide better profiles.
const known = new Set(), profiles = all.filter(p => { const k = [p.category, p.brand.toLowerCase(), ...p.buttons.map(b => JSON.stringify(b.signal)).sort()].join('|'); return !known.has(k) && known.add(k) && !(p.category === 'TVs' && p.buttons.length < 3); })
  .map(p => ({ ...p, buttons: p.buttons.filter((b, i) => p.buttons.findIndex(x => x.name === b.name && JSON.stringify(x.signal) === JSON.stringify(b.signal)) === i) }));
const pack = `globalThis.NX_PACK=${JSON.stringify({ profiles })};`;
const site = new URL('../docs/', import.meta.url); mkdirSync(site, { recursive: true });
const full = page(`${pack}globalThis.NX_VENDORS=${read('data/vendors.json')};\n`, "'none'");
const stick = gzipSync(page(`globalThis.NX_STICK=true;${pack}\n`, "'self' ws://192.168.4.1 ws://localhost:*"), { level: 9 });
writeFileSync(new URL('index.html', site), full); writeFileSync(new URL('sw.js', site), read('src/sw.js').replace('__CACHE__', `nexus-${createHash('sha256').update(full).digest('hex').slice(0, 12)}`)); writeFileSync(new URL('.nojekyll', site), '');
// The page was first published at /NEXUS/docs/. The browser storage belongs to the domain, so only the address changes.
mkdirSync(new URL('docs/', site), { recursive: true }); writeFileSync(new URL('docs/index.html', site), '<!doctype html><meta charset="utf-8"><title>NEXUS</title><meta http-equiv="refresh" content="0;url=../"><a href="../">NEXUS ist umgezogen</a>\n');
const firmware = new URL('../firmware/probe/main/', import.meta.url); if (existsSync(firmware)) writeFileSync(new URL('stick.html.gz', firmware), stick);
console.log(`hosted ${full.length} B, stick ${stick.length} B, ${profiles.length} IR profiles, ${profiles.reduce((n, p) => n + p.buttons.length, 0)} keys`);
