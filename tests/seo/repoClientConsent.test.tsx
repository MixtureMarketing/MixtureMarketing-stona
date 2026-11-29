// MIX-2398 (uwagi U1, U2 z MIX-1322): jedna bramka zgody dla realizacji z repo i z Sanity.
// Realizacja z repo (data/realizacje/*.ts) bez `clientConsent === true` nie pokazuje nazwy ani logo
// klienta: ani na liście, ani na stronie, ani w tytule / opisie SEO / JSON-LD.
// Wpis z repo jest tu podmieniony na fikcyjny (nazwa „Firma Sekretna”), więc test nie zależy od treści
// prawdziwej realizacji.
import React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { SanityCaseStudy } from '@/types/sanity';

const SECRET = 'Firma Sekretna Sp. z o.o.';
const SLUG = 'projekt-testowy';
const LOGO = {
  _type: 'image',
  asset: { _ref: 'local:/portfolio/test/logo.webp', _type: 'reference' },
};

const fetchWithCache = vi.hoisted(() => vi.fn());
vi.mock('@/services/cms/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/cms/client')>()),
  fetchWithCache,
}));
// Jeden wspólny obiekt: test zmienia jego `clientConsent`, serwis czyta go przy każdym wywołaniu.
const repoEntry = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('@/data/realizacje/aiQPlast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/realizacje/aiQPlast')>()),
  AIQP_CASE_STUDY: repoEntry,
}));
const getCaseStudyPage = vi.hoisted(() => vi.fn());
vi.mock('@/services/cmsService', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/services/cmsService')>();
  return { ...orig, cmsService: { ...orig.cmsService, getCaseStudyPage } };
});
vi.mock('@/components/articles/RelatedArticles', () => ({ default: () => null }));
vi.mock('@/components/common/Powiazane', () => ({ default: () => null }));
vi.mock('@/components/templates/case-study/CaseStudyNavigation', () => ({ default: () => null }));

import CaseStudyTemplate from '@/components/templates/CaseStudyTemplate';
import {
  caseStudyService,
  gateClientConsent,
  withRepoCaseStudies,
} from '@/services/cms/caseStudyService';

const FLAG = 'VITE_MM_REALIZACJA_AIQP';

const setRepoEntry = (consent: unknown, hasField = true) => {
  for (const k of Object.keys(repoEntry)) delete repoEntry[k];
  Object.assign(repoEntry, {
    _id: 'repo-test',
    title: 'Projekt testowy: system dla zakładu',
    slug: SLUG,
    client: SECRET,
    clientLogo: LOGO,
    category: 'web',
  });
  if (hasField) repoEntry.clientConsent = consent;
};

beforeEach(() => {
  fetchWithCache.mockReset();
  fetchWithCache.mockResolvedValue([]);
  getCaseStudyPage.mockReset();
  document.head.innerHTML = '';
  vi.stubEnv(FLAG, '1');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const NO_CONSENT: Array<[string, unknown, boolean]> = [
  ['brak pola clientConsent', undefined, false],
  ['clientConsent: false', false, true],
  ['clientConsent: null', null, true],
  ['clientConsent: "true" (tekst, nie boolean)', 'true', true],
  ['clientConsent: 1', 1, true],
];

describe('gateClientConsent (ta sama reguła co GROQ select(clientConsent == true => ...))', () => {
  it.each(NO_CONSENT)('%s → client i clientLogo null, reszta bez zmian', (_n, consent, has) => {
    setRepoEntry(consent, has);
    const out = gateClientConsent(repoEntry as unknown as SanityCaseStudy);
    expect(out.client).toBeNull();
    expect(out.clientLogo).toBeNull();
    expect(out.title).toBe(repoEntry.title);
    expect(out.slug).toBe(SLUG);
    // oryginał w repo nietknięty
    expect(repoEntry.client).toBe(SECRET);
  });

  it('clientConsent: true → ten sam obiekt z nazwą i logo', () => {
    setRepoEntry(true);
    const p = repoEntry as unknown as SanityCaseStudy;
    expect(gateClientConsent(p)).toBe(p);
  });
});

describe('ścieżka repo (withRepoCaseStudies, getCaseStudies, getCaseStudyBySlug)', () => {
  it.each(NO_CONSENT)('%s → lista i strona bez nazwy i logo', async (_n, consent, has) => {
    setRepoEntry(consent, has);
    const merged = withRepoCaseStudies([]);
    expect(merged).toHaveLength(1);
    expect(merged[0].client).toBeNull();
    expect(merged[0].clientLogo).toBeNull();

    const list = await caseStudyService.getCaseStudies();
    expect(list[0].slug).toBe(SLUG);
    expect(list[0].client).toBeNull();
    expect(list[0].clientLogo).toBeNull();

    const page = await caseStudyService.getCaseStudyBySlug(SLUG);
    expect(page?.client).toBeNull();
    expect(page?.clientLogo).toBeNull();
    expect(JSON.stringify(page)).not.toContain(SECRET);
  });

  it('clientConsent: true → nazwa i logo na liście i na stronie', async () => {
    setRepoEntry(true);
    expect(withRepoCaseStudies([])[0].client).toBe(SECRET);
    const list = await caseStudyService.getCaseStudies();
    expect(list[0].client).toBe(SECRET);
    expect(list[0].clientLogo).toEqual(LOGO);
    const page = await caseStudyService.getCaseStudyBySlug(SLUG);
    expect(page?.client).toBe(SECRET);
    expect(page?.clientLogo).toEqual(LOGO);
  });
});

// --- SEO: tytuł, opis, JSON-LD i treść strony ---
const renderPage = () =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[`/portfolio/${SLUG}/`]}>
        <Routes>
          <Route path="/portfolio/:slug" element={<CaseStudyTemplate />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

const metaDescription = () =>
  document.head.querySelector('meta[name="description"]')?.getAttribute('content') ?? null;

describe('opis i tytuł SEO bez zgody nie mają nazwy klienta (mutant W2 z MIX-1322)', () => {
  it.each(NO_CONSENT)('repo, %s, bez excerpt → opis ogólny', async (_n, consent, has) => {
    setRepoEntry(consent, has);
    const project = await caseStudyService.getCaseStudyBySlug(SLUG);
    getCaseStudyPage.mockResolvedValue({ project, nextProject: null });
    renderPage();
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(metaDescription()).toBe('Zobacz realizację Mixture Marketing'));
    expect(document.title).not.toContain(SECRET);
    expect(document.head.innerHTML).not.toContain(SECRET);
    expect(document.body.textContent).not.toContain(SECRET);
    expect(metaDescription()).not.toMatch(/null|undefined|klienta/);
  });

  it('Sanity: client null z projekcji GROQ, bez excerpt → opis ogólny, bez „null”', async () => {
    const project = {
      _id: 's1',
      title: 'Realizacja z CMS',
      slug: SLUG,
      client: null,
      clientLogo: null,
      category: 'marketing',
    } as SanityCaseStudy;
    getCaseStudyPage.mockResolvedValue({ project, nextProject: null });
    renderPage();
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(metaDescription()).toBe('Zobacz realizację Mixture Marketing'));
    expect(document.title).toContain('Realizacja z CMS');
    expect(document.title).not.toMatch(/null|undefined/);
  });

  it('repo, clientConsent: true, bez excerpt → opis z nazwą klienta (noga dodatnia)', async () => {
    setRepoEntry(true);
    const project = await caseStudyService.getCaseStudyBySlug(SLUG);
    getCaseStudyPage.mockResolvedValue({ project, nextProject: null });
    renderPage();
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(metaDescription()).toBe(`Zobacz realizację dla klienta ${SECRET}`));
  });
});
