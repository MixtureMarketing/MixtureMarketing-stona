/**
 * Przełączniki funkcji (build-time, Vite). Domyślnie wszystko wyłączone.
 * Funkcja zamiast stałej: wartość czytana przy wywołaniu (testy podmieniają ją
 * przez vi.stubEnv), a w buildzie Vite i tak wstawia literał.
 */

/** Klauzula informacyjna RODO pod formularzami + pełna treść w polityce prywatności (MIX-844). */
export const isRodoKlauzulaEnabled = (): boolean => import.meta.env.VITE_RODO_KLAUZULA === '1';

/**
 * Baner zgód w prerenderowanym HTML (MIX-1579, LCP mobile). Baner rysował się dopiero po
 * starcie Reacta (ok. 4–5 s na telefonie w Lighthouse) i był elementem LCP na /, /audyt-360/
 * i /baza-wiedzy/. Włączony: prerender zapisuje baner i przycisk zgód w HTML, a skrypt
 * w <head> (index.html) chowa baner gościom z zapisaną zgodą jeszcze przed pierwszym
 * malowaniem. Wyłączony = dotychczasowe zachowanie.
 */
export const isCookieBannerStaticEnabled = (): boolean =>
  import.meta.env.VITE_MM_COOKIE_BANNER_STATIC === '1';

/**
 * Blok „Powiązane” (MIX-1268, plan SEO A11) na stronach artykułu, realizacji i branży z CMS.
 * Włączony: `components/common/Powiazane.tsx` zamiast dawnego `RelatedArticles` (artykuł,
 * realizacja) i nowy blok na branży. Wyłączony = dotychczasowe zachowanie.
 */
export const isPowiazaneEnabled = (): boolean => import.meta.env.VITE_MM_POWIAZANE === '1';

/**
 * Sekcja „Aplikacje i systemy z elementami AI” na stronie głównej i zdanie z linkiem na
 * /web-development/custom-app/ (MIX-1276, plan SEO A20). Prowadzą na ukrytą stronę usługi
 * (MIX-1272), więc cały ruch zostaje za przełącznikiem do akceptacji tekstu przez Jakuba.
 * Wyłączony (domyślnie) = HTML obu stron bez zmian co do bajta.
 */
export const isAiSectionEnabled = (): boolean => import.meta.env.VITE_MM_AI_SECTION === '1';

/**
 * Sekcje lokalne „Rzeszów” na stronach Google Ads i sklepów internetowych (MIX-1286, plan SEO A35).
 * Tekst czeka na akceptację Jakuba (docs/tresci/MIX-1286.md). Wyłączony = sekcji nie ma w DOM ani
 * w prerenderowanym HTML; Preview buduje się z `VITE_MM_RZESZOW_SEKCJE=1` (ci.yml).
 */
export const isRzeszowSectionsEnabled = (): boolean =>
  import.meta.env.VITE_MM_RZESZOW_SEKCJE === '1';

/**
 * Filmy w portfolio (MIX-1831/MIX-1873): lista `/portfolio/` (film po najechaniu, doczytany w tle
 * po `load`) i strona realizacji (film w miejscu zdjęcia hero po `load`). Mapa filmów:
 * `data/portfolioVideos.ts`. Wyłączony = brak `<video>` w DOM i zero żądań filmów. Włączony na
 * produkcji, w Preview i w PR (MIX-1896, decyzja Jakuba w MIX-1953; ci.yml).
 */
export const isPortfolioVideoEnabled = (): boolean =>
  import.meta.env.VITE_MM_PORTFOLIO_VIDEO === '1';

/**
 * Strona /cennik/ z widełkami cen (MIX-1855): trasa, adres w sitemap.xml i llms.txt, linki
 * z artykułów bazy wiedzy i przycisk „Chcesz podobny projekt?” w realizacjach. Czeka na
 * akceptację Jakuba. Wyłączony (domyślnie) = brak trasy, a /cennik i /cennik/ dostają 301 na
 * /offers/ (public/_redirects), HTML pozostałych stron bez zmian. Preview buduje się z
 * `VITE_MM_CENNIK=1` (ci.yml); w buildzie z włączonym przełącznikiem scripts/apply-cennik-build.mjs
 * zdejmuje te 301 z dist/_redirects i dopisuje stronę do dist/llms.txt.
 */
export const isCennikEnabled = (): boolean => import.meta.env.VITE_MM_CENNIK === '1';

/**
 * Strona główna pod „systemy dedykowane” i automatyzację AI (MIX-1269 r3, plan SEO A12): nowy title,
 * meta description, fraza w H1 i linki lokalne z opisowymi kotwicami w pasie „Lokalnie · Rzeszów”.
 * Tekst czeka na akceptację Jakuba (docs/tresci/MIX-1269.md). Wyłączony (domyślnie) = strona główna
 * bez zmian co do bajta (tests/seo/homeSeo.test.tsx). Preview buduje się z `VITE_MM_HOME_SEO=1` (ci.yml).
 */
export const isHomeSeoEnabled = (): boolean => import.meta.env.VITE_MM_HOME_SEO === '1';

/**
 * Sekcja dowodu na /web-development/custom-app/ (MIX-1975): PsychON (platforma szkoleniowa Fundacji
 * Niepodzielni, zrzuty z danych testowych w public/assets/custom-app/) zamiast KorepetytorAI
 * (StudentPI). Link prowadzi do /portfolio/ (PsychON nie ma jeszcze strony realizacji w CMS).
 * Wyłączony (domyślnie) = sekcja jak przed zmianą. Preview buduje się z `VITE_MM_CUSTOMAPP_PSYCHON=1`
 * (ci.yml); produkcja i PR puste do akceptacji Jakuba.
 */
export const isCustomAppPsychonEnabled = (): boolean =>
  import.meta.env.VITE_MM_CUSTOMAPP_PSYCHON === '1';

/**
 * Realizacja AI Q-PLAST w portfolio (MIX-1275, plan SEO A19): wpis z repo (`data/realizacje/aiQPlast.ts`,
 * tekst do akceptacji Jakuba w docs/tresci/MIX-1275.md) dołączany do list realizacji z CMS, strona
 * /portfolio/ai-q-plast/ w prerenderze i sitemap.xml. Wyłączony (domyślnie) = lista portfolio, strona
 * realizacji i sitemap bez zmian. Preview buduje się z `VITE_MM_REALIZACJA_AIQP=1` (ci.yml).
 */
export const isRealizacjaAiqpEnabled = (): boolean =>
  import.meta.env.VITE_MM_REALIZACJA_AIQP === '1';

/**
 * K1 „Oś procesu” (MIX-1317, wybór Jakuba 21.11): sekcje procesu na podstronach usług
 * (components/common/ProcessTimeline.tsx, style `.mm-k1*` w index.css; sam CSS, JS 0).
 * Telefon jak w zaakceptowanym prototypie, komputer z krokami na całą szerokość kontenera.
 * Wyłączony (domyślnie) = sekcje jak przed zmianą (tests/process/processTimeline.test.tsx).
 * Preview buduje się z `VITE_MM_PROCESS_TIMELINE=1` (ci.yml); produkcja i PR puste do OK Jakuba.
 */
export const isProcessTimelineEnabled = (): boolean =>
  import.meta.env.VITE_MM_PROCESS_TIMELINE === '1';

/**
 * Orientacyjna cena w hero strony głównej (MIX-1327, decyzja Jakuba 21.11: P2 A, P3 A, P4 A): jedna linia
 * pod przyciskami z kwotami z config/heroPrice.ts i linkiem do /wycena/. Wyłączony (domyślnie) = strona
 * główna bez zmian co do bajta (tests/seo/heroPrice.test.tsx). Preview buduje się z `VITE_MM_HERO_PRICE=1`
 * (ci.yml); produkcja i PR puste do `TAK <SHA>`.
 */
export const isHeroPriceEnabled = (): boolean => import.meta.env.VITE_MM_HERO_PRICE === '1';

/**
 * Dwa artykuły sprzedażowe Bazy wiedzy o SEO (MIX-1856): „Ile kosztuje pozycjonowanie strony”
 * i „SEO lokalne dla małej firmy” (treść: data/content/articles/sales-seo.ts). Czekają na akceptację
 * Jakuba na Preview. Włączony: trasy, wpisy w rejestrze Bazy wiedzy (lista, „Powiązane”), adresy
 * w sitemap.xml (routes.js) i linie w dist/llms.txt (scripts/apply-artykuly-sprzedaz-build.mjs).
 * Wyłączony (domyślnie) = żadnego z tych śladów. `?.`: rejestr artykułów importuje też seed Sanity
 * (studio-mixture-marketing/scripts/seed.ts), uruchamiany poza Vite, gdzie import.meta.env nie istnieje.
 */
export const isArtykulySprzedazEnabled = (): boolean =>
  import.meta.env?.VITE_MM_ARTYKULY_SPRZEDAZ === '1';

/**
 * Audyt na żywo Z2 (MIX-2447, decyzja P1 = C): na /audyt-360/ wynik ogólny (E3a) widać od razu,
 * bez e-maila; szczegóły (E3b) dopiero po E4 (e-mail wymagany, telefon opcjonalny, osobna, domyślnie
 * pusta zgoda marketingowa). Serwer i tak oddaje szczegóły wyłącznie przez capture-lead.
 * Wyłączony (domyślnie) = dawny kreator (bramka e-mail przed wynikiem). Preview buduje się
 * z `VITE_MM_AUDYT_NA_ZYWO=1` (ci.yml); produkcja i PR puste do `TAK <SHA>`.
 */
export const isAudytNaZywoEnabled = (): boolean => import.meta.env.VITE_MM_AUDYT_NA_ZYWO === '1';

/**
 * Audyt na żywo Z13 (MIX-2532, spec MIX-1315 sekcja 7, P7 = B, P8 = A): „Gdzie jesteś w Google”
 * na Google Places. Włączony: na /audyt-360/ pola miasto i hasła (firma = pole „Nazwa firmy”),
 * a w E3a blok z miejscem firmy i 3 konkurentami (dane z /api/audit/gdzie_w_google). Działa tylko
 * razem z `VITE_MM_AUDYT_NA_ZYWO`. Wyłączony WSZĘDZIE (także Preview) do czasu klucza Places;
 * serwer ma osobny przełącznik `AUDIT_PLACES` (bez niego endpoint = 404).
 */
export const isAudytPlacesEnabled = (): boolean => import.meta.env.VITE_MM_AUDYT_PLACES === '1';

/**
 * Portfolio MIX-2787 (polecenie Jakuba 4.12): nowy tytuł i opis karty Fundacji Niepodzielni (cały
 * zakres prac, nie „platforma rezerwacji wizyt”) i realizacja PsychON z repo
 * (`data/realizacje/psychon.ts`, strona /portfolio/psychon/ w prerenderze i sitemap.xml). Tekst do
 * akceptacji: docs/tresci/MIX-2787.md. Wyłączony (domyślnie) = lista portfolio, strony realizacji
 * i sitemap bez zmian. Preview buduje się z `VITE_MM_PORTFOLIO_NP_PSYCHON=1` (ci.yml); produkcja
 * i PR puste do `TAK <SHA>`.
 */
export const isPortfolioNpPsychonEnabled = (): boolean =>
  import.meta.env.VITE_MM_PORTFOLIO_NP_PSYCHON === '1';

/**
 * Czat „Asystent Mixture Marketing” (MIX-3274). Włączony: po starcie strony doładowuje się widżet
 * z prawym dolnym przyciskiem (components/features/asystent); poza /portal i /admin. Trasy serwera mają
 * osobny przełącznik ASYSTENT_WLACZONY. Wyłączony (domyślnie) = brak przycisku, żądań i chunka czatu.
 * Preview buduje się z `VITE_MM_ASYSTENT=1` (ci.yml); produkcja i PR puste do `TAK <SHA>`.
 */
export const isAsystentEnabled = (): boolean => import.meta.env.VITE_MM_ASYSTENT === '1';
