#!/usr/bin/env node
/**
 * MIX-1327: ręczne porównanie kwot z hero strony głównej (config/heroPrice.ts) z żywym Sanity
 * (projekt azuef2ua, dataset production, publiczne API CDN, tylko odczyt, jedno żądanie).
 *
 *   node scripts/check-hero-price.mjs            # porównanie z żywym Sanity
 *   node scripts/check-hero-price.mjs --zapisz   # to samo + nadpisanie migawki testu
 *
 * Kod wyjścia: 0 = zgodne, 1 = rozbieżność (lista na stderr), 2 = błąd sieci/odpowiedzi.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HERO_PRICE_QUERY,
  compareHeroPrices,
  minPrices,
  readHeroItems,
} from './lib/heroPriceSanity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = process.env.VITE_SANITY_PROJECT_ID || 'azuef2ua';
const DATASET = process.env.VITE_SANITY_DATASET || 'production';
const SNAPSHOT = path.join(root, 'tests/fixtures/mix1327/sanity-pricing.json');

const items = readHeroItems(fs.readFileSync(path.join(root, 'config/heroPrice.ts'), 'utf8'));
if (items.length !== 3) {
  console.error(`config/heroPrice.ts: oczekiwano 3 kwot, jest ${items.length}`);
  process.exit(2);
}
const url = new URL(`https://${PROJECT}.apicdn.sanity.io/v2024-01-21/data/query/${DATASET}`);
url.searchParams.set('query', HERO_PRICE_QUERY);
let sections;
try {
  const r = await fetch(url, { headers: { 'user-agent': 'MixtureE2E/1 check-hero-price' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  sections = (await r.json()).result;
  if (!Array.isArray(sections)) throw new Error('brak tablicy result');
} catch (e) {
  console.error(`Sanity: ${e.message}`);
  process.exit(2);
}
console.log('hero:  ', JSON.stringify(Object.fromEntries(items.map((i) => [i.category, i.from]))));
console.log('Sanity:', JSON.stringify(minPrices(sections)));
if (process.argv.includes('--zapisz')) {
  const day = new Date().toISOString().slice(0, 10);
  const out = {
    _zrodlo: `Sanity ${PROJECT}/${DATASET}, zapytanie HERO_PRICE_QUERY (scripts/lib/heroPriceSanity.mjs), migawka ${day} (MIX-1327)`,
    result: sections,
  };
  fs.writeFileSync(SNAPSHOT, JSON.stringify(out, null, 2) + '\n');
  console.log(`zapisano ${path.relative(root, SNAPSHOT)}`);
}
const diffs = compareHeroPrices(items, sections);
if (diffs.length) {
  for (const d of diffs) console.error(`ROZBIEŻNOŚĆ ${d}`);
  process.exit(1);
}
console.log('OK: kwoty w hero zgodne z najniższą ceną pakietu w Sanity');
