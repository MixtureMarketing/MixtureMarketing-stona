/**
 * Strażnik MIX-1260: kontekstowe linki wewnętrzne W TREŚCI statycznych stron React
 * (A09 — 10 linków z raportu MIX-900, A10 — linki do /audyt-360/ i /wycena/ w 4 stronach
 * usług, plus mapa linków branżowych dla /branza/<slug>/).
 *
 * Test statyczny (styl orphanPages): dla każdej pozycji tabeli plik źródłowy musi mieć
 * `<Link ... to="<href>">` i anchor w TYM SAMYM elemencie Link (bez `</Link>` pomiędzy).
 * Usunięcie / zmiana któregokolwiek linku zaczerwienia test.
 * Drugi test: 0 linków do starego adresu /pozycjonowanie-rzeszow/ (scalony w MIX-898).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDUSTRY_CONTEXT_LINKS } from '../../data/industryContextLinks';
import { routes } from '../../routes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** [etykieta, plik źródłowy, href (ze slashem), fragment anchoru] */
const LINKS: [string, string, string, string][] = [
  // A09 — wiersze tabeli 2.3 z RAPORT-MIX-900
  [
    'A09-1',
    'components/pages/MarketingSeo.tsx',
    '/agencja-seo-rzeszow/',
    'pozycjonowanie SEO w Rzeszowie',
  ],
  [
    'A09-2',
    'components/pages/AboutUs.tsx',
    '/agencja-interaktywna-rzeszow/',
    'agencja interaktywna w Rzeszowie',
  ],
  ['A09-3', 'components/pages/MarketingSeo.tsx', '/audyt-360/', 'bezpłatny audyt SEO i UX strony'],
  [
    'A09-4',
    'components/pages/VisualAudit.tsx',
    '/audyt-360/',
    'darmowy audyt SEO + UX (Mixture Audit 360)',
  ],
  [
    'A09-5',
    'components/articles/CoreWebVitalsArticle.tsx',
    '/audyt-360/',
    'Sprawdź swoją stronę: bezpłatny audyt',
  ],
  [
    'A09-10',
    'components/pages/Ecommerce.tsx',
    '/branza/e-commerce/',
    'rozwiązania dla branży e-commerce',
  ],
  [
    'A09-13',
    'components/pages/CorporateWebsite.tsx',
    '/branza/uslugi-b2b/',
    'strony dla firm usługowych B2B',
  ],
  [
    'A09-17',
    'components/pages/GoogleAds.tsx',
    '/baza-wiedzy/google-ads-skalowanie-budzetu/',
    'skalować budżet Google Ads',
  ],
  // A09-16 (/abonament/vs-wix/) i strona A09-19 (/abonament/professional/) usunięte w MIX-1849:
  // A09-16 opuszczony, link A09-19 przeniesiony do strony agencji (MIX-2202).
  [
    'A09-19',
    'components/pages/AgencjaInteraktywnaRzeszow.tsx',
    '/branza/medycyna/',
    'gabinety medyczne',
  ],
  // A10 — /audyt-360/ i /wycena/ w treści 4 stron usług
  ['A10-seo-audyt', 'components/pages/MarketingSeo.tsx', '/audyt-360/', 'audyt SEO i UX'],
  ['A10-seo-wycena', 'components/pages/MarketingSeo.tsx', '/wycena/', 'wycena projektu online'],
  ['A10-ads-audyt', 'components/pages/GoogleAds.tsx', '/audyt-360/', 'audytu 360 strony'],
  ['A10-ads-wycena', 'components/pages/GoogleAds.tsx', '/wycena/', 'wycenę projektu online'],
  [
    'A10-agencja-audyt',
    'components/pages/AgencjaInteraktywnaRzeszow.tsx',
    '/audyt-360/',
    'audyt 360 strony',
  ],
  [
    'A10-agencja-wycena',
    'components/pages/AgencjaInteraktywnaRzeszow.tsx',
    '/wycena/',
    'wycena projektu online',
  ],
  ['A10-webdev-audyt', 'components/pages/WebDevRzeszow.tsx', '/audyt-360/', 'audyt 360 strony'],
  ['A10-webdev-wycena', 'components/pages/WebDevRzeszow.tsx', '/wycena/', 'wycena projektu online'],
];

/** Wiersze 14 i 15: linki branżowe z mapy slug → link (render sprawdza drugi plik testu). */
const INDUSTRY_EXPECTED: [string, string, string][] = [
  [
    'gabinety-psychologiczne-i-psychoterapia',
    '/web-development/corporate/',
    'strona firmowa dla gabinetu, zgodna z RODO',
  ],
  ['prawo-finanse', '/web-development/corporate/', 'strona firmowa dla kancelarii'],
];

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const squash = (s: string) => s.replace(/\s+/g, ' ');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('MIX-1260: linki kontekstowe w treści (A09 + A10)', () => {
  it.each(LINKS)('%s: %s ma <Link to="%s"> z anchorem "%s"', (_id, file, href, anchor) => {
    expect(href.endsWith('/'), `href ${href} bez slasha na końcu`).toBe(true);
    const src = squash(read(file));
    // anchor w tym samym elemencie Link: bez </Link> między otwarciem a anchorem (TextLink = Link z podkreśleniem, MIX-3984)
    const re = new RegExp(
      `<(?:Text)?Link[^>]*?to="${esc(href)}"[^>]*>(?:(?!</(?:Text)?Link>).){0,200}?${esc(anchor)}`,
      'i',
    );
    expect(re.test(src), `${file}: brak <Link to="${href}"> z anchorem „${anchor}”`).toBe(true);
  });

  it.each(INDUSTRY_EXPECTED)('mapa branż: %s → %s', (slug, href, anchor) => {
    expect(INDUSTRY_CONTEXT_LINKS[slug]?.to).toBe(href);
    expect(INDUSTRY_CONTEXT_LINKS[slug]?.anchor).toBe(anchor);
  });

  it('mapa branż zawiera dokładnie 2 slugi (inne branże bez linku)', () => {
    expect(Object.keys(INDUSTRY_CONTEXT_LINKS).sort()).toEqual(
      INDUSTRY_EXPECTED.map(([slug]) => slug).sort(),
    );
  });

  // MIX-2202: po MIX-1849 żaden link MIX-1260 nie może prowadzić do usuniętej strony
  // (/abonament/*, /strona-w-abonamencie/ itd.) — cel musi być żywą trasą z routes.js
  // albo stroną branży /branza/<slug>/ z CMS.
  it.each([
    ...LINKS.map(([id, , href]) => [id, href] as const),
    ...Object.entries(INDUSTRY_CONTEXT_LINKS).map(([slug, l]) => [`branża ${slug}`, l.to] as const),
  ])('%s: cel %s to istniejąca trasa', (_id, href) => {
    expect(href).not.toMatch(/abonament|abonamenc/);
    const live = (routes as string[]).includes(href) || /^\/branza\/[a-z0-9-]+\/$/.test(href);
    expect(live, `${href} nie ma trasy w routes.js`).toBe(true);
  });

  it('PseoIndustryContent renderuje link z mapy przez <Link to={contextLink.to}>', () => {
    const src = squash(read('components/templates/pseo/PseoIndustryContent.tsx'));
    expect(src).toMatch(/industryContextLink\(data\.slug\)/);
    expect(src).toMatch(/<Link to=\{contextLink\.to\}[^>]*>\s*\{contextLink\.anchor\}/);
  });
});

describe('MIX-1260: 0 linków do /pozycjonowanie-rzeszow/ (scalone w /agencja-seo-rzeszow/)', () => {
  const SCAN_DIRS = ['components', 'data', 'config'];
  const EXCLUDED = new Set(['components/pages/PozycjonowanieRzeszow.tsx']);

  const listFiles = (dir: string): string[] => {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return [];
    return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) return listFiles(rel);
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [rel] : [];
    });
  };
  // komentarze dokumentują scalenie i mogą cytować stary adres — nie są linkami
  const stripComments = (s: string) =>
    s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('skanuje realne pliki', () => {
    const files = SCAN_DIRS.flatMap(listFiles);
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain('components/pages/PozycjonowanieRzeszow.tsx');
  });

  it('żaden plik poza PozycjonowanieRzeszow.tsx nie linkuje do /pozycjonowanie-rzeszow/', () => {
    const hits = SCAN_DIRS.flatMap(listFiles)
      .filter((f) => !EXCLUDED.has(f))
      .filter((f) => /\/pozycjonowanie-rzeszow(?![a-z0-9-])/.test(stripComments(read(f))));
    expect(hits).toEqual([]);
  });
});
