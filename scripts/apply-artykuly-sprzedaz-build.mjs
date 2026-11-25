// MIX-1856: krok budowy po `vite build` (package.json „build”). Tylko przy VITE_MM_ARTYKULY_SPRZEDAZ=1
// dopisuje oba artykuly o SEO do dist/llms.txt. Przy wylaczonym przelaczniku nie czyta ani nie
// zapisuje zadnego pliku (dist bez zmian co do bajta). Sitemap i prerender biora adresy z routes.js.
// Uzycie: node scripts/apply-artykuly-sprzedaz-build.mjs [--dist=<katalog>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addArtykulyToLlms } from './lib/artykulySprzedazBuild.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.find((a) => a.startsWith('--dist='))?.slice('--dist='.length);
const DIST = path.resolve(ROOT, arg ?? 'dist');

if (process.env.VITE_MM_ARTYKULY_SPRZEDAZ !== '1') {
  console.log('artykuly-sprzedaz: przelacznik VITE_MM_ARTYKULY_SPRZEDAZ wylaczony, dist bez zmian');
  process.exit(0);
}

try {
  const llms = path.join(DIST, 'llms.txt');
  fs.writeFileSync(llms, addArtykulyToLlms(fs.readFileSync(llms, 'utf8')));
  console.log('artykuly-sprzedaz: dist/llms.txt z liniami obu artykulow');
} catch (e) {
  console.error(`artykuly-sprzedaz: BLAD: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
