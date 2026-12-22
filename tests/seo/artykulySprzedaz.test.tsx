// MIX-1856: dwa artykuły o SEO za przełącznikiem VITE_MM_ARTYKULY_SPRZEDAZ. Wyłączony (produkcja) = brak
// tras, wpisów rejestru Bazy wiedzy, sitemapy i llms.txt; włączony (Preview) = wszystkie. Układ jak
// IleKosztujeStronaRzeszowArticle (ArticleShell): autor, daty, spis treści, FAQ z Article + FAQPage JSON-LD.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ModalProvider } from '../../context/ModalContext';
import { NotificationProvider } from '../../context/NotificationContext';
import KosztPozycjonowaniaArticle from '../../components/articles/KosztPozycjonowaniaArticle';
import SeoLokalneArticle from '../../components/articles/SeoLokalneArticle';
import { FAQ_ANCHOR } from '../../components/articles/SalesSeoArticle';
import { appRoutes, artykulySprzedazRoutes } from '../../config/routes';
import { isArtykulySprzedazEnabled } from '../../config/flags';
import { routes, prerenderOnlyRoutes, artykulySprzedazRoutes as jsRoutes } from '../../routes.js';
import { LEGACY_ARTICLES, salesArticlesRegistry } from '../../services/cms/legacyArticles';
import {
  KOSZT_SEO_ARTICLE,
  SALES_ARTICLES,
  SEO_LOKALNE_ARTICLE,
} from '../../data/content/articles/sales-seo';
import {
  ARTYKULY_LLMS_ANCHOR,
  ARTYKULY_LLMS_LINES,
  addArtykulyToLlms,
} from '../../scripts/lib/artykulySprzedazBuild.js';
import { llmsReport } from '../../scripts/lib/llms.js';

vi.mock('../../utils/analytics', () => ({ trackEvent: vi.fn() }));

const root = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const SLUGS = SALES_ARTICLES.map((a) => a.slug);
const bare = (s: string) => s.replace(/\/$/, '');
const FLAG = 'VITE_MM_ARTYKULY_SPRZEDAZ';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('przełącznik VITE_MM_ARTYKULY_SPRZEDAZ', () => {
  it('włącza go wyłącznie wartość "1"', () => {
    for (const [v, want] of [
      ['1', true],
      ['', false],
      ['0', false],
      ['true', false],
      [' 1', false],
    ] as const) {
      vi.stubEnv(FLAG, v);
      expect(isArtykulySprzedazEnabled(), JSON.stringify(v)).toBe(want);
    }
    vi.stubEnv(FLAG, undefined as unknown as string);
    expect(isArtykulySprzedazEnabled()).toBe(false);
  });

  it('trasy SPA: włączony = obie ścieżki, wyłączony = nic', () => {
    expect(artykulySprzedazRoutes(false)).toEqual([]);
    expect(artykulySprzedazRoutes(true).map((r) => r.path)).toEqual(SLUGS.map(bare));
  });

  it('routes.js (sitemap, prerender): tylko "1" dodaje adresy ze slashem', () => {
    expect(jsRoutes('1')).toEqual(SLUGS);
    for (const v of [undefined, '', '0', 1, 'true']) expect(jsRoutes(v)).toEqual([]);
  });

  it('rejestr Bazy wiedzy: włączony = dwa wpisy z datą i slugiem trasy, wyłączony = nic', () => {
    expect(salesArticlesRegistry(false)).toEqual([]);
    const on = salesArticlesRegistry(true);
    expect(on.map((a) => a.slug)).toEqual(SLUGS.map(bare));
    expect(on.map((a) => a.title)).toEqual(SALES_ARTICLES.map((a) => a.header.title));
    for (const e of on) {
      expect(e.date).toBe('2026-11-16');
      expect(e.updatedDate).toBeUndefined();
      expect(e.isFeatured).toBeUndefined();
    }
  });

  it('build domyślny (produkcja): brak tras, wpisów rejestru, adresów w routes i nic w prerenderOnlyRoutes', () => {
    const paths = appRoutes.map((r) => r.path);
    for (const s of SLUGS) {
      expect(paths).not.toContain(bare(s));
      expect(routes).not.toContain(s);
      expect(prerenderOnlyRoutes).not.toContain(s);
      expect(LEGACY_ARTICLES.map((a) => a.slug)).not.toContain(bare(s));
    }
  });

  it('build z przełącznikiem: moduły tras i rejestru mają oba artykuły (świeży import)', async () => {
    vi.stubEnv(FLAG, '1');
    vi.resetModules();
    const r = await import('../../config/routes');
    const l = await import('../../services/cms/legacyArticles');
    const paths = r.appRoutes.map((x) => x.path);
    for (const s of SLUGS) {
      expect(paths.filter((p) => p === bare(s))).toHaveLength(1);
      expect(l.LEGACY_ARTICLES.filter((a) => a.slug === bare(s))).toHaveLength(1);
    }
    vi.resetModules();
  });

  it('repo (produkcja): public/sitemap.xml, public/llms.txt i lastmod.json bez adresów artykułów', () => {
    const lastmod = JSON.parse(read('data/seo/lastmod.json'));
    for (const s of SLUGS) {
      expect(read('public/sitemap.xml')).not.toContain(s);
      expect(read('public/llms.txt')).not.toContain(s);
      expect(lastmod[s]).toBeUndefined();
    }
  });

  it('ci.yml: Preview i produkcja budują z przełącznikiem 1, PR pusty', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain(
      `${FLAG}: \${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod') && '1' || '' }}`,
    );
    expect(ci.split(`${FLAG}:`)).toHaveLength(2);
  });

  it('package.json: krok llms.txt w buildzie po vite build, przed sitemapą', () => {
    const build = JSON.parse(read('package.json')).scripts.build as string;
    const i = build.indexOf('node scripts/apply-artykuly-sprzedaz-build.mjs');
    expect(i).toBeGreaterThan(build.indexOf('vite build'));
    expect(i).toBeLessThan(build.indexOf('npm run sitemap'));
  });
});

describe('llms.txt przy włączonym przełączniku (scripts/lib/artykulySprzedazBuild.js)', () => {
  const llms = read('public/llms.txt');

  it('kotwica istnieje w public/llms.txt dokładnie raz', () => {
    expect(llms.split('\n').filter((l) => l === ARTYKULY_LLMS_ANCHOR)).toHaveLength(1);
  });

  it('dopisuje obie linie tuż po kotwicy; drugi bieg nic nie zmienia', () => {
    const out = addArtykulyToLlms(llms);
    const lines = out.split('\n');
    const i = lines.indexOf(ARTYKULY_LLMS_ANCHOR);
    expect(lines.slice(i + 1, i + 3)).toEqual(ARTYKULY_LLMS_LINES);
    expect(lines.length).toBe(llms.split('\n').length + 2);
    expect(addArtykulyToLlms(out)).toBe(out);
  });

  it('wynik przechodzi strażnika llms.txt z sitemapą zawierającą oba adresy', () => {
    const sitemap = read('public/sitemap.xml').replace(
      '</urlset>',
      `${SLUGS.map((s) => `<url><loc>https://mixturemarketing.pl${s}</loc><lastmod>2026-11-16</lastmod></url>`).join('')}</urlset>`,
    );
    const rep = llmsReport(addArtykulyToLlms(llms), sitemap, { hiddenPaths: prerenderOnlyRoutes });
    expect(rep.problems).toEqual([]);
    // Noga ujemna: bez adresów w sitemapie strażnik zgłasza oba.
    const bad = llmsReport(addArtykulyToLlms(llms), read('public/sitemap.xml'), {
      hiddenPaths: prerenderOnlyRoutes,
    });
    expect(bad.notInSitemap.length).toBe(2);
  });

  it('fail-closed: brak kotwicy albo tylko jedna linia = błąd', () => {
    expect(() => addArtykulyToLlms(llms.replace(ARTYKULY_LLMS_ANCHOR, '  - x'))).toThrow(/kotwica/);
    expect(() => addArtykulyToLlms(`${llms}\n${ARTYKULY_LLMS_LINES[0]}`)).toThrow(/część linii/);
  });

  // MIX-2788: dwa uruchomienia skryptu w osobnym procesie node; pod obciążeniem pełnej kontroli zmierzone
  // 13,4 s (bieg-id 261204092711-mixt-17dc39) > domyślne 5 s vitest. Limit jawny ≥ 4 × pomiar.
  const SKRYPT_BUDOWY_LIMIT_MS = 60_000;

  it(
    'skrypt budowy: wyłączony nie rusza dist, włączony dopisuje linie',
    () => {
      const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'mix1856-'));
      const file = path.join(dist, 'llms.txt');
      fs.writeFileSync(file, llms);
      const run = (flag: string) =>
        execFileSync(
          process.execPath,
          [path.join(root, 'scripts/apply-artykuly-sprzedaz-build.mjs'), `--dist=${dist}`],
          { env: { ...process.env, [FLAG]: flag }, encoding: 'utf8' },
        );
      run('');
      expect(fs.readFileSync(file, 'utf8')).toBe(llms);
      run('1');
      expect(fs.readFileSync(file, 'utf8')).toBe(addArtykulyToLlms(llms));
      fs.rmSync(dist, { recursive: true, force: true });
    },
    SKRYPT_BUDOWY_LIMIT_MS,
  );

  // Werdykt r1 (mutant v5): błąd kroku musi zatrzymać build (rc ≠ 0), a nie tylko wypisać komunikat.
  it.each([
    ['brak pliku llms.txt', null],
    ['brak kotwicy', 'llms bez kotwicy\n'],
  ])('skrypt budowy: %s przy włączonym = rc 1 i BLAD, plik bez zmian', (_n, content) => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'mix1856-'));
    const file = path.join(dist, 'llms.txt');
    if (content !== null) fs.writeFileSync(file, content);
    const r = spawnSync(
      process.execPath,
      [path.join(root, 'scripts/apply-artykuly-sprzedaz-build.mjs'), `--dist=${dist}`],
      { env: { ...process.env, [FLAG]: '1' }, encoding: 'utf8' },
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('BLAD');
    if (content === null) expect(fs.existsSync(file)).toBe(false);
    else expect(fs.readFileSync(file, 'utf8')).toBe(content);
    fs.rmSync(dist, { recursive: true, force: true });
  });
});

// Werdykt r1: przy wyłączonym przełączniku pełna treść artykułów wchodziła do głównego pakietu JS
// (statyczny import w rejestrze). Rejestr i trasy mogą sięgać tylko po metadane albo leniwy import().
describe('pełna treść artykułów poza głównym pakietem', () => {
  const imports = (rel: string) =>
    [...read(rel).matchAll(/^import\s(?:[^;]*?from\s+)?'([^']+)'/gms)].map((m) => m[1]);

  it('rejestr Bazy wiedzy importuje tylko metadane, nie treść', () => {
    const imp = imports('services/cms/legacyArticles.ts');
    expect(imp).toContain('../../data/content/articles/sales-seo-meta');
    expect(
      imp.filter((s) => /sales-seo$|SalesSeoArticle|Pozycjonowania|SeoLokalne/.test(s)),
    ).toEqual([]);
  });

  it('plik metadanych nie importuje treści i jest mały', () => {
    const src = read('data/content/articles/sales-seo-meta.ts');
    expect(imports('data/content/articles/sales-seo-meta.ts')).toEqual([]);
    expect(src.length).toBeLessThan(4000);
  });

  it('trasy ładują artykuły tylko przez lazy import()', () => {
    const imp = imports('config/routes.tsx');
    expect(
      imp.filter((s) => /sales-seo|SalesSeoArticle|Pozycjonowania|SeoLokalne/.test(s)),
    ).toEqual([]);
  });
});

const renderAt = (page: React.ReactElement, route: string) =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[route]}>
        <NotificationProvider>
          <ModalProvider>{page}</ModalProvider>
        </NotificationProvider>
      </MemoryRouter>
    </HelmetProvider>,
  );

type Ld = { '@type'?: string; [k: string]: unknown };
const headLd = (): Ld[] =>
  Array.from(document.head.querySelectorAll('script[type="application/ld+json"]')).flatMap((s) => {
    const d = JSON.parse(s.textContent || 'null') as Ld | Ld[];
    return Array.isArray(d) ? d : [d];
  });

describe.each([
  ['koszt pozycjonowania', KosztPozycjonowaniaArticle, KOSZT_SEO_ARTICLE],
  ['SEO lokalne', SeoLokalneArticle, SEO_LOKALNE_ARTICLE],
] as const)('artykuł „%s”: układ i JSON-LD', (_n, Page, content) => {
  beforeEach(() => {
    document.head.innerHTML = '';
  });

  it('Article JSON-LD z autorem, datami i adresem; FAQPage z wszystkimi pytaniami', async () => {
    renderAt(<Page />, content.slug);
    await waitFor(() => expect(headLd().some((d) => d['@type'] === 'FAQPage')).toBe(true));
    const ld = headLd();
    const art = ld.filter((d) => d['@type'] === 'Article');
    expect(art).toHaveLength(1);
    expect(art[0].headline).toBe(content.header.title);
    expect((art[0].author as { name?: string }).name).toBeTruthy();
    expect(String(art[0].datePublished)).toMatch(/^2026-11-16/);
    expect(String(art[0].dateModified)).toMatch(/^2026-11-16/);
    expect((art[0].mainEntityOfPage as { '@id': string })['@id']).toBe(
      `https://mixturemarketing.pl${content.slug}`,
    );
    const faq = ld.filter((d) => d['@type'] === 'FAQPage');
    expect(faq).toHaveLength(1);
    const qs = (faq[0].mainEntity as { name: string }[]).map((q) => q.name);
    expect(qs).toEqual(content.faq.items.map((f) => f.q));
  });

  it('byline: autor z linkiem rel=author i data publikacji w <time>', () => {
    const { container } = renderAt(<Page />, content.slug);
    expect(container.querySelector('a[rel="author"]')?.textContent).toBeTruthy();
    expect(container.querySelector('header time')?.getAttribute('dateTime')).toMatch(/^2026-11-16/);
  });

  it('spis treści: odnośnik do każdej sekcji i FAQ, każda kotwica istnieje w DOM', () => {
    const { container } = renderAt(<Page />, content.slug);
    const toc = container.querySelector('nav[aria-label="Spis treści"]');
    expect(toc).not.toBeNull();
    const hrefs = Array.from(toc!.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([...content.sections.map((s) => `#${s.id}`), `#${FAQ_ANCHOR}`]);
    for (const h of hrefs) expect(container.querySelector(h!)).not.toBeNull();
    const h1 = container.querySelectorAll('h1');
    expect(h1).toHaveLength(1);
  });

  it('jeden H1, nagłówki sekcji jako H2; odnośniki do /agencja-seo-rzeszow/ i ceny strony', () => {
    const { container } = renderAt(<Page />, content.slug);
    const h2 = Array.from(container.querySelectorAll('h2')).map((h) => h.textContent);
    for (const s of content.sections) expect(h2).toContain(s.title);
    const links = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toContain('/agencja-seo-rzeszow/');
    expect(links).toContain('/baza-wiedzy/ile-kosztuje-strona-internetowa-rzeszow-2026/');
  });
});
