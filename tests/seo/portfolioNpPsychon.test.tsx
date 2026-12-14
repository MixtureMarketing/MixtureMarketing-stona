// MIX-2787: karta Fundacji Niepodzielni (cały zakres) i realizacja PsychON za przełącznikiem
// VITE_MM_PORTFOLIO_NP_PSYCHON. Wyłączony = lista, strony realizacji i trasy jak z samego CMS.
// Włączony = PsychON z repo na liście i pod /portfolio/psychon/, Niepodzielni z nowym tytułem
// i opisem (reszta dokumentu z CMS); tekst zgodny z docs/tresci/MIX-2787.md, bez liczb.
// Testy odbioru (MIX-2886): K1 = przełącznik, trasy, caseStudyService, PortfolioGrid, sitemap;
// K3 = describe „treść (K3 …)”. K4 = pełna kontrola (ten plik w niej).
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { PortableTextBlock } from '@portabletext/types';

const fetchWithCache = vi.hoisted(() => vi.fn());
vi.mock('@/services/cms/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/cms/client')>()),
  fetchWithCache,
}));

import PortfolioGrid from '@/components/features/portfolio/PortfolioGrid';
import { isPortfolioNpPsychonEnabled } from '@/config/flags';
import { portfolioPsychonRoutes } from '../../routes.js';
import {
  caseStudyService,
  withRepoCaseStudies,
  withRepoOverride,
} from '@/services/cms/caseStudyService';
import {
  NIEPODZIELNI_KARTA,
  NIEPODZIELNI_SLUG,
  PSYCHON_CASE_STUDY,
  PSYCHON_IMAGE_SRC,
  PSYCHON_PATH,
  PSYCHON_SLUG,
} from '@/data/realizacje/psychon';
import { caseStudyTitle } from '@/utils/seo/title';
import type { SanityCaseStudy } from '@/types/sanity';

const FLAG = 'VITE_MM_PORTFOLIO_NP_PSYCHON';
const NP_CMS = {
  _id: 'np',
  title: 'Fundacja Niepodzielni — platforma rezerwacji wizyt',
  slug: NIEPODZIELNI_SLUG,
  client: 'Fundacja Niepodzielni',
  category: 'web',
  excerpt: 'Stary opis z CMS',
  date: '2025-07-01',
} as SanityCaseStudy;
const ALFA = { _id: 'a', title: 'Alfa', slug: 'alfa', category: 'marketing' } as SanityCaseStudy;
const CMS_ROWS = [ALFA, NP_CMS];

beforeEach(() => {
  fetchWithCache.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('isPortfolioNpPsychonEnabled (allowlista: tylko "1")', () => {
  it.each(['', '0', 'true', 'yes', ' 1', '1 '])('%j = wyłączony', (v) => {
    vi.stubEnv(FLAG, v);
    expect(isPortfolioNpPsychonEnabled()).toBe(false);
  });
  it('"1" = włączony', () => {
    vi.stubEnv(FLAG, '1');
    expect(isPortfolioNpPsychonEnabled()).toBe(true);
  });
});

describe('routes.js (prerender i sitemap.xml)', () => {
  it.each([undefined, '', '0', 'true'])('%j = brak trasy', (v) => {
    expect(portfolioPsychonRoutes(v)).toEqual([]);
  });
  it('"1" = dokładnie /portfolio/psychon/', () => {
    expect(portfolioPsychonRoutes('1')).toEqual([PSYCHON_PATH]);
  });
});

describe('caseStudyService: wyłączony przełącznik = jak z CMS', () => {
  it('lista: ta sama tablica i te same obiekty; strona psychon i niepodzielni idą do CMS', async () => {
    vi.stubEnv(FLAG, '');
    expect(withRepoCaseStudies(CMS_ROWS)).toBe(CMS_ROWS);
    fetchWithCache.mockResolvedValue(CMS_ROWS);
    expect(await caseStudyService.getCaseStudyList()).toBe(CMS_ROWS);
    fetchWithCache.mockResolvedValue(null);
    expect(await caseStudyService.getCaseStudyBySlug(PSYCHON_SLUG)).toBeNull();
    fetchWithCache.mockResolvedValue(NP_CMS);
    expect(await caseStudyService.getCaseStudyBySlug(NIEPODZIELNI_SLUG)).toBe(NP_CMS);
    expect(withRepoOverride(NP_CMS)).toBe(NP_CMS);
  });
});

describe('caseStudyService: włączony przełącznik', () => {
  beforeEach(() => vi.stubEnv(FLAG, '1'));

  it('lista: PsychON z repo na początku, raz; Niepodzielni z nowym tytułem i opisem, reszta z CMS', () => {
    const list = withRepoCaseStudies(CMS_ROWS);
    expect(list.map((p) => p.slug)).toEqual([PSYCHON_SLUG, 'alfa', NIEPODZIELNI_SLUG]);
    expect(list[0]).toBe(PSYCHON_CASE_STUDY);
    expect(list[1]).toBe(ALFA);
    expect(list[2]).toEqual({ ...NP_CMS, ...NIEPODZIELNI_KARTA });
    expect(list[2].title).toBe(NIEPODZIELNI_KARTA.title);
    expect(list[2].excerpt).toBe(NIEPODZIELNI_KARTA.excerpt);
    expect(list[2].date).toBe(NP_CMS.date);
    expect(NP_CMS.title).toBe('Fundacja Niepodzielni — platforma rezerwacji wizyt');
  });

  it('wpis CMS o slugu psychon wypada (bez dubla); filtr kategorii działa', () => {
    const cmsPsychon = { _id: 'cms-p', title: 'X', slug: PSYCHON_SLUG, category: 'web' };
    const list = withRepoCaseStudies([...CMS_ROWS, cmsPsychon as SanityCaseStudy]);
    expect(list.filter((p) => p.slug === PSYCHON_SLUG)).toEqual([PSYCHON_CASE_STUDY]);
    expect(withRepoCaseStudies([ALFA], 'marketing')).toEqual([ALFA]);
  });

  it('filtr kategorii bez PsychON: Niepodzielni z CMS i tak z poprawką', () => {
    const out = withRepoCaseStudies([NP_CMS], 'design');
    expect(out).toEqual([{ ...NP_CMS, ...NIEPODZIELNI_KARTA }]);
  });

  it('pusta lista z CMS (kategoria web): sam PsychON z repo', () => {
    expect(withRepoCaseStudies([], 'web').map((p) => p.slug)).toEqual([PSYCHON_SLUG]);
  });

  it('zgoda z CMS zostaje: client null z projekcji GROQ nie wraca po poprawce', () => {
    const bezZgody = { ...NP_CMS, client: null, clientLogo: null };
    const out = withRepoOverride(bezZgody);
    expect(out.client).toBeNull();
    expect(out.clientLogo).toBeNull();
    expect(out.title).toBe(NIEPODZIELNI_KARTA.title);
  });

  it('wiersze null i inne slugi bez zmian (ten sam obiekt)', () => {
    expect(withRepoOverride(null)).toBeNull();
    expect(withRepoOverride(undefined)).toBeUndefined();
    expect(withRepoOverride(ALFA)).toBe(ALFA);
    const podobny = { ...NP_CMS, slug: `${NIEPODZIELNI_SLUG}-2` };
    expect(withRepoOverride(podobny)).toBe(podobny);
  });

  it('strona: PsychON z repo bez zapytania do CMS; Niepodzielni z CMS z poprawką', async () => {
    expect(await caseStudyService.getCaseStudyBySlug(PSYCHON_SLUG)).toBe(PSYCHON_CASE_STUDY);
    expect(fetchWithCache).not.toHaveBeenCalled();
    fetchWithCache.mockResolvedValue(NP_CMS);
    const np = await caseStudyService.getCaseStudyBySlug(NIEPODZIELNI_SLUG);
    expect(np).toEqual({ ...NP_CMS, ...NIEPODZIELNI_KARTA });
    fetchWithCache.mockResolvedValue(null);
    expect(await caseStudyService.getCaseStudyBySlug(NIEPODZIELNI_SLUG)).toBeNull();
  });

  it('getCaseStudyList: PsychON i poprawiona Niepodzielni; błąd CMS dalej rzuca', async () => {
    fetchWithCache.mockResolvedValue(CMS_ROWS);
    const list = await caseStudyService.getCaseStudyList();
    expect(list[0]).toBe(PSYCHON_CASE_STUDY);
    expect(list.find((p) => p.slug === NIEPODZIELNI_SLUG)?.title).toBe(NIEPODZIELNI_KARTA.title);
    fetchWithCache.mockRejectedValue(new Error('offline'));
    await expect(caseStudyService.getCaseStudyList()).rejects.toThrow();
  });
});

// --- treść ---
const spansText = (b: PortableTextBlock): string =>
  ((b.children ?? []) as { text?: string }[]).map((c) => c.text ?? '').join('');
const blocks = [
  ...(PSYCHON_CASE_STUDY.challenge ?? []),
  ...(PSYCHON_CASE_STUDY.solution ?? []),
  ...(PSYCHON_CASE_STUDY.result ?? []),
];
const draft = readFileSync(resolve(__dirname, '../../docs/tresci/MIX-2787.md'), 'utf8');
const norm = (s: string) =>
  s
    .replace(/\*\*/g, '')
    .replace(/^\s*(?:#+|-)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
const wszystkieTeksty = [
  PSYCHON_CASE_STUDY.title,
  PSYCHON_CASE_STUDY.excerpt ?? '',
  ...(PSYCHON_CASE_STUDY.subcategory ?? []),
  ...(PSYCHON_CASE_STUDY.techStack ?? []),
  ...blocks.map(spansText),
  NIEPODZIELNI_KARTA.title,
  NIEPODZIELNI_KARTA.excerpt ?? '',
];

describe('treść (K3: bez liczb z danych klienta, zgodna ze szkicem)', () => {
  it('zero cyfr w tytułach, opisach, specyfikacji i treści PsychON', () => {
    for (const t of wszystkieTeksty) expect(t).not.toMatch(/\d/);
  });
  it('bez danych osobowych (e-mail, telefon, PESEL, NIP, KRS)', () => {
    expect(wszystkieTeksty.join('\n')).not.toMatch(/@|\+48|PESEL|NIP|KRS/);
  });
  it('Niepodzielni: nie „platforma rezerwacji wizyt”; zakres: serwis i PsychON', () => {
    const t = `${NIEPODZIELNI_KARTA.title} ${NIEPODZIELNI_KARTA.excerpt}`;
    expect(t).not.toMatch(/rezerwac|wizyt/i);
    expect(NIEPODZIELNI_KARTA.excerpt).toMatch(/serwis/);
    expect(NIEPODZIELNI_KARTA.excerpt).toMatch(/PsychON/);
  });
  it('title ≤ 60 znaków bez ucinania tytułu, opisy 50–155 znaków (meta description)', () => {
    for (const title of [PSYCHON_CASE_STUDY.title, NIEPODZIELNI_KARTA.title]) {
      const t = caseStudyTitle(title, 'Mixture Marketing');
      expect(t.length).toBeLessThanOrEqual(60);
      expect(t.startsWith(title)).toBe(true);
    }
    for (const e of [PSYCHON_CASE_STUDY.excerpt ?? '', NIEPODZIELNI_KARTA.excerpt ?? '']) {
      expect(e.length).toBeGreaterThan(50);
      expect(e.length).toBeLessThanOrEqual(155);
    }
  });
  it('każdy akapit i pole jest w docs/tresci/MIX-2787.md (nic spoza szkicu)', () => {
    const d = norm(draft);
    for (const b of blocks) expect(d).toContain(norm(spansText(b)));
    expect(draft).toContain(`Tytuł (Niepodzielni): ${NIEPODZIELNI_KARTA.title}\n`);
    expect(draft).toContain(`Opis karty (Niepodzielni): ${NIEPODZIELNI_KARTA.excerpt}\n`);
    expect(draft).toContain(`Tytuł: ${PSYCHON_CASE_STUDY.title}`);
    expect(draft).toContain(`Opis karty: ${PSYCHON_CASE_STUDY.excerpt}`);
  });
  it('zgoda zapisana w danych (bramka zgody zostawia nazwę klienta)', () => {
    expect(PSYCHON_CASE_STUDY.clientConsent).toBe(true);
  });
});

describe('lista portfolio (PortfolioGrid)', () => {
  it('karta PsychON prowadzi na /portfolio/psychon/ i ma zrzut z danych testowych', () => {
    const { container } = render(
      <MemoryRouter>
        <PortfolioGrid projects={[PSYCHON_CASE_STUDY]} loading={false} />
      </MemoryRouter>,
    );
    const a = container.querySelector(
      `a[href="${PSYCHON_PATH}"], a[href="/portfolio/${PSYCHON_SLUG}"]`,
    );
    expect(a).not.toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')?.split('?')[0]).toBe(
      PSYCHON_IMAGE_SRC,
    );
  });
});

describe('sitemap.xml i zrzut CMS', () => {
  it('trasa PsychON ma plik treści w EXTRA_ROUTE_SOURCES', async () => {
    const { EXTRA_ROUTE_SOURCES } = await import('../../scripts/lib/lastmod.js');
    expect(EXTRA_ROUTE_SOURCES[PSYCHON_PATH]).toBe('data/realizacje/psychon.ts');
  });
  it('trasa PsychON ma datę z historii pliku treści', async () => {
    const { computeLastmods } = await import('../../scripts/lib/lastmod.js');
    const root = resolve(__dirname, '../..');
    expect(computeLastmods(root, [PSYCHON_PATH])[PSYCHON_PATH]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('dokument i lista z PsychON przechodzą walidację zrzutu (MIX-1620)', async () => {
    const { isValidSnapshotEntry } = await import('@/hooks/cmsSnapshotSchema');
    expect(
      isValidSnapshotEntry('caseStudy', { project: PSYCHON_CASE_STUDY, nextProject: null }),
    ).toBe(true);
    expect(isValidSnapshotEntry('caseStudyList', [PSYCHON_CASE_STUDY])).toBe(true);
  });
});
