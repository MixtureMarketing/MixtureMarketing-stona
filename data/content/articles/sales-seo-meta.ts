/**
 * Metadane dwóch artykułów sprzedażowych o SEO (MIX-1856): adres, daty, tytuły, tagi. Tylko tyle,
 * ile potrzebuje rejestr Bazy wiedzy (services/cms/legacyArticles.ts), który jest w głównym pakiecie JS.
 * Pełna treść (data/content/articles/sales-seo.ts) jest importowana wyłącznie przez leniwie ładowane
 * komponenty artykułów, więc przy wyłączonym przełączniku nie trafia do pakietu ładowanego na każdej stronie
 * (poprawka po werdykcie NIE r1: +7,3 kB brotli na każdej stronie).
 */

export interface SalesArticleMeta {
  id: string;
  /** Kanoniczny adres ze slashem na końcu. */
  slug: string;
  /** Data publikacji i ostatniej zmiany treści (RRRR-MM-DD). */
  published: string;
  updated: string;
  categoryLabel: string;
  readTime: string;
  tags: string[];
  header: { title: string; seoTitle: string; subtitle: string };
}

export const KOSZT_SEO_SLUG = '/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony/';
export const SEO_LOKALNE_SLUG = '/baza-wiedzy/seo-lokalne-dla-malej-firmy/';
const PUBLISHED = '2026-11-16';

export const KOSZT_SEO_META: SalesArticleMeta = {
  id: 'ile-kosztuje-pozycjonowanie-strony',
  slug: KOSZT_SEO_SLUG,
  published: PUBLISHED,
  updated: PUBLISHED,
  categoryLabel: 'Cennik · SEO',
  readTime: '7 min',
  tags: ['Cennik', 'SEO', 'Pozycjonowanie'],
  header: {
    title: 'Ile kosztuje pozycjonowanie strony: ceny SEO i od czego zależą',
    seoTitle: 'Ile kosztuje pozycjonowanie strony? Ceny SEO',
    subtitle:
      'Ceny pozycjonowania różnią się kilkukrotnie, bo pod tym samym słowem agencje sprzedają różny zakres pracy. Wyjaśniamy, za co płacisz, od czego zależy kwota i jak porównać dwie oferty.',
  },
};

export const SEO_LOKALNE_META: SalesArticleMeta = {
  id: 'seo-lokalne-dla-malej-firmy',
  slug: SEO_LOKALNE_SLUG,
  published: PUBLISHED,
  updated: PUBLISHED,
  categoryLabel: 'SEO lokalne',
  readTime: '8 min',
  tags: ['SEO lokalne', 'Profil Firmy w Google', 'Mała firma'],
  header: {
    title: 'SEO lokalne dla małej firmy: praktyczny poradnik krok po kroku',
    seoTitle: 'SEO lokalne dla małej firmy: praktyczny poradnik',
    subtitle:
      'Gdy ktoś szuka usługi „w pobliżu”, Google pokazuje mapę i kilka firm z okolicy. Pokazujemy, co mała firma może zrobić, żeby była w tym zestawieniu brana pod uwagę: od Profilu Firmy w Google, przez opinie, po stronę internetową.',
  },
};

export const SALES_ARTICLES_META: SalesArticleMeta[] = [KOSZT_SEO_META, SEO_LOKALNE_META];
