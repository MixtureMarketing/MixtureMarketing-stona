// MIX-1856: treść dwóch artykułów o SEO. Długość 1200–1800 słów, FAQ 4–6 pytań, bez obietnic pozycji
// i wyniku, kwoty tylko opublikowane już na stronie (tabela docs/tresci/MIX-1856-zrodla.md, każda kwota
// w pliku źródłowym), bez oferty miesięcznej strony WWW (MIX-1849), wymagane odnośniki.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { TITLE_MAX } from '../../utils/seo/title';
import {
  KOSZT_SEO_SLUG,
  SALES_ARTICLES,
  SEO_LOKALNE_SLUG,
  SEO_SERVICE_PATH,
  SITE_PRICE_ARTICLE_PATH,
  salesArticleTexts,
  type SalesArticleContent,
} from '../../data/content/articles/sales-seo';

const root = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const strip = (h: string) => h.replace(/<[^>]*>/g, '');

const countWords = (texts: string[]) =>
  texts.reduce((n, t) => n + strip(t).split(/\s+/).filter(Boolean).length, 0);

/** Słowa zakazane w treści (kryterium 2 karty): obietnice pozycji i wyniku, procenty, oferta miesięczna strony. */
const FORBIDDEN: { re: RegExp; why: string }[] = [
  { re: /gwarant/i, why: 'obietnica („gwarant…”)' },
  { re: /\btop\s*-?\s*\d/i, why: 'obietnica pozycji („TOP n”)' },
  { re: /wzro\w*\s+o\s+\d/i, why: 'obietnica wyniku („wzrost o n”)' },
  { re: /%|\bprocent/i, why: 'procent (liczba wyniku)' },
  { re: /\b(pierwsz\w+|1\.)\s+miejsc/i, why: 'obietnica miejsca' },
  { re: /abonam/i, why: 'oferta miesięczna strony WWW (MIX-1849)' },
];
const forbiddenHits = (texts: string[]) =>
  texts.flatMap((t) => FORBIDDEN.filter((f) => f.re.test(strip(t))).map((f) => f.why));

/** Kwoty w zł z tekstu („1 200 zł”, „2 500 zł”), z twardą spacją albo bez. */
const amountsIn = (texts: string[]) =>
  new Set(
    texts.flatMap((t) =>
      [...strip(t).matchAll(/(\d{1,3}(?:[ \u00a0]\d{3})*|\d+)\s*zł/g)].map((m) =>
        m[1].replace(/\u00a0/g, ' '),
      ),
    ),
  );

/** Dozwolone kwoty → plik, w którym kwota jest już opublikowana (ten sam zapis „od X zł”). */
const SOURCES: Record<string, string> = {
  '1 200': 'components/pages/SeoRzeszow.tsx',
  '2 500': 'components/pages/SeoRzeszow.tsx',
  '3 500': 'components/pages/SeoRzeszow.tsx',
  '1 900': 'components/pages/SeoRzeszow.tsx',
  '1 500': 'components/pages/GoogleAds.tsx',
};

const allTexts = (a: SalesArticleContent) => [
  ...salesArticleTexts(a),
  a.header.title,
  a.header.seoTitle,
  a.cta.title,
  a.cta.description,
  ...a.links.map((l) => l.label),
];

describe.each(SALES_ARTICLES.map((a) => [a.id, a] as const))('artykuł %s: treść', (_id, a) => {
  it('ma 1200–1800 słów', () => {
    const words = countWords(salesArticleTexts(a));
    expect(words).toBeGreaterThanOrEqual(1200);
    expect(words).toBeLessThanOrEqual(1800);
  });

  it('FAQ ma 4–6 pytań, każde ze znakiem zapytania i pełną odpowiedzią', () => {
    expect(a.faq.items.length).toBeGreaterThanOrEqual(4);
    expect(a.faq.items.length).toBeLessThanOrEqual(6);
    for (const f of a.faq.items) {
      expect(f.q.trim().endsWith('?')).toBe(true);
      expect(f.a.trim().length).toBeGreaterThan(60);
    }
  });

  it('bez obietnic pozycji i wyniku, bez procentów i oferty miesięcznej strony', () => {
    expect(forbiddenHits(allTexts(a))).toEqual([]);
  });

  it('kwoty tylko z listy opublikowanych; każda jest w pliku źródłowym i w tabeli źródeł', () => {
    const doc = read('docs/tresci/MIX-1856-zrodla.md');
    const amounts = amountsIn(allTexts(a));
    expect(amounts.size).toBeGreaterThan(0);
    for (const amt of amounts) {
      expect(Object.keys(SOURCES), `kwota spoza listy: ${amt} zł`).toContain(amt);
      expect(read(SOURCES[amt])).toContain(`od ${amt} zł`);
      expect(doc).toContain(`| od ${amt} zł`);
    }
  });

  it('<title> ≤ 60 znaków; sekcje mają unikalne kotwice', () => {
    expect(a.header.seoTitle.length).toBeLessThanOrEqual(TITLE_MAX);
    const ids = a.sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(ids).not.toContain('faq');
  });

  it('linkuje do /agencja-seo-rzeszow/ i artykułu o cenie strony (ze slashem)', () => {
    const hrefs = [
      ...a.links.map((l) => l.to),
      ...a.sections.flatMap((s) =>
        s.paragraphs.flatMap((p) => [...p.matchAll(/href="([^"]+)"/g)].map((m) => m[1])),
      ),
    ];
    expect(hrefs).toContain(SEO_SERVICE_PATH);
    expect(hrefs).toContain(SITE_PRICE_ARTICLE_PATH);
    for (const h of hrefs) expect(h).toMatch(/^\/.*\/$/);
  });

  it('ślad w docs/tresci/MIX-1856-zrodla.md: tytuł i adres', () => {
    const doc = read('docs/tresci/MIX-1856-zrodla.md');
    expect(doc).toContain(a.header.title);
    expect(doc).toContain(a.slug);
  });
});

describe('artykuły linkują się nawzajem', () => {
  it('koszt → SEO lokalne i SEO lokalne → koszt', () => {
    const [koszt, lokalne] = SALES_ARTICLES;
    expect(koszt.links.map((l) => l.to)).toContain(SEO_LOKALNE_SLUG);
    expect(lokalne.links.map((l) => l.to)).toContain(KOSZT_SEO_SLUG);
  });
});

describe('nogi ujemne strażników treści', () => {
  it.each([
    'Gwarantujemy wyniki',
    'Twoja strona w TOP 3',
    'top-10 w Google',
    'wzrost o 40 punktów',
    'ruch większy o 30%',
    'Zajmiesz pierwsze miejsce',
    'strona w abonamencie',
  ])('wykrywa: %s', (t) => {
    expect(forbiddenHits([t]).length).toBeGreaterThan(0);
  });

  it('nie zgłasza neutralnego tekstu', () => {
    expect(forbiddenHits(['Pierwsze miesiące to naprawy techniczne, top jakości.'])).toEqual([]);
  });

  it('czyta kwoty z twardą spacją i bez spacji; kwota spoza listy jest widoczna', () => {
    expect([...amountsIn(['od 1\u00a0200 zł i 999 zł oraz <b>12 000 zł</b>'])]).toEqual([
      '1 200',
      '999',
      '12 000',
    ]);
    expect(Object.keys(SOURCES)).not.toContain('12 000');
  });

  it('licznik słów nie liczy HTML ani pustych tekstów', () => {
    expect(countWords(['<a href="/x/">jeden dwa</a> trzy', '  '])).toBe(3);
  });
});
