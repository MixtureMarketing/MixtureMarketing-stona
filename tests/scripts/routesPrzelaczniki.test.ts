import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * MIX-2114 (scalenie MIX-2054, 1327, 1856 do integracja): każdy przełącznik trasy z routes.js
 * musi być naprawdę użyty w liście `routes` (sitemap i prerender), nie tylko zdefiniowany.
 * Wcześniej testy sprawdzały same funkcje (artykulySprzedazRoutes, realizacjaAiqpRoutes), więc
 * zgubienie ich rozwinięcia w `routes` przy rozwiązywaniu konfliktu przechodziło niezauważone.
 */
const PRZELACZNIKI: Array<[string, string[]]> = [
  ['VITE_MM_CENNIK', ['/cennik/']],
  [
    'VITE_MM_ARTYKULY_SPRZEDAZ',
    [
      '/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony/',
      '/baza-wiedzy/seo-lokalne-dla-malej-firmy/',
    ],
  ],
  ['VITE_MM_REALIZACJA_AIQP', ['/portfolio/ai-q-plast/']],
  ['VITE_MM_PORTFOLIO_NP_PSYCHON', ['/portfolio/psychon/']],
];

const wczytajTrasy = async (): Promise<string[]> => {
  vi.resetModules();
  return ((await import('../../routes.js')) as { routes: string[] }).routes;
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('routes.js: przełączniki tras użyte w liście routes (MIX-2114)', () => {
  it.each(PRZELACZNIKI)('%s=1: adresy są w routes dokładnie raz', async (flaga, adresy) => {
    vi.stubEnv(flaga, '1');
    const trasy = await wczytajTrasy();
    for (const a of adresy) expect(trasy.filter((r) => r === a)).toHaveLength(1);
  });

  it.each(PRZELACZNIKI)('%s pusty: żadnego z adresów w routes', async (flaga, adresy) => {
    vi.stubEnv(flaga, '');
    const trasy = await wczytajTrasy();
    for (const a of adresy) expect(trasy).not.toContain(a);
  });
});
