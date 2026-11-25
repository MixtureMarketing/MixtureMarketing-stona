/**
 * Orientacyjne ceny w hero strony głównej (MIX-1327, decyzja Jakuba 21.11: P2 A, P3 A, P4 A).
 * Kwoty = najniższa cena pakietu w Sanity (`pricingSection` landing-page, corporate-website,
 * ecommerce). Zgodności pilnuje tests/seo/heroPrice.test.tsx (migawka
 * tests/fixtures/mix1327/sanity-pricing.json); z żywym Sanity porównuje
 * `node scripts/check-hero-price.mjs`. Linia jest za przełącznikiem VITE_MM_HERO_PRICE.
 */

export interface HeroPriceItem {
  /** Kategoria sekcji cennika w Sanity. */
  category: 'landing-page' | 'corporate-website' | 'ecommerce';
  /** Nazwa w zdaniu. */
  label: string;
  /** Cena „od” w złotych netto. */
  from: number;
}

export const HERO_PRICE_ITEMS: readonly HeroPriceItem[] = [
  { category: 'landing-page', label: 'landing page', from: 2500 },
  { category: 'corporate-website', label: 'strona firmowa', from: 5500 },
  { category: 'ecommerce', label: 'sklep', from: 9500 },
];

export const HERO_PRICE_COPY = {
  lead: 'Orientacyjnie:',
  suffix: 'netto.',
  linkText: 'Policz swoją wycenę',
  href: '/wycena/',
} as const;

/** „2500” → „2 500 zł” (twarde spacje: kwota nie łamie się między liniami). */
export const formatPln = (n: number): string =>
  `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0zł`;
