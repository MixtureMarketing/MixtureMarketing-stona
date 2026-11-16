import type { ReactElement } from 'react';
import { matchRoutes, type Params, type RouteObject } from 'react-router-dom';
import type { CmsDocId } from '@/hooks/useCmsDocument';
// lazy() z jawnym preload() — patrz preloadRoute() niżej i index.tsx.
import { lazyWithPreload as lazy } from '@/components/common/lazyWithPreload';
import { isArtykulySprzedazEnabled } from '@/config/flags';

// --- Page Components (Lazy Loaded) ---
const PortalLogin = lazy(() => import('@/components/portal/PortalLogin'));
const PortalVerify = lazy(() => import('@/components/portal/PortalVerify'));
const PortalDashboard = lazy(() => import('@/components/portal/PortalDashboard'));
const AdminDashboard = lazy(() => import('@/components/portal/AdminDashboard'));
const AuditPage = lazy(() => import('@/components/pages/AuditPage'));
const WebDevelopment = lazy(() => import('@/components/pages/WebDevelopment'));
const Offers = lazy(() => import('@/components/sections/Offers'));
const Marketing = lazy(() => import('@/components/pages/Marketing'));
const DesignBranding = lazy(() => import('@/components/pages/DesignBranding'));
const BrandIdentity = lazy(() => import('@/components/pages/BrandIdentity'));
const UiUxDesign = lazy(() => import('@/components/pages/UiUxDesign'));
const PrintDesign = lazy(() => import('@/components/pages/PrintDesign'));
const VisualAudit = lazy(() => import('@/components/pages/VisualAudit'));
const Ecommerce = lazy(() => import('@/components/pages/Ecommerce'));
const LandingPage = lazy(() => import('@/components/pages/LandingPage'));
const CorporateWebsite = lazy(() => import('@/components/pages/CorporateWebsite'));
const CustomWebApp = lazy(() => import('@/components/pages/CustomWebApp'));
const AiSystemsApps = lazy(() => import('@/components/pages/AiSystemsApps'));
const GoogleAds = lazy(() => import('@/components/pages/GoogleAds'));
const MetaAds = lazy(() => import('@/components/pages/MetaAds'));
const MarketingSeo = lazy(() => import('@/components/pages/MarketingSeo'));
const Analytics = lazy(() => import('@/components/pages/Analytics'));
const ContactPage = lazy(() => import('@/components/pages/ContactPage'));
const WycenaCalculator = lazy(() => import('@/components/pages/WycenaCalculator'));
const PrivacyPolicy = lazy(() => import('@/components/pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('@/components/pages/TermsOfService'));
const KnowledgeBase = lazy(() => import('@/components/pages/KnowledgeBase'));
const RedisArticle = lazy(() => import('@/components/articles/RedisArticle'));
const CdnArticle = lazy(() => import('@/components/articles/CdnArticle'));
const ImageFormatsArticle = lazy(() => import('@/components/articles/ImageFormatsArticle'));
const WafArticle = lazy(() => import('@/components/articles/WafArticle'));
const EdgeComputingArticle = lazy(() => import('@/components/articles/EdgeComputingArticle'));
const CoreWebVitalsArticle = lazy(() => import('@/components/articles/CoreWebVitalsArticle'));
const IleKosztujeStronaRzeszowArticle = lazy(
  () => import('@/components/articles/IleKosztujeStronaRzeszowArticle'),
);
const GoogleAdsArticle = lazy(() => import('@/components/articles/GoogleAdsArticle'));
const UxAuditArticle = lazy(() => import('@/components/articles/UxAuditArticle'));
const AiSystemsArticle = lazy(() => import('@/components/articles/AiSystemsArticle'));
const KosztPozycjonowaniaArticle = lazy(
  () => import('@/components/articles/KosztPozycjonowaniaArticle'),
);
const SeoLokalneArticle = lazy(() => import('@/components/articles/SeoLokalneArticle'));
const ServerSideTrackingArticle = lazy(
  () => import('@/components/articles/ServerSideTrackingArticle'),
);
const NextJsArticle = lazy(() => import('@/components/articles/NextJsArticle'));
const HeadlessArticle = lazy(() => import('@/components/articles/HeadlessArticle'));
const TailwindArticle = lazy(() => import('@/components/articles/TailwindArticle'));
const TypeScriptArticle = lazy(() => import('@/components/articles/TypeScriptArticle'));
const PostgresArticle = lazy(() => import('@/components/articles/PostgresArticle'));
const MongoArticle = lazy(() => import('@/components/articles/MongoArticle'));
const ElasticsearchArticle = lazy(() => import('@/components/articles/ElasticsearchArticle'));
const ReactJsArticle = lazy(() => import('@/components/articles/ReactJsArticle'));
const VueArticle = lazy(() => import('@/components/articles/VueArticle'));
const PythonArticle = lazy(() => import('@/components/articles/PythonArticle'));
const LaravelArticle = lazy(() => import('@/components/articles/LaravelArticle'));
const GoArticle = lazy(() => import('@/components/articles/GoArticle'));
const NodeArticle = lazy(() => import('@/components/articles/NodeArticle'));
const FrontendArticle = lazy(() => import('@/components/articles/FrontendArticle'));
const DatabaseCompendiumArticle = lazy(
  () => import('@/components/articles/DatabaseCompendiumArticle'),
);
const BackendCompendiumArticle = lazy(
  () => import('@/components/articles/BackendCompendiumArticle'),
);
const DockerArticle = lazy(() => import('@/components/articles/DockerArticle'));
const CiCdArticle = lazy(() => import('@/components/articles/CiCdArticle'));
const DevOpsArticle = lazy(() => import('@/components/articles/DevOpsArticle'));
const ArticleTemplate = lazy(() => import('@/components/templates/ArticleTemplate'));
const PseoTemplate = lazy(() => import('@/components/templates/pseo/PseoTemplate'));
const IndustryHub = lazy(() => import('@/components/pages/IndustryHub'));
const PortfolioPage = lazy(() => import('@/components/pages/PortfolioPage'));
const CaseStudyTemplate = lazy(() => import('@/components/templates/CaseStudyTemplate'));
const Home = lazy(() => import('@/components/pages/Home')); // We will extract Home to a page component
const AboutUs = lazy(() => import('@/components/pages/AboutUs'));
const WebDevRzeszow = lazy(() => import('@/components/pages/WebDevRzeszow'));
const SeoRzeszow = lazy(() => import('@/components/pages/SeoRzeszow'));
const AgencjaInteraktywnaRzeszow = lazy(
  () => import('@/components/pages/AgencjaInteraktywnaRzeszow'),
);
const Abonament = lazy(() => import('@/components/pages/abonament/Abonament'));
const AbonamentSuccess = lazy(() => import('@/components/pages/abonament/AbonamentSuccess'));
const Professional = lazy(() => import('@/components/pages/abonament/Professional'));
const VsWix = lazy(() => import('@/components/pages/abonament/VsWix'));
const VsOrange = lazy(() => import('@/components/pages/abonament/VsOrange'));
const NotFound = lazy(() => import('@/components/common/NotFound'));

/** Trasy dwóch artykułów sprzedażowych o SEO (MIX-1856): są tylko przy włączonym przełączniku. */
export const artykulySprzedazRoutes = (enabled: boolean): RouteObject[] =>
  enabled
    ? [
        {
          path: '/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony',
          element: <KosztPozycjonowaniaArticle />,
        },
        { path: '/baza-wiedzy/seo-lokalne-dla-malej-firmy', element: <SeoLokalneArticle /> },
      ]
    : [];

export const appRoutes: RouteObject[] = [
  // Main Routes
  { path: '/', element: <Home /> },
  { path: '/offers', element: <Offers /> },
  { path: '/contact', element: <ContactPage /> },
  { path: '/wycena', element: <WycenaCalculator /> },
  { path: '/o-nas', element: <AboutUs /> },
  { path: '/privacy-policy', element: <PrivacyPolicy /> },
  { path: '/terms', element: <TermsOfService /> },

  // Web Development
  { path: '/web-development', element: <WebDevelopment /> },
  { path: '/web-development/ecommerce', element: <Ecommerce /> },
  { path: '/web-development/landing-page', element: <LandingPage /> },
  { path: '/web-development/corporate', element: <CorporateWebsite /> },
  { path: '/web-development/custom-app', element: <CustomWebApp /> },
  // MIX-1272 (plan SEO A18): UKRYTA do akceptacji Jakuba: noindex, tylko prerenderOnlyRoutes, bez menu.
  { path: '/web-development/systemy-ai-aplikacje', element: <AiSystemsApps /> },
  // Spoke lokalny — Rzeszów. Targetuje frazy: "strony internetowe rzeszów" (590 vol)
  // + "projektowanie stron www rzeszów" (70 vol). Cluster pillar: /miasto/rzeszow/.
  { path: '/web-development/rzeszow', element: <WebDevRzeszow /> },

  // Marketing
  { path: '/marketing', element: <Marketing /> },
  { path: '/marketing/google-ads', element: <GoogleAds /> },
  { path: '/marketing/meta-ads', element: <MetaAds /> },
  { path: '/marketing/seo', element: <MarketingSeo /> },
  { path: '/marketing/analytics', element: <Analytics /> },

  // Spoke "agencja interaktywna Rzeszów" — fraza 110 vol, MED realizm TOP10.
  { path: '/agencja-interaktywna-rzeszow', element: <AgencjaInteraktywnaRzeszow /> },
  // Spoke "agencja SEO Rzeszów" — fraza GSC 2026-05: pos 44, 14 imp/tyg.
  // Intent: agency-pitch ("wynajmij agencje SEO").
  { path: '/agencja-seo-rzeszow', element: <SeoRzeszow /> },
  // /pozycjonowanie-rzeszow/ scalona z /agencja-seo-rzeszow/ (MIX-898, decyzja MIX-977) —
  // trasy nie ma: 301 w public/_redirects (jak /marketing/seo/rzeszow).

  // SaaS landing — produkt "Strona w abonamencie" (backend: binary-planet)
  // self-serve Stripe Checkout flow. Success page noindex.
  { path: '/abonament', element: <Abonament /> },
  { path: '/abonament/dziekujemy', element: <AbonamentSuccess /> },
  // Branze regulowane — osobny landing (Tomasz blocker P1)
  { path: '/abonament/professional', element: <Professional /> },
  // Comparison pages — SEO "X vs Y" intent
  { path: '/abonament/vs-wix', element: <VsWix /> },
  { path: '/abonament/vs-orange-klikai', element: <VsOrange /> },

  // Design
  { path: '/design', element: <DesignBranding /> },
  { path: '/design/branding', element: <BrandIdentity /> },
  { path: '/design/ui-ux', element: <UiUxDesign /> },
  { path: '/design/print', element: <PrintDesign /> },
  { path: '/design/visual-audit', element: <VisualAudit /> },

  // Knowledge Base
  { path: '/baza-wiedzy', element: <KnowledgeBase /> },
  { path: '/baza-wiedzy/redis-optymalizacja', element: <RedisArticle /> },
  { path: '/baza-wiedzy/cdn-globalna-wydajnosc', element: <CdnArticle /> },
  {
    path: '/baza-wiedzy/optymalizacja-obrazow-webp-avif',
    element: <ImageFormatsArticle />,
  },
  { path: '/baza-wiedzy/waf-bezpieczenstwo', element: <WafArticle /> },
  { path: '/baza-wiedzy/edge-computing', element: <EdgeComputingArticle /> },
  {
    path: '/baza-wiedzy/core-web-vitals-2025',
    element: <CoreWebVitalsArticle />,
  },
  {
    path: '/baza-wiedzy/google-ads-skalowanie-budzetu',
    element: <GoogleAdsArticle />,
  },
  {
    // BOFU link bait — fraza "ile kosztuje strona internetowa rzeszów" + commercial intent.
    path: '/baza-wiedzy/ile-kosztuje-strona-internetowa-rzeszow-2026',
    element: <IleKosztujeStronaRzeszowArticle />,
  },
  {
    path: '/baza-wiedzy/audyt-ux-sklepu-internetowego',
    element: <UxAuditArticle />,
  },
  {
    // MIX-1280 (plan SEO A34), opublikowany w MIX-1680: w `routes` (sitemapa) i w rejestrze legacyArticles.
    path: '/baza-wiedzy/aplikacje-dedykowane-z-ai-kiedy-warto',
    element: <AiSystemsArticle />,
  },
  // MIX-1856: tylko przy VITE_MM_ARTYKULY_SPRZEDAZ=1 (config/flags.ts). Wyłączony = brak tras.
  ...artykulySprzedazRoutes(isArtykulySprzedazEnabled()),
  {
    path: '/baza-wiedzy/server-side-tracking-koniec-cookies',
    element: <ServerSideTrackingArticle />,
  },
  {
    path: '/baza-wiedzy/nextjs-zloty-standard-aplikacji-webowych',
    element: <NextJsArticle />,
  },
  {
    path: '/baza-wiedzy/headless-wordpress-wydajnosc-i-bezpieczenstwo',
    element: <HeadlessArticle />,
  },
  {
    path: '/baza-wiedzy/tailwind-css-utility-first-przyszlosc-projektowania',
    element: <TailwindArticle />,
  },
  {
    path: '/baza-wiedzy/typescript-polisa-ubezpieczeniowa-twojego-kodu',
    element: <TypeScriptArticle />,
  },
  {
    path: '/baza-wiedzy/postgresql-krol-baz-danych-open-source-dla-biznesu',
    element: <PostgresArticle />,
  },
  {
    path: '/baza-wiedzy/mongodb-nosql-przyszlosc-big-data-i-dynamicznych-aplikacji',
    element: <MongoArticle />,
  },
  {
    path: '/baza-wiedzy/elasticsearch-inteligentna-wyszukiwarka-ecommerce',
    element: <ElasticsearchArticle />,
  },
  {
    path: '/baza-wiedzy/react-js-najbezpieczniejsza-technologia-dla-biznesu',
    element: <ReactJsArticle />,
  },
  {
    path: '/baza-wiedzy/vue-js-harmonijny-kompromis-react-angular',
    element: <VueArticle />,
  },
  {
    path: '/baza-wiedzy/python-django-bezpieczenstwo-fintech-mvp',
    element: <PythonArticle />,
  },
  {
    path: '/baza-wiedzy/laravel-php-framework-szybkie-wdrozenie',
    element: <LaravelArticle />,
  },
  { path: '/baza-wiedzy/go-golang-jezyk-chmury', element: <GoArticle /> },
  { path: '/baza-wiedzy/nodejs-jeden-jezyk', element: <NodeArticle /> },
  {
    path: '/baza-wiedzy/frontend-bez-tajemnic-kompendium-cto',
    element: <FrontendArticle />,
  },
  {
    path: '/baza-wiedzy/bazy-danych-kompendium-architekta',
    element: <DatabaseCompendiumArticle />,
  },
  {
    path: '/baza-wiedzy/backend-bez-tajemnic-przewodnik-cto',
    element: <BackendCompendiumArticle />,
  },
  {
    path: '/baza-wiedzy/docker-konteneryzacja-przewodnik',
    element: <DockerArticle />,
  },
  { path: '/baza-wiedzy/ci-cd-automatyzacja-wdrozen', element: <CiCdArticle /> },
  {
    path: '/baza-wiedzy/devops-fundament-nowoczesnego-biznesu',
    element: <DevOpsArticle />,
  },

  // Portal Routes
  { path: '/portal', element: <PortalLogin /> },
  { path: '/portal/verify', element: <PortalVerify /> },
  { path: '/portal/dashboard', element: <PortalDashboard /> },
  { path: '/portal/admin', element: <AdminDashboard /> },

  // Audit 360
  { path: '/audyt-360', element: <AuditPage /> },

  // Dynamic CMS Article Route
  { path: '/baza-wiedzy/:slug', element: <ArticleTemplate /> },

  // Hub branż (lista z Sanity) — cel okruszka „Branże” i linków do /branza/:slug.
  { path: '/branza', element: <IndustryHub /> },

  // Dynamic Industry Route
  { path: '/branza/:slug', element: <PseoTemplate mode="industry" /> },

  // Dynamic Location Route
  { path: '/miasto/:slug', element: <PseoTemplate mode="location" /> },

  // Portfolio Routes
  { path: '/portfolio', element: <PortfolioPage /> },
  { path: '/portfolio/:slug', element: <CaseStudyTemplate /> },

  // 404 Not Found
  { path: '*', element: <NotFound /> },
];

/**
 * Trasy renderujące WŁASNE okruszki: statyczne artykuły /baza-wiedzy/* (ArticleShell) i indeks
 * /baza-wiedzy/ (KnowledgeBase, ciemny wariant w hero). App nie dokłada na nich globalnych
 * <Breadcrumbs/> — dwa <nav aria-label="Breadcrumb"> to axe landmark-unique, a globalny i tak
 * leżał pod przyklejonym navbarem. Artykuły z CMS (/baza-wiedzy/:slug) nie mają własnych.
 */
const OWN_BREADCRUMBS = new Set(
  appRoutes
    .map((r) => r.path)
    .filter((p): p is string => !!p && p.startsWith('/baza-wiedzy') && !p.includes(':')),
);

export const hasOwnBreadcrumbs = (pathname: string): boolean =>
  OWN_BREADCRUMBS.has(pathname.replace(/\/+$/, '') || '/');

/** Moduł trasy może wystawić `routePreload` — pod-chunki potrzebne w 1. renderze. */
type RouteModule = {
  routePreload?: (params: Params) => unknown;
};
type RouteElement = ReactElement & { type: { preload?: () => Promise<unknown> } };
type CmsService = typeof import('@/services/cmsService').cmsService;

/**
 * Dane CMS tras dynamicznych — pobierane RÓWNOLEGLE z chunkiem szablonu (sam serwis
 * CMS to wspólny, mniejszy chunk), żeby szablon nie startował w stanie `loading`.
 * Fetcher musi być TĄ SAMĄ referencją, której szablon używa w useCmsDocument.
 */
type CmsPick = {
  /** Ten sam rodzaj co w szablonie (CMS_DOC) — klucz zrzutu danych w HTML (MIX-922). */
  id: CmsDocId;
  pick: (cms: CmsService) => (slug: string) => Promise<unknown>;
};
export const CMS_DOCUMENT: Record<string, CmsPick> = {
  '/baza-wiedzy/:slug': { id: 'article', pick: (cms) => cms.getArticleBySlug },
  '/branza/:slug': { id: 'industry', pick: (cms) => cms.getIndustryBySlug },
  '/miasto/:slug': { id: 'location', pick: (cms) => cms.getLocationBySlug },
  '/portfolio/:slug': { id: 'caseStudy', pick: (cms) => cms.getCaseStudyPage },
};

/** Strony-listy (bez :slug) — fetcher wołany ze stałym kluczem CMS_LIST_KEY. */
export const CMS_LIST: Record<string, CmsPick> = {
  '/branza': { id: 'industryList', pick: (cms) => cms.getIndustryList },
  '/portfolio': { id: 'caseStudyList', pick: (cms) => cms.getCaseStudyList },
  '/baza-wiedzy': { id: 'articleList', pick: (cms) => cms.getArticles },
};

const preloadCmsDocument = async (path: string | undefined, slug: string | undefined) => {
  const entry = path ? (CMS_DOCUMENT[path] ?? CMS_LIST[path]) : undefined;
  const isList = !!path && path in CMS_LIST;
  if (!entry || (!slug && !isList)) return;
  const { primeCmsDocument, readCmsSnapshot, CMS_LIST_KEY } =
    await import('@/hooks/useCmsDocument');
  const key = isList ? CMS_LIST_KEY : (slug as string);
  // Dane są w prerenderowanym HTML (zrzut) → bez żądania do Sanity przed renderem.
  if (readCmsSnapshot(entry.id, key) !== undefined) return;
  const { cmsService } = await import('@/services/cmsService');
  await primeCmsDocument(entry.pick(cmsService), key);
};

/**
 * Ładuje chunk trasy pasującej do `pathname` (+ jej pod-chunki i dane CMS) ZANIM React
 * wyrenderuje cokolwiek. Pierwszy render trafia wtedy w gotowy komponent zamiast
 * w fallback `<Suspense>`/szkielet — podmiana prerenderowanego HTML jest niewidoczna.
 */
export async function preloadRoute(pathname: string): Promise<void> {
  const match = matchRoutes(appRoutes, pathname)?.at(-1);
  const element = match?.route.element as RouteElement | undefined;
  const params = match?.params ?? {};
  await Promise.all([
    preloadCmsDocument(match?.route.path, params.slug),
    (async () => {
      const mod = (await element?.type?.preload?.()) as RouteModule | undefined;
      await mod?.routePreload?.(params);
    })(),
  ]);
}
