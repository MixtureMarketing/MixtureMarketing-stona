/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Pomiar strony i wynik ogólny audytu (MIX-2448, Z8): scrape (HTMLRewriter), nagłówki
 * bezpieczeństwa i `calculateScore` wydzielone z `run_audit.ts`, żeby publiczny audyt i dobowy
 * pomiar mixturemarketing.pl (`workers/wynik-mm`) liczyły wynik TĄ SAMĄ funkcją („ten sam
 * pomiar, to samo narzędzie”). Plik z `_` nie tworzy trasy.
 */

import { type OwnHostList, safePublicFetch } from '../_shared/publicUrl';
import {
  PageRefusedError,
  SCRAPE_MAX_BYTES,
  isHtmlContentType,
  readCappedBody,
} from '../_shared/odpowiedzStrony';
import {
  type NaglowkiBezpieczenstwa,
  type StanNaglowka,
  POZYCJE_NAGLOWKOW,
  ocenNaglowki,
  ocenPrzekierowanie,
  sprawdzPrzekierowanieHttps,
} from './_naglowkiBezpieczenstwa';
import { TIMEOUTS_MS } from './_psi';

// Kuracja wiekszych miast PL — fallback wykrywania lokalnego SEO, gdy Places nie zwroci miasta.
const PL_CITIES = [
  'Warszawa',
  'Kraków',
  'Łódź',
  'Wrocław',
  'Poznań',
  'Gdańsk',
  'Szczecin',
  'Bydgoszcz',
  'Lublin',
  'Białystok',
  'Katowice',
  'Gdynia',
  'Częstochowa',
  'Radom',
  'Rzeszów',
  'Toruń',
  'Kielce',
  'Gliwice',
  'Zabrze',
  'Olsztyn',
  'Bielsko-Biała',
  'Bytom',
  'Zielona Góra',
  'Rybnik',
  'Opole',
  'Tarnów',
  'Gorzów Wielkopolski',
  'Płock',
  'Elbląg',
  'Wałbrzych',
  'Włocławek',
  'Nowy Sącz',
  'Koszalin',
  'Kalisz',
  'Legnica',
  'Grudziądz',
  'Słupsk',
  'Jaworzno',
  'Jastrzębie-Zdrój',
  'Mielec',
  'Stalowa Wola',
  'Przemyśl',
  'Sanok',
  'Krosno',
  'Dębica',
];

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); // usun diakrytyki (porownania miast PL)

/**
 * Opisu obrazka brakuje tylko, gdy NIE MA atrybutu alt. `alt=""` (także goły `alt`)
 * to obrazek dekoracyjny — poprawny wg WCAG (H67), bez kary NO_ALTS (MIX-2200).
 */
export function isMissingAlt(alt: string | null): boolean {
  return alt === null;
}

/** `<script type="application/ld+json">` — dane strukturalne schema.org (wielkość liter, parametry). */
export function isStructuredDataType(type: string | null): boolean {
  return type !== null && /^\s*application\/ld\+json\s*(;.*)?$/i.test(type);
}

/** Pusty wynik scrape'a, gdy strona była niedostępna (wynik częściowy). */
export function emptyScrape(url: string): ScrapeResult {
  return {
    seo: { title: '', h1: '', description: '', og_tags: false },
    tech: { gtm: false, pixel: false, analytics: false, ssl: url.startsWith('https'), cms: [] },
    social: {},
    content: {
      images_count: 0,
      images_no_alt: 0,
      h1_count: 0,
      h2_count: 0,
      h3_count: 0,
      word_count: 0,
      text_ratio: 0,
      details: { images_missing_alt: [], headings: [] },
    },
  };
}

export interface ScrapeResult {
  seo: { title: string; h1: string; description: string; og_tags: boolean };
  tech: {
    gtm: boolean;
    pixel: boolean;
    analytics: boolean;
    ssl: boolean;
    cms: string[];
    // Brak pola = nie zmierzono (scrape nieudany); PDF pokazuje wtedy „nie zmierzono”.
    schema_org?: boolean;
  };
  social: Record<string, boolean>;
  // MIX-2412 (Z6): 7 pozycji bezpieczeństwa; brak pola = nie zmierzono (scrape nieudany).
  security_headers?: NaglowkiBezpieczenstwa;
  content: {
    images_count: number;
    images_no_alt: number;
    h1_count: number;
    h2_count: number;
    h3_count: number;
    word_count: number;
    text_ratio: number;
    details: {
      images_missing_alt: string[];
      headings: Array<{ tag: string; text: string }>;
    };
  };
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Bramka pobierania strony przez scrape: jak wolno sięgnąć po adres i jego przekierowania oraz
 * jak zmierzyć przekierowanie http → https. Publiczny audyt używa `bramkaPubliczna` (allowlista
 * publicUrl + lista własnych hostów, A7); dobowy pomiar naszej strony (workers/wynik-mm) ma
 * własną bramkę na jeden stały host (nasz host jest na liście własnych hostów, więc bramka
 * publiczna by go odrzuciła). Reszta pomiaru jest wspólna.
 */
export interface BramkaPomiaru {
  /** Pobranie adresu z ręcznym podążaniem za przekierowaniami (każdy skok przez `f`). */
  pobierz(url: string, init: RequestInit, f: FetchLike): Promise<Response>;
  /** Ocena przekierowania http → https dla adresu https:// (nie rzuca). */
  probaHttp(url: string, f: FetchLike, init: RequestInit): Promise<StanNaglowka>;
}

/** Bramka publicznego audytu: allowlista publicUrl i lista własnych hostów (A7, A10). */
export const bramkaPubliczna = (ownHosts: OwnHostList): BramkaPomiaru => ({
  pobierz: (url, init, f) => safePublicFetch(url, init, f, ownHosts),
  probaHttp: (url, f, init) => sprawdzPrzekierowanieHttps(url, ownHosts, f, init),
});

/**
 * Streaming scraper (HTMLRewriter) — jeden przebieg po HTML.
 */
export async function scrapePage(
  url: string,
  bramka: BramkaPomiaru,
  sprawdzHttp = false,
): Promise<ScrapeResult> {
  const UA = 'Mozilla/5.0 (compatible; MixtureBot/1.0; +https://mixturemarketing.pl)';
  // MIX-2412 (Z6): skoki łańcucha (żądania z redirect: 'manual') — adres końcowy dla HSTS
  // i pierwszy skok dla oceny http → https bez dodatkowego żądania. Zapytania DoH bramki
  // idą bez 'manual', więc nie są skokami.
  const skoki: Array<{ url: string; res: Response }> = [];
  const sledzonyFetch = async (u: string, init?: RequestInit) => {
    const res = await fetch(u, init);
    if (init?.redirect === 'manual') skoki.push({ url: u, res });
    return res;
  };
  // Każdy skok (adres i przekierowania) sprawdzany allowlistą i listą własnych hostów (A7);
  // limit przekierowań. Ten sam sygnał (8 s) ucina nagłówki i czytanie treści (A10).
  const signal = AbortSignal.timeout(TIMEOUTS_MS.scrape);
  const fetched = await bramka.pobierz(
    url,
    {
      headers: { 'User-Agent': UA },
      signal,
    },
    sledzonyFetch,
  );
  // Strona błędu (403 od WAF, 404, 5xx) to nie treść klienta — analiza takiego HTML-a
  // dawała zmyślone braki (H1, analityka). Traktujemy jako niedostępne źródło.
  if (!fetched.ok) {
    fetched.body?.cancel().catch(() => {});
    throw new Error(`scrape HTTP ${fetched.status}`);
  }
  // A10 (MIX-2437): tylko text/html (allowlista) i najwyżej 2 MB treści; inaczej wynik
  // częściowy (scrape niedostępny). Czytnik anulowany przy limicie i przy timeoucie.
  if (!isHtmlContentType(fetched.headers.get('content-type'))) {
    fetched.body?.cancel().catch(() => {});
    throw new PageRefusedError('scrape: typ treści inny niż text/html');
  }
  const html = await readCappedBody(fetched, SCRAPE_MAX_BYTES, signal);
  const response = new Response(html, {
    status: fetched.status,
    // Oryginalny nagłówek (już sprawdzony): zachowuje charset strony dla HTMLRewritera.
    headers: { 'content-type': fetched.headers.get('content-type') ?? 'text/html' },
  });

  // Z6: http → https. Adres http:// = pierwszy skok tego łańcucha (0 nowych żądań);
  // https:// = jedno żądanie http:// przez bramkę (tylko z AUDIT_SPRAWDZ_HTTP=1), równolegle
  // z analizą HTML, w budżecie 3 s.
  const pierwszy = skoki[0];
  const koncowyUrl = skoki.length > 0 ? skoki[skoki.length - 1].url : url;
  const przekierowanieP: Promise<StanNaglowka> = url.startsWith('http:')
    ? Promise.resolve(
        pierwszy
          ? ocenPrzekierowanie(
              pierwszy.res.status,
              pierwszy.res.headers.get('location'),
              pierwszy.url,
            )
          : 'nie_zmierzono',
      )
    : sprawdzHttp
      ? bramka.probaHttp(url, fetch, { headers: { 'User-Agent': UA } })
      : Promise.resolve('nie_zmierzono');

  const cmsSet = new Set<string>();
  const social: Record<string, boolean> = { og_tags: false };
  const result: ScrapeResult = {
    seo: { title: '', h1: '', description: '', og_tags: false },
    tech: {
      gtm: false,
      pixel: false,
      analytics: false,
      ssl: url.startsWith('https'),
      cms: [],
      schema_org: false,
    },
    social,
    content: {
      images_count: 0,
      images_no_alt: 0,
      h1_count: 0,
      h2_count: 0,
      h3_count: 0,
      word_count: 0,
      text_ratio: 0,
      details: { images_missing_alt: [], headings: [] },
    },
  };

  // Bufory tekstu (capowane, zeby nie rozjechac pamieci na duzych stronach).
  const MAX_CONTENT = 80000;
  let contentText = '';
  const appendContent = (t: string) => {
    if (contentText.length < MAX_CONTENT) contentText += t;
  };
  // Osobny bufor na tresc inline'owych <script> — nowoczesne GA4/Pixel/GTM czesto
  // siedza w inline bootstrapie (gtag()/dataLayer/fbq), nie w atrybucie src.
  let scriptBuf = '';
  const appendScript = (t: string) => {
    if (scriptBuf.length < 150000) scriptBuf += t;
  };
  let currentHeading: { tag: string; text: string } | null = null;

  const detectCmsFromSrc = (src: string) => {
    const s = src.toLowerCase();
    if (s.includes('wp-content') || s.includes('wp-includes')) cmsSet.add('WordPress');
    if (s.includes('cdn.shopify') || s.includes('shopifycdn')) cmsSet.add('Shopify');
    if (s.includes('wixstatic') || s.includes('parastorage')) cmsSet.add('Wix');
    if (s.includes('squarespace')) cmsSet.add('Squarespace');
    if (s.includes('/media/jui/') || s.includes('joomla')) cmsSet.add('Joomla');
    if (s.includes('/sites/default/files') || s.includes('drupal')) cmsSet.add('Drupal');
    if (s.includes('prestashop')) cmsSet.add('PrestaShop');
    if (s.includes('cdn.builder.io') || s.includes('webflow')) cmsSet.add('Webflow');
  };

  const rewriter = new HTMLRewriter()
    .on('title', {
      text(t) {
        result.seo.title += t.text;
      },
    })
    .on('meta[name="description"]', {
      element(e) {
        result.seo.description = e.getAttribute('content') || '';
      },
    })
    .on('meta[property^="og:"]', {
      element() {
        result.seo.og_tags = true;
        social.og_tags = true;
      },
    })
    .on('meta[name="generator"]', {
      element(e) {
        const g = (e.getAttribute('content') || '').trim();
        if (g) {
          if (/wordpress/i.test(g)) cmsSet.add('WordPress');
          else if (/joomla/i.test(g)) cmsSet.add('Joomla');
          else if (/drupal/i.test(g)) cmsSet.add('Drupal');
          else if (/wix/i.test(g)) cmsSet.add('Wix');
          else if (/shopify/i.test(g)) cmsSet.add('Shopify');
          else if (/squarespace/i.test(g)) cmsSet.add('Squarespace');
          else if (/prestashop/i.test(g)) cmsSet.add('PrestaShop');
          else cmsSet.add(g.split(' ')[0]);
        }
      },
    })
    .on('h1, h2, h3', {
      element(e) {
        const tag = e.tagName.toLowerCase();
        if (tag === 'h1') result.content.h1_count++;
        else if (tag === 'h2') result.content.h2_count++;
        else if (tag === 'h3') result.content.h3_count++;
        const h = { tag, text: '' };
        if (result.content.details.headings.length < 100) result.content.details.headings.push(h);
        currentHeading = h;
        e.onEndTag(() => {
          currentHeading = null;
        });
      },
      text(t) {
        if (currentHeading) currentHeading.text += t.text;
        if (t.text.trim()) {
          appendContent(' ' + t.text);
          if (currentHeading?.tag === 'h1') result.seo.h1 += t.text;
        }
      },
    })
    .on('p, li, td, blockquote, h4, h5, h6, span, a, strong, em', {
      text(t) {
        if (t.text.trim()) appendContent(' ' + t.text);
      },
    })
    .on('img', {
      element(e) {
        result.content.images_count++;
        if (isMissingAlt(e.getAttribute('alt'))) {
          result.content.images_no_alt++;
          const src = e.getAttribute('src') || e.getAttribute('data-src') || '';
          if (src && result.content.details.images_missing_alt.length < 30) {
            result.content.details.images_missing_alt.push(src);
          }
        }
      },
    })
    .on('script', {
      element(e) {
        if (isStructuredDataType(e.getAttribute('type'))) result.tech.schema_org = true;
        const src = e.getAttribute('src') || '';
        if (src.includes('gtm.js') || src.includes('googletagmanager')) result.tech.gtm = true;
        if (src.includes('fbevents.js') || src.includes('connect.facebook'))
          result.tech.pixel = true;
        if (
          src.includes('analytics.js') ||
          src.includes('gtag') ||
          src.includes('google-analytics')
        )
          result.tech.analytics = true;
        detectCmsFromSrc(src);
      },
      text(t) {
        appendScript(t.text);
      },
    })
    .on('link', {
      element(e) {
        detectCmsFromSrc(e.getAttribute('href') || '');
      },
    })
    .on('a[href]', {
      element(e) {
        const href = (e.getAttribute('href') || '').toLowerCase();
        if (href.includes('facebook.com')) social.facebook = true;
        else if (href.includes('instagram.com')) social.instagram = true;
        else if (href.includes('linkedin.com')) social.linkedin = true;
        else if (href.includes('twitter.com') || /\/\/(x\.com)/.test(href)) social.twitter = true;
        else if (href.includes('youtube.com') || href.includes('youtu.be')) social.youtube = true;
        else if (href.includes('tiktok.com')) social.tiktok = true;
      },
    });

  const transformed = await rewriter.transform(response).arrayBuffer();
  const htmlLen = transformed.byteLength || 1;

  // Detekcja z tresci inline'owych <script> (uzupelnia detekcje po atrybucie src).
  // Lapie GA4/UA/GTM/Pixel wstrzykiwane inline lub przez baner zgody — bez tego
  // czesty false-negative "brak GA4" na stronach, gdzie tag idzie przez gtag()/dataLayer.
  const sb = scriptBuf.toLowerCase();
  if (!result.tech.gtm && (sb.includes('gtm.js') || /gtm-[a-z0-9]/i.test(scriptBuf))) {
    result.tech.gtm = true;
  }
  if (
    !result.tech.analytics &&
    (sb.includes('gtag(') ||
      sb.includes('gtag/js') ||
      sb.includes('google-analytics') ||
      sb.includes('datalayer') ||
      /\bg-[a-z0-9]{6,}\b/i.test(scriptBuf) ||
      /\bua-\d{4,}/i.test(scriptBuf))
  ) {
    result.tech.analytics = true;
  }
  if (
    !result.tech.pixel &&
    (sb.includes('fbevents') || sb.includes('fbq(') || sb.includes('connect.facebook'))
  ) {
    result.tech.pixel = true;
  }

  result.seo.title = result.seo.title.trim();
  result.seo.h1 = result.seo.h1.trim();
  result.tech.cms = Array.from(cmsSet);
  const words = contentText.trim().split(/\s+/).filter(Boolean);
  result.content.word_count = words.length;
  result.content.text_ratio = Math.min(100, Math.round((contentText.length / htmlLen) * 100));
  (result as any)._contentText = contentText; // do detekcji lokalnego SEO w calculateScore

  // Z6: nagłówki z tej samej odpowiedzi co HTML (oryginał `fetched`; `response` po A10 ma tylko
  // content-type); adres końcowy decyduje o HSTS (tylko https).
  result.security_headers = ocenNaglowki(fetched.headers, koncowyUrl, await przekierowanieP);
  return result;
}

function extractCity(places: any): string | null {
  const comps = places?.addressComponents || [];
  const byType = (type: string) =>
    comps.find((c: any) => Array.isArray(c.types) && c.types.includes(type));
  const c =
    byType('locality') ||
    byType('postal_town') ||
    byType('administrative_area_level_2') ||
    byType('administrative_area_level_1');
  return c?.longText || c?.shortText || null;
}

export function calculateScore(data: any) {
  const scrape: ScrapeResult = data.scrape;
  const psi = data.performance?.lighthouseResult || {};
  const audits = psi.audits || {};
  const categories = psi.categories || {};

  const lcp = (audits['largest-contentful-paint']?.numericValue || 2500) / 1000;
  const cls = audits['cumulative-layout-shift']?.numericValue || 0;
  const perfScore = Math.round((categories.performance?.score || 0) * 100);

  // PSI "opportunities" — realne mozliwosci przyspieszenia (top 5 wg oszczednosci ms).
  const opportunities = Object.entries(audits)
    .filter(([, a]: any) => {
      const type = a?.details?.type;
      const val = a?.numericValue || 0;
      return type === 'opportunity' && val > 0 && a?.score !== null && a?.score < 0.9;
    })
    .map(([id, a]: any) => ({ id, title: a.title as string, savings: a.numericValue as number }))
    .sort((x, y) => y.savings - x.savings)
    .slice(0, 5);

  // Reputacja
  const places = data.reputation || {};
  const rating = places.rating || 0;
  const reviews = places.userRatingCount || 0;

  // Lokalne SEO — miasto z Places, fallback do listy miast PL wykrytych w tresci.
  const contentText: string = (scrape as any)._contentText || '';
  let city = extractCity(places);
  if (!city) {
    const hay = norm(`${scrape.seo.title} ${scrape.seo.h1} ${contentText}`);
    city = PL_CITIES.find((c) => hay.includes(norm(c))) || null;
  }
  let local: { city: string; in_title: boolean; in_h1: boolean; in_content: boolean } | null = null;
  if (city) {
    const nc = norm(city);
    local = {
      city,
      in_title: norm(scrape.seo.title).includes(nc),
      in_h1: norm(scrape.seo.h1).includes(nc),
      in_content: norm(contentText).includes(nc),
    };
  }

  // Scoring
  let totalScore = 100;
  const errors: Record<string, boolean> = {};
  if (!scrape.tech.ssl) {
    totalScore -= 10;
    errors.NO_SSL = true;
  }
  // Bez treści strony nie wiemy nic o pikselu/H1/ALT/analityce — nie karzemy
  // za braki, których nie zmierzyliśmy (wynik oznaczony jako częściowy).
  const scrapeOk = data.scrapeOk !== false;
  if (scrapeOk && !scrape.tech.pixel) {
    totalScore -= 10;
    errors.NO_PIXEL = true;
  }
  if (lcp > 2.5) {
    totalScore -= 10;
    errors.SLOW_LCP = true;
  }
  if (scrapeOk && scrape.content.h1_count !== 1) {
    totalScore -= 5;
    errors.BAD_H1 = true;
  }
  if (scrapeOk && scrape.content.images_no_alt > 0) {
    totalScore -= 5;
    errors.NO_ALTS = true;
  }
  if (scrapeOk && !scrape.tech.analytics) {
    totalScore -= 5;
    errors.NO_ANALYTICS = true;
  }

  return {
    client: {
      url: data.url,
      generated_at: new Date().toISOString(),
      total_score: Math.max(0, totalScore),
      metrics: {
        lcp_value: lcp,
        cls_value: cls,
        speed_score: perfScore,
        scores: {
          performance: perfScore,
          accessibility: Math.round((categories.accessibility?.score || 0) * 100),
          seo: Math.round((categories.seo?.score || 0) * 100),
          best_practices: Math.round((categories['best-practices']?.score || 0) * 100),
        },
        opportunities,
      },
      tech: scrape.tech,
      seo: {
        title: scrape.seo.title || null,
        h1: scrape.seo.h1 || null,
        description: scrape.seo.description || null,
        local,
      },
      content: {
        images_count: scrape.content.images_count,
        images_no_alt: scrape.content.images_no_alt,
        h1_count: scrape.content.h1_count,
        h2_count: scrape.content.h2_count,
        h3_count: scrape.content.h3_count,
        text_ratio: scrape.content.text_ratio,
        word_count: scrape.content.word_count,
        details: scrape.content.details,
      },
      social: scrape.social,
      // MIX-2412 (Z6): szczegóły audytu, NIE wynik ogólny (P1) — bez wpływu na total_score
      // i audit_results. null = nie zmierzono (scrape nieudany).
      security_headers: scrape.security_headers ?? null,
      reputation: {
        rating,
        reviews_count: reviews,
        score: Math.round((rating / 5) * 100),
      },
      audit_results: errors,
      screenshot: audits['final-screenshot']?.details?.data || null,
    },
  };
}

/** Cztery kategorie wyniku (spec E3a/E3b), każda 0–100. */
export interface KategorieAudytu {
  szybkosc: number;
  dostepnosc: number;
  seo: number;
  bezpieczenstwo: number;
}

/**
 * Bezpieczeństwo 0–100 z siedmiu pozycji nagłówków: liczba pozycji `ok` z 7, przeliczona na
 * 0–100 i zaokrąglona (spec E3a). JEDNA funkcja dla naszego pomiaru i dla odwiedzającego.
 * Brak oceny (null/undefined, np. scrape nieudany) = null, nigdy 0: nie zmierzono to nie zero.
 */
export function wynikBezpieczenstwa(
  sh: Pick<NaglowkiBezpieczenstwa, (typeof POZYCJE_NAGLOWKOW)[number]> | null | undefined,
): number | null {
  if (!sh || typeof sh !== 'object') return null;
  const ok = POZYCJE_NAGLOWKOW.filter((p) => sh[p] === 'ok').length;
  return Math.round((ok / POZYCJE_NAGLOWKOW.length) * 100);
}

/**
 * Cztery kategorie z odpowiedzi PSI (`lighthouseResult.categories`: performance, accessibility,
 * seo, każda `score` 0–1) i z nagłówków bezpieczeństwa. Brak którejkolwiek liczby = null (nie
 * dopełniamy zerami: `calculateScore` robi `|| 0`, a zero byłby zmyślonym pomiarem).
 */
export function kategorieAudytu(psiData: any, sh: unknown): KategorieAudytu | null {
  const c = psiData?.lighthouseResult?.categories;
  const pkt = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? Math.round(v * 100) : null;
  const szybkosc = pkt(c?.performance?.score);
  const dostepnosc = pkt(c?.accessibility?.score);
  const seo = pkt(c?.seo?.score);
  const bezpieczenstwo = wynikBezpieczenstwa(sh as NaglowkiBezpieczenstwa | null | undefined);
  if (szybkosc === null || dostepnosc === null || seo === null || bezpieczenstwo === null) {
    return null;
  }
  return { szybkosc, dostepnosc, seo, bezpieczenstwo };
}
