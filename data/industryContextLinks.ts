/**
 * Kontekstowe linki wewnętrzne na stronach /branza/<slug>/ (MIX-1260).
 * Pola tekstowe branż w Sanity nie mają rich textu, więc link wpinamy w kodzie:
 * jeden krótki akapit, tylko dla slugów z tej mapy (pozostałe branże — nic).
 */
export interface IndustryContextLink {
  /** adres docelowy — ze slashem na końcu */
  to: string;
  /** tekst linku */
  anchor: string;
  /** tekst przed linkiem */
  lead: string;
}

export const INDUSTRY_CONTEXT_LINKS: Record<string, IndustryContextLink> = {
  'gabinety-psychologiczne-i-psychoterapia': {
    to: '/abonament/professional/',
    anchor: 'strona w abonamencie dla gabinetu, zgodna z RODO',
    lead: 'Zobacz też: ',
  },
  'prawo-finanse': {
    to: '/abonament/professional/',
    anchor: 'strona w abonamencie dla kancelarii',
    lead: 'Zobacz też: ',
  },
};

/**
 * Link dla branży. Zapytanie getIndustryBySlug zwraca `"slug": slug.current` (tekst), choć typ
 * SanityIndustry deklaruje `{ current }` — przyjmujemy obie postacie.
 */
export const industryContextLink = (
  slug: string | { current?: string } | null | undefined,
): IndustryContextLink | undefined => {
  const key = typeof slug === 'string' ? slug : slug?.current;
  return key && Object.hasOwn(INDUSTRY_CONTEXT_LINKS, key)
    ? INDUSTRY_CONTEXT_LINKS[key]
    : undefined;
};
