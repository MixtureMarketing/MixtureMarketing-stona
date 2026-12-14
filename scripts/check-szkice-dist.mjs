// MIX-2787: krok budowy po `vite build` (package.json „build”). Z wyłączonym przełącznikiem szkicu
// (dziś VITE_MM_REALIZACJA_AIQP) dist nie może mieć jego treści; trafienie = rc 1 i build staje.
// Uzycie: node scripts/check-szkice-dist.mjs [--dist=<katalog>]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { znajdzSzkice } from './lib/szkiceDist.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.find((a) => a.startsWith('--dist='))?.slice('--dist='.length);
const DIST = path.resolve(ROOT, arg ?? 'dist');

try {
  const trafienia = znajdzSzkice(DIST, process.env);
  if (trafienia.length > 0) {
    for (const t of trafienia) console.error(`szkice: ${t.plik}: tresc szkicu ${t.flaga} w dist`);
    console.error(`szkice: BLAD: ${trafienia.length} trafien przy wylaczonym przelaczniku`);
    process.exit(1);
  }
  console.log('szkice: dist bez tresci szkicow za wylaczonymi przelacznikami (0 trafien)');
} catch (e) {
  console.error(`szkice: BLAD: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
