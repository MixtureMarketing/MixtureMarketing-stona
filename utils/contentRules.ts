// Reguły list realizacji i artykułów wspólne dla strony (services/cms) i czatu (functions/api/_asystent,
// MIX-3903). Bez import.meta i bez klienta Sanity: przełączniki wchodzą jako argumenty.
import type { SanityCaseStudy } from '../types/sanity';

/**
 * MIX-2398: jedna bramka zgody dla wszystkich realizacji. Ta sama reguła co projekcja GROQ
 * `select(clientConsent == true => client, null)` dla Sanity: tylko `clientConsent === true`
 * zostawia nazwę i logo klienta; brak pola, `false`, `null` (i każda inna wartość) = oba null.
 * Przy zgodzie zwraca ten sam obiekt (bez kopii).
 */
export const gateClientConsent = (p: SanityCaseStudy): SanityCaseStudy =>
  p.clientConsent === true ? p : { ...p, client: null, clientLogo: null };

// Wpisy z repo podaje wywołujący: tu nie wolno ich importować, bo treść za wyłączonym przełącznikiem
// zostałaby w bundlu strony (scripts/check-szkice-dist.mjs).

/** MIX-2787: tytuł i opis karty z repo dla dokumentu o tym slugu; inny slug = ten sam obiekt. */
export const overrideCaseStudy = <T extends SanityCaseStudy | null | undefined>(
  p: T,
  slug: string,
  karta: Pick<SanityCaseStudy, 'title' | 'excerpt'>,
): T => (p?.slug === slug ? ({ ...p, ...karta } as T) : p);

/**
 * Lista z CMS (z poprawkami) plus realizacje z repo na początku (najnowsze). Wpis z CMS o tym samym
 * slugu wypada, bo strona realizacji (`getCaseStudyBySlug`) też pokazuje wersję z repo.
 */
export const mergeCaseStudies = (
  base: SanityCaseStudy[],
  repo: SanityCaseStudy[],
  category?: string,
): SanityCaseStudy[] => {
  const extra = repo.filter((p) => !category || p.category === category);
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
