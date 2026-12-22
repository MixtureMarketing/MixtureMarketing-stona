// Reguły list realizacji i artykułów wspólne dla strony (services/cms) i czatu (functions/api/_asystent,
// MIX-3903). Bez import.meta i bez klienta Sanity: przełączniki wchodzą jako argumenty.
import type { SanityCaseStudy } from '../types/sanity';
import { AIQP_CASE_STUDY } from '../data/realizacje/aiQPlast';
import {
  NIEPODZIELNI_KARTA,
  NIEPODZIELNI_SLUG,
  PSYCHON_CASE_STUDY,
} from '../data/realizacje/psychon';

export interface PrzelacznikiRealizacji {
  aiqp: boolean;
  psychon: boolean;
}

/**
 * MIX-2398: jedna bramka zgody dla wszystkich realizacji. Ta sama reguła co projekcja GROQ
 * `select(clientConsent == true => client, null)` dla Sanity: tylko `clientConsent === true`
 * zostawia nazwę i logo klienta; brak pola, `false`, `null` (i każda inna wartość) = oba null.
 * Przy zgodzie zwraca ten sam obiekt (bez kopii).
 */
export const gateClientConsent = (p: SanityCaseStudy): SanityCaseStudy =>
  p.clientConsent === true ? p : { ...p, client: null, clientLogo: null };

/** Realizacje z repo (nie z Sanity), już po bramce zgody. */
export const repoCaseStudiesFor = (f: PrzelacznikiRealizacji): SanityCaseStudy[] =>
  [...(f.aiqp ? [AIQP_CASE_STUDY] : []), ...(f.psychon ? [PSYCHON_CASE_STUDY] : [])].map(
    gateClientConsent,
  );

/** MIX-2787: tytuł i opis karty Fundacji Niepodzielni z repo; inny slug albo wyłączone = ten sam obiekt. */
export const overrideCaseStudy = <T extends SanityCaseStudy | null | undefined>(
  p: T,
  wlaczone: boolean,
): T => (wlaczone && p?.slug === NIEPODZIELNI_SLUG ? ({ ...p, ...NIEPODZIELNI_KARTA } as T) : p);

/**
 * Lista z CMS plus realizacje z repo na początku (najnowsze). Wpis z CMS o tym samym slugu
 * wypada, bo strona realizacji (`getCaseStudyBySlug`) też pokazuje wersję z repo.
 */
export const mergeCaseStudies = (
  rows: SanityCaseStudy[],
  f: PrzelacznikiRealizacji,
  category?: string,
): SanityCaseStudy[] => {
  const extra = repoCaseStudiesFor(f).filter((p) => !category || p.category === category);
  const base = f.psychon ? rows.map((p) => overrideCaseStudy(p, true)) : rows;
  if (extra.length === 0) return base;
  const slugs = new Set(extra.map((p) => p.slug));
  return [...extra, ...base.filter((p) => !slugs.has(p?.slug))];
};

export const caseStudyListQuery = (category?: string): string => {
  const filter = category ? `&& category == "${category}"` : '';
  return `*[_type == "caseStudy" ${filter}] | order(date desc) {
        _id,
        title,
        "slug": slug.current,
        "client": select(clientConsent == true => client, null),
        "clientLogo": select(clientConsent == true => clientLogo, null),
        category,
        subcategory,
        date,
        excerpt,
        mainImage
      }`;
};

/**
 * Lista /baza-wiedzy/: rejestr z repo plus dokumenty CMS o slugach spoza rejestru, najnowsze pierwsze.
 * Dokumenty Sanity dla 28 artykułów to kopia rejestru (seed.ts): wygrywa rejestr (MIX-783).
 */
export const mergeArticles = <T extends { slug: string; date: string }>(
  registry: T[],
  cms: T[],
): T[] => {
  const known = new Set(registry.map((a) => a.slug.replace(/\/$/, '')));
  const cmsOnly = cms.filter((a) => !known.has(a.slug.replace(/\/$/, '')));
  return newestFirst([...registry, ...cmsOnly]);
};

/** Ten sam klucz co `order(publishedAt desc)`. */
export const newestFirst = <T extends { date: string }>(items: T[]): T[] =>
  [...items].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
