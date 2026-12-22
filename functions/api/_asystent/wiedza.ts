// Wiedza czatu (MIX-3274): streszczenia publicznych, indeksowanych stron mixturemarketing.pl
// (źródło: public/llms.txt). Test pilnuje, że każdy adres jest w `routes` (routes.js).
// Vectorize przyjdzie później. Bez handlerów → nie tworzy trasy.
import type { DokumentWiedzy } from 'asystent-rdzen';

const BAZA = 'https://mixturemarketing.pl';

const STRONY: ReadonlyArray<readonly [string, string, string]> = [
  ['/offers/', 'Oferta i cennik', 'Pełna oferta agencji z orientacyjnymi cenami usług.'],
  [
    '/web-development/',
    'Web Development: strony WWW i aplikacje',
    'Projektowanie i programowanie stron WWW, sklepów, landing page i aplikacji webowych.',
  ],
  [
    '/web-development/ecommerce/',
    'Sklepy internetowe (e-commerce)',
    'Wdrożenia sklepów internetowych zintegrowanych z płatnościami i kurierami (WooCommerce, PrestaShop, Medusa.js, Sylius).',
  ],
  [
    '/web-development/landing-page/',
    'Landing page',
    'Konwersyjne strony docelowe pod kampanie reklamowe.',
  ],
  ['/web-development/corporate/', 'Strona firmowa', 'Strony WWW dla firm B2B i marek.'],
  [
    '/web-development/custom-app/',
    'Aplikacja dedykowana',
    'Aplikacje webowe na zamówienie, także z elementami AI.',
  ],
  [
    '/marketing/',
    'Marketing cyfrowy',
    'Performance marketing z naciskiem na zwrot z inwestycji (ROI, ROAS).',
  ],
  [
    '/marketing/google-ads/',
    'Kampanie Google Ads',
    'Reklamy w Google: Search, Display, Shopping i YouTube.',
  ],
  [
    '/marketing/meta-ads/',
    'Meta Ads: reklamy Facebook i Instagram',
    'Reklamy na Facebooku i Instagramie, kampanie w mediach społecznościowych.',
  ],
  [
    '/marketing/seo/',
    'SEO i pozycjonowanie',
    'Pozycjonowanie organiczne stron, audyty techniczne SEO i content.',
  ],
  [
    '/marketing/analytics/',
    'Analityka GA4',
    'Wdrożenia Google Analytics 4, zdarzenia i atrybucja konwersji.',
  ],
  ['/design/', 'Grafika i design', 'Branding i projektowanie wizualne.'],
  [
    '/design/branding/',
    'Branding: logo i identyfikacja wizualna',
    'Identyfikacja wizualna marki, projekt logo i brandbook.',
  ],
  ['/design/ui-ux/', 'Projektowanie UI/UX', 'Projektowanie interfejsów aplikacji i stron.'],
  ['/design/print/', 'Materiały drukowane', 'Wizytówki, broszury i opakowania.'],
  ['/design/visual-audit/', 'Audyt wizualny', 'Ocena spójności wizualnej marki.'],
  [
    '/web-development/rzeszow/',
    'Tworzenie stron w Rzeszowie',
    'Web development dla firm z Rzeszowa i Podkarpacia, z widełkowym cennikiem.',
  ],
  [
    '/agencja-seo-rzeszow/',
    'Agencja Rzeszów: lokalne SEO',
    'Mapy Google i audyt dla firm z Podkarpacia; kiedy widać efekty.',
  ],
  [
    '/portfolio/',
    'Portfolio i realizacje',
    'Opublikowane realizacje: edukacja, e-commerce, marketplace, fintech.',
  ],
  [
    '/o-nas/',
    'O nas',
    'Zespół Mixture Marketing: agencja marketingowa i software house z Rzeszowa.',
  ],
  [
    '/contact/',
    'Kontakt',
    'Telefon +48 794 443 551, e-mail info@mixturemarketing.pl, bezpłatna konsultacja online albo u klienta.',
  ],
  ['/wycena/', 'Wycena online', 'Kalkulator orientacyjnej wyceny projektu.'],
];

export const DOKUMENTY_WIEDZY: DokumentWiedzy[] = STRONY.map(([sciezka, tytul, tresc]) => ({
  id: sciezka,
  url: BAZA + sciezka,
  tytul,
  tresc,
}));
