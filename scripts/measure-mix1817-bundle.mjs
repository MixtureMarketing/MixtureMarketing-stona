#!/usr/bin/env node
/**
 * MIX-2554 (przygotowanie odbioru MIX-1817, K2): rozmiar JS konfiguratora /wycena/ z manifestu Vite.
 *
 *   node scripts/measure-mix1817-bundle.mjs <katalog dist> [<etykieta>]
 *
 * Wymaga budowy z `vite build --manifest` (dist/.vite/manifest.json). Liczy (gzip -9, bajty):
 *  - wejscie: domknięcie statycznych importów index.html (JS ładowany na każdej stronie),
 *  - konfigurator: domknięcie (statyczne + dynamiczne importy) strony components/pages/WycenaCalculator.tsx
 *    bez plików już obecnych w wejściu,
 *  - strona: statyczne domknięcie WycenaCalculator.tsx bez wejścia (ładowane przy wejściu na /wycena/);
 *    page_load = wejscie + strona,
 *  - razem = wejscie + konfigurator (JS, który /wycena/ może pobrać).
 * Wypisuje jedną linię JSON. Tylko odczyt plików dist.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [dist, label = ''] = process.argv.slice(2);
if (!dist) {
  console.error('użycie: measure-mix1817-bundle.mjs <dist> [etykieta]');
  process.exit(2);
}
const manifestPath = path.join(dist, '.vite', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const PAGE = 'components/pages/WycenaCalculator.tsx';

const entryKey = Object.keys(manifest).find((k) => manifest[k].isEntry && /index\.html$/.test(k));
if (!entryKey) throw new Error('brak wejścia index.html w manifeście');
if (!manifest[PAGE]) throw new Error(`brak ${PAGE} w manifeście`);

function closure(start, withDynamic) {
  const seen = new Set();
  const stack = [start];
  while (stack.length) {
    const k = stack.pop();
    if (seen.has(k) || !manifest[k]) continue;
    seen.add(k);
    for (const i of manifest[k].imports || []) stack.push(i);
    if (withDynamic) for (const i of manifest[k].dynamicImports || []) stack.push(i);
  }
  return seen;
}

const gz = (file) => zlib.gzipSync(fs.readFileSync(path.join(dist, file)), { level: 9 }).length;
const raw = (file) => fs.statSync(path.join(dist, file)).size;
const files = (keys) => [...new Set([...keys].map((k) => manifest[k].file).filter((f) => /\.js$/.test(f)))];
const sum = (list, fn) => list.reduce((a, f) => a + fn(f), 0);

const entryFiles = files(closure(entryKey, false));
const entrySet = new Set(entryFiles);
const calcFiles = files(closure(PAGE, true)).filter((f) => !entrySet.has(f));
// Statyczne domknięcie strony (ładowane przy wejściu na /wycena/), bez plików wejścia.
const pageFiles = files(closure(PAGE, false)).filter((f) => !entrySet.has(f));

const out = {
  label,
  entry_js: entryFiles.length,
  entry_gzip: sum(entryFiles, gz),
  entry_raw: sum(entryFiles, raw),
  page_js: pageFiles.length,
  page_gzip: sum(pageFiles, gz),
  page_raw: sum(pageFiles, raw),
  page_load_gzip: sum(entryFiles, gz) + sum(pageFiles, gz),
  calc_js: calcFiles.length,
  calc_gzip: sum(calcFiles, gz),
  calc_raw: sum(calcFiles, raw),
};
out.total_gzip = out.entry_gzip + out.calc_gzip;
out.total_raw = out.entry_raw + out.calc_raw;
console.log(JSON.stringify(out));
