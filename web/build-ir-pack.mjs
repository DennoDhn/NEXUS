// Builds data/ir-pack.json from Flipper-IRDB files whose content was added after the CC0 commit.
// usage: node tools-pack.mjs <bare clone with history> <working copy>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseIrFile } from './src/ir.js';
const [repo, work] = process.argv.slice(2), BASE = '2319685f2cbf0cd3f809609622cade14d24fb819';
const tree = rev => execFileSync('git', ['-C', repo, 'ls-tree', '-r', '-z', rev], { maxBuffer: 1e9 }).toString().split('\0').filter(l => l.endsWith('.ir')).map(l => { const [meta, path] = l.split('\t'); return { blob: meta.split(' ')[2], path }; });
const old = new Set(tree(BASE).map(f => f.blob)), oldPaths = new Set(tree(BASE).map(f => f.path));
const profiles = [], left = [];
for (const { blob, path } of tree('HEAD')) {
  if (old.has(blob)) continue;
  // An edited older file still contains older, uncovered work: only files that are new as a whole qualify.
  if (oldPaths.has(path) || path.startsWith('_Converted_')) { left.push(path); continue; }
  const parts = path.split('/');
  let buttons = [];
  try { ({ buttons } = parseIrFile(readFileSync(`${work}/${path}`, 'utf8'))); } catch { /* not a valid .ir file */ }
  if (!buttons.length) { left.push(path); continue; }
  const file = parts.at(-1).replace(/\.ir$/, '');
  const brand = parts.length > 2 ? parts[1] : file.split(/[_ ]/)[0];
  profiles.push({ category: parts[0], brand: brand.replace(/_/g, ' '), model: file.replace(new RegExp(`^${brand}[_ -]*`, 'i'), '').replace(/_/g, ' ') || file, source: path, buttons });
}
const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD']).toString().trim();
writeFileSync('data/ir-pack.json', JSON.stringify({ format: 'nexus-ir-pack', version: 1, license: 'CC0-1.0', source: 'https://github.com/Lucaslhm/Flipper-IRDB', commit: head, base: BASE, profiles }));
const by = {}; for (const p of profiles) by[p.category] = (by[p.category] || 0) + 1;
console.log(profiles.length, 'profiles', profiles.reduce((n, p) => n + p.buttons.length, 0), 'buttons', by, 'excluded', left.length);
