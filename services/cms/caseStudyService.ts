import { SanityTeamMember, SanityCaseStudy } from '@/types';
import { SanityImage } from '@/types/sanity';
import { fetchWithCache, CmsUnavailableError } from './client';
import { isPortfolioNpPsychonEnabled, isRealizacjaAiqpEnabled } from '@/config/flags';
import { AIQP_CASE_STUDY } from '@/data/realizacje/aiQPlast';
import {
  NIEPODZIELNI_KARTA,
  NIEPODZIELNI_SLUG,
  PSYCHON_CASE_STUDY,
} from '@/data/realizacje/psychon';
import {
  caseStudyListQuery,
  gateClientConsent,
  mergeCaseStudies,
  overrideCaseStudy,
} from '@/utils/contentRules';

export { gateClientConsent };

/**
 * Realizacje z repo (nie z Sanity): AI Q-PLAST za VITE_MM_REALIZACJA_AIQP (MIX-1275) i PsychON
 * za VITE_MM_PORTFOLIO_NP_PSYCHON (MIX-2787). Wyłączone przełączniki = pusta lista, więc listy
 * i strony realizacji są takie jak z CMS.
 */
export const repoCaseStudies = (): SanityCaseStudy[] =>
  [
    ...(isRealizacjaAiqpEnabled() ? [AIQP_CASE_STUDY] : []),
    ...(isPortfolioNpPsychonEnabled() ? [PSYCHON_CASE_STUDY] : []),
  ].map(gateClientConsent);

/**
 * MIX-2787: poprawka z repo dla dokumentu z CMS: karta Fundacji Niepodzielni dostaje tytuł i opis
 * obejmujące cały zakres prac (NIEPODZIELNI_KARTA). Reszta dokumentu (treść, zdjęcia, nazwa
 * klienta po bramce zgody) zostaje z CMS.
 */
export const withRepoOverride = <T extends SanityCaseStudy | null | undefined>(p: T): T =>
  isPortfolioNpPsychonEnabled() ? overrideCaseStudy(p, NIEPODZIELNI_SLUG, NIEPODZIELNI_KARTA) : p;

/** Lista z CMS plus realizacje z repo (reguła wspólna z czatem: utils/contentRules.ts). */
export const withRepoCaseStudies = (
  rows: SanityCaseStudy[],
  category?: string,
): SanityCaseStudy[] =>
  mergeCaseStudies(
    isPortfolioNpPsychonEnabled() ? rows.map(withRepoOverride) : rows,
    repoCaseStudies(),
    category,
  );

/** Limit oczekiwania na listę realizacji; po nim traktujemy pobranie jak błąd. */
export const CASE_STUDY_LIST_TIMEOUT_MS = 10_000;

export const caseStudyService = {
  async getCaseStudies(category?: string): Promise<SanityCaseStudy[]> {
    try {
      return withRepoCaseStudies(await fetchWithCache(caseStudyListQuery(category)), category);
    } catch (error) {
      console.warn('Sanity fetch error (getCaseStudies):', error);
      return withRepoCaseStudies([], category);
    }
  },

  /**
   * Lista realizacji dla /portfolio/ (MIX-1467): w odróżnieniu od `getCaseStudies` błąd
   * pobrania (sieć, 403, timeout, niepoprawny JSON) NIE jest pustą listą, tylko
   * `CmsUnavailableError`. Pusta tablica oznacza wyłącznie udaną odpowiedź bez pozycji.
   */
  async getCaseStudyList(): Promise<SanityCaseStudy[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const rows = await Promise.race([
        fetchWithCache<SanityCaseStudy[]>(caseStudyListQuery()),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`timeout ${CASE_STUDY_LIST_TIMEOUT_MS} ms`)),
            CASE_STUDY_LIST_TIMEOUT_MS,
          );
        }),
      ]);
      if (!Array.isArray(rows)) throw new Error('odpowiedź nie jest listą');
      return withRepoCaseStudies(rows);
    } catch (error) {
      console.warn('Sanity fetch error (getCaseStudyList):', error);
      throw new CmsUnavailableError('getCaseStudyList', error);
    } finally {
      if (timer) clearTimeout(timer);
    }
  },

  async getCaseStudyBySlug(slug: string): Promise<SanityCaseStudy | null> {
    const fromRepo = repoCaseStudies().find((p) => p.slug === slug);
    if (fromRepo) return fromRepo;
    try {
      const query = `*[_type == "caseStudy" && slug.current == $slug][0] {
        ...,
        "slug": slug.current,
        "client": select(clientConsent == true => client, null),
        "clientLogo": select(clientConsent == true => clientLogo, null),
        downloads[] {
          description,
          "asset": asset->{
            url
          }
        },
        credits[]->{
          _id,
          name,
          role,
          image,
          linkedin
        }
      }`;
      return withRepoOverride(await fetchWithCache<SanityCaseStudy | null>(query, { slug }));
    } catch (error) {
      console.warn(`Sanity fetch error (getCaseStudyBySlug: ${slug}):`, error);
      // Błąd pobrania ≠ brak dokumentu — patrz CmsUnavailableError.
      throw new CmsUnavailableError(`getCaseStudyBySlug: ${slug}`, error);
    }
  },

  async getTeamMembers(): Promise<SanityTeamMember[]> {
    try {
      const query = `*[_type == "teamMember"] {
        _id,
        name,
        role,
        image,
        email,
        linkedin
      }`;
      return await fetchWithCache(query);
    } catch (error) {
      console.warn('Sanity fetch error (getTeamMembers):', error);
      return [];
    }
  },

  async getRelatedContent(
    currentSlug: string,
    category?: string,
  ): Promise<
    Array<{
      _type: 'article' | 'caseStudy';
      title: string;
      slug: string;
      mainImage: SanityImage;
      category: string;
      date: string;
    }>
  > {
    try {
      const filter = category ? `(category->title == $category || category == $category)` : `true`;
      const query = `*[
        (_type == "article" || _type == "caseStudy") &&
        slug.current != $currentSlug &&
        ${filter}
      ] | order(publishedAt desc, date desc)[0...3] {
        _type,
        title,
        "slug": slug.current,
        mainImage,
        "category": coalesce(category->title, category),
        "date": coalesce(publishedAt, date)
      }`;
      return await fetchWithCache(query, { currentSlug, category });
    } catch (error) {
      console.warn('Sanity fetch error (getRelatedContent):', error);
      return [];
    }
  },

  /**
   * Strona case study: obecny projekt + „następny projekt”. `null` = brak dokumentu
   * (NotFound); wyjątek z getCaseStudyBySlug = Sanity niedostępne (CmsErrorState, bez
   * noindex). Lista do „następnego” przy błędzie zwraca [] — nawigacja po prostu znika.
   */
  async getCaseStudyPage(
    slug: string,
  ): Promise<{ project: SanityCaseStudy; nextProject: SanityCaseStudy | null } | null> {
    const [current, all] = await Promise.all([
      caseStudyService.getCaseStudyBySlug(slug),
      caseStudyService.getCaseStudies(),
    ]);
    if (!current) return null;
    return { project: current, nextProject: pickNextCaseStudy(all, slug) };
  },
};

/** Slug nadaje się do linku tylko jako niepusty tekst (GROQ: `"slug": slug.current`). */
const hasUsableSlug = (p: SanityCaseStudy | null | undefined): p is SanityCaseStudy =>
  typeof p?.slug === 'string' && p.slug.trim() !== '';

/**
 * „Następny projekt” (MIX-1378): kolejny case study z listy, po ostatnim pierwszy (zawinięcie).
 * Pozycje bez sluga są pomijane, więc link nigdy nie prowadzi do /portfolio/undefined/.
 * `null`, gdy nie ma innego projektu niż bieżący.
 */
export function pickNextCaseStudy(
  all: SanityCaseStudy[],
  currentSlug: string,
): SanityCaseStudy | null {
  const candidates = all.filter(hasUsableSlug);
  if (candidates.length === 0) return null;
  const currentIndex = candidates.findIndex((p) => p.slug === currentSlug);
  const next =
    currentIndex === -1 ? candidates[0] : candidates[(currentIndex + 1) % candidates.length];
  return next.slug === currentSlug ? null : next;
}
