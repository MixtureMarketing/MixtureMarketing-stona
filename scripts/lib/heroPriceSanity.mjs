/**
 * MIX-1327: najniższa cena pakietu w sekcjach cennika Sanity (`pricingSection`).
 * Wspólne dla testu (migawka w tests/fixtures/mix1327/) i skryptu scripts/check-hero-price.mjs
 * (żywe Sanity). Pakiety bez liczby („Wycena”) pomijamy; „5 500”, „2500” i „5 500 zł” to liczby.
 */

/** Zapytanie GROQ: sekcje cennika z pakietami (tylko odczyt). */
export const HERO_PRICE_QUERY =
  '*[_type=="pricingSection" && category in ["landing-page","corporate-website","ecommerce"]]' +
  '{_id,category,"packages":packages[]->{_id,title,price}} | order(category asc)';

/** Cena pakietu jako liczba złotych albo null, gdy to nie kwota (np. „Wycena”). */
export function parsePrice(price) {
  if (typeof price === 'number') return Number.isFinite(price) && price > 0 ? price : null;
  if (typeof price !== 'string') return null;
  const digits = price.replace(/[\s\u00a0\u202f]/g, '').replace(/zł$/i, '');
  if (!/^\d+$/.test(digits)) return null;
  const n = Number(digits);
  return n > 0 ? n : null;
}

/** Najniższa cena pakietu w każdej kategorii: { 'landing-page': 2500, ... }. */
export function minPrices(sections) {
  const out = {};
  for (const s of sections ?? []) {
    const nums = (s.packages ?? []).map((p) => parsePrice(p?.price)).filter((n) => n !== null);
    if (nums.length) out[s.category] = Math.min(...nums);
  }
  return out;
}

/** Rozbieżności kwot z hero względem cen z Sanity (pusta lista = zgodne). */
export function compareHeroPrices(items, sections) {
  const min = minPrices(sections);
  const diffs = [];
  for (const it of items) {
    if (!(it.category in min)) diffs.push(`${it.category}: brak sekcji albo kwoty w Sanity`);
    else if (min[it.category] !== it.from)
      diffs.push(`${it.category}: hero ${it.from}, Sanity od ${min[it.category]}`);
  }
  return diffs;
}

/** Kwoty z config/heroPrice.ts czytanego jako tekst (`category: '…', … from: 2500`). */
export function readHeroItems(src) {
  return [...src.matchAll(/category:\s*'([a-z-]+)'[^}]*?from:\s*(\d+)/g)].map((m) => ({
    category: m[1],
    from: Number(m[2]),
  }));
}
