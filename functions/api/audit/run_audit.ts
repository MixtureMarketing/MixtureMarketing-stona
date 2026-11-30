/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Cloudflare Pages Function: audit/run_audit
 * Path: /api/audit/run_audit
 *
 * Live audit SEO / wydajnosci / reputacji:
 *   - HTMLRewriter (streaming scrape: SEO, tech, CMS, social, naglowki, ALT, slowa)
 *   - Google PageSpeed Insights (Core Web Vitals + kategorie + "opportunities")
 *   - Google Places (reputacja: ocena + liczba recenzji, po placeId lub nazwie firmy)
 *
 * Wynik zwracany jako { status, audit_id, data: { client: <wynik ogólny> } } (MIX-2447);
 * pełny wynik (AuditResult z services/auditService.ts) tylko w KV i z capture-lead.
 * Cache KV 24h (klucz = SHA-256 URL).
 *
 * Bramka (MIX-1324): każdy audyt na żywo to płatne zapytania Google (PSI + Places),
 * a endpoint jest publiczny. Kolejność: kształt URL → Turnstile (zawsze) → cache →
 * DNS (tylko adresy publiczne) → limit IP (/64 dla IPv6) + limit na host celu (A12,
 * MIX-2411: 3/h) + dzienny budżet (fail-closed)
 * → audyt. Parametr `force` (pomijał cache) usunięty — ignorowany. Scrape idzie za
 * przekierowaniami ręcznie, każdy skok sprawdzany allowlistą (_shared/publicUrl).
 * MIX-2409/MIX-2424: przed tym wszystkim lista własnych hostów (OWN_HOSTS + plik
 * config/audytHostyWlasne.json w paczce funkcji + opcjonalna AUDYT_HOSTY_WLASNE_DOD); brak
 * zmiennej = sama lista z kodu i pliku; niepoprawny wpis (plik albo zmienna) = 503 bez żądań i KV.
 * Własny host (także w przekierowaniu) = 400.
 * MIX-2410 (Z4): Turnstile ściśle (hostname z allowlisty, action = audit_run, A17), a Turnstile,
 * cache, DNS i liczniki (IP, host celu A12, budżet) mają łącznie 3 s (_przedPsi.ts); po limicie 503 bez PSI.
 * MIX-2447 (Z2, P1 = C): odpowiedź niesie TYLKO wynik ogólny (allowlista `wynikOgolny`) i nowy,
 * losowy identyfikator audytu (`audit_id`, 256 bitów); pełny wynik (kategorie, poprawki, nagłówki
 * bezpieczeństwa) leży 24 h w KV pod `audyt:szczegoly:<audit_id>` i wydaje go `capture-lead` po
 * e-mailu i Turnstile. Dotyczy każdej drogi sukcesu: pomiar, trafienie w cache i wynik z cache
 * przy awarii PSI. Cache wyniku pod kluczem z adresu (_shared/auditCache v9) działa jak dotąd.
 * MIX-2449 (Z7, E2): przy fladze AUDIT_NA_ZYWO=1 i `Accept: application/x-ndjson` odpowiedź to
 * strumień NDJSON (`strumienPostepu`): linia na każdy ukończony krok (pre_psi, html, psi, maps,
 * score) w kolejności ukończenia, potem jedna linia końcowa (wynik ogólny Z2 albo błąd). Odmowy
 * bramki (400/403/429/503) zapadają przed strumieniem, jako zwykły JSON.
 */

import { safeHttpUrl } from '../_shared/security';
import { auditCacheKey, auditTargetHost, canonicalAuditUrl } from '../_shared/auditCache';
import { serverError } from '../_shared/errors';
import { kvGetJson, kvPut } from '../_shared/kv';
import { denialResponse, envInt, gateCaptchaStrict, gateLimits } from '../_shared/publicGate';
import { PRE_PSI_LIMIT_MS, auditTurnstileExpect, fetchWithSignal, withDeadline } from './_przedPsi';
import {
  UnsafeUrlError,
  assertNotOwnHost,
  assertPublicUrl,
  assertUrlShape,
  ownHostsFor,
  type OwnHostList,
  safePublicFetch,
} from '../_shared/publicUrl';
import {
  PageRefusedError,
  SCRAPE_MAX_BYTES,
  isHtmlContentType,
  readCappedBody,
} from '../_shared/odpowiedzStrony';
import {
  type NaglowkiBezpieczenstwa,
  type StanNaglowka,
  ocenNaglowki,
  ocenPrzekierowanie,
  sprawdzPrzekierowanieHttps,
} from './_naglowkiBezpieczenstwa';
import {
  audytNaZywoWlaczony,
  nowyIdAudytu,
  wynikOgolny,
  zapiszSzczegoly,
} from './_szczegolyAudytu';

const LIVE_AUDITS_PER_HOUR = 10;
// Domyślny dzienny budżet audytów na żywo (wszystkie IP). Zmiana bez wdrożenia kodu:
// zmienna AUDIT_DAILY_BUDGET w ustawieniach Pages.
const LIVE_AUDITS_PER_DAY = 100;
// A12 (MIX-2411): najwyżej 3 audyty na żywo na host celu na godzinę (wszystkie IP razem);
// kolejne o ten sam host w tej godzinie = wynik z cache (gdy jest) albo 429.
// Zmiana bez wdrożenia kodu: zmienna AUDIT_HOST_LIMIT w ustawieniach Pages.
export const LIVE_AUDITS_PER_HOST_PER_HOUR = 3;

// Timeouty zewnętrznych źródeł. Bez nich zawieszony serwer audytowanej strony albo
// Google trzymał żądanie bez końca. PSI (mobile, 4 kategorie) bywa wolne — to
// jedyne źródło obowiązkowe, więc dostaje najdłużej; 20 s ucinało część pomiarów,
// 30 s nie wystarczało dla cięższych stron (mixturemarketing.pl → 503, MIX-893), a 55 s
// też nie: ślad w KV z audytu 29.11 11:01 UTC (diag:psi:ostatni) to `status: timeout` —
// Google nie odmówił, to nasz limit uciął pomiar mixturemarketing.pl i bez wpisu w cache
// użytkownik dostał 503 (MIX-2196, MIX-2386). Stąd 110 s; czas pomiaru trafia do śladu (czas_ms).
// Cloudflare nie limituje czasu zegarowego żądania HTTP, dopóki klient jest połączony
// (czekanie na fetch nie liczy się do CPU): https://developers.cloudflare.com/workers/platform/limits/
export const TIMEOUTS_MS = { psi: 110_000, scrape: 8_000, places: 8_000 } as const;

type Source = 'scrape' | 'reputation';

interface Env {
  GOOGLE_BACKEND_KEY: string; // sekret CF Pages (PageSpeed Insights API + Places API)
  TURNSTILE_SECRET?: string;
  /** MIX-2410: dodatkowe hosty Turnstile audytu (tylko Preview; produkcja = mixturemarketing.pl). */
  AUDIT_TURNSTILE_EXTRA_HOSTS?: string;
  AUDIT_DAILY_BUDGET?: string;
  AUDIT_HOST_LIMIT?: string;
  // MIX-2412 (Z6): '1' = dodatkowe żądanie http:// (≤ 3 s, bramka publicUrl) do oceny
  // przekierowania http → https dla adresów https://. Inna wartość albo brak = nie mierzymy.
  AUDIT_SPRAWDZ_HTTP?: string;
  // MIX-2409/MIX-2424 (A7): OPCJONALNY dodatek do config/audytHostyWlasne.json, lista po
  // przecinku. Brak albo pusta = sama lista z pliku; niepoprawny wpis = audyt odmawia (503).
  AUDYT_HOSTY_WLASNE_DOD?: string;
  /** MIX-2447 (R2): '1' = podział wyniku (ogólny + audit_id); brak/inna wartość = pełny wynik. */
  AUDIT_NA_ZYWO?: string;
  CACHE: KVNamespace;
  DB: D1Database;
}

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

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  // MIX-2449: zegar strumienia postępu (elapsed_ms liczone od wejścia żądania).
  const t0 = Date.now();

  try {
    // A7 (MIX-2409, MIX-2424): pełna lista własnych hostów (OWN_HOSTS + plik w paczce +
    // opcjonalna zmienna). Brak zmiennej to NIE błąd. Niepoprawny wpis = fail-closed przed
    // czymkolwiek innym: 0 żądań (Turnstile, DNS, scrape, PSI) i 0 KV.
    const own = ownHostsFor(env.AUDYT_HOSTY_WLASNE_DOD);
    if (!own.ok) {
      console.error(`[gate:audit-run] odmowa 503: lista własnych hostów: ${own.error}`);
      return json(
        { status: 'error', message: 'Audyt jest chwilowo niedostępny. Spróbuj później.' },
        503,
      );
    }
    const ownHosts = own.hosts;

    const input = (await request.json()) as {
      url: string;
      companyName?: string;
      placeId?: string;
      captcha_token?: string;
    };
    const { url, companyName } = input;
    // placeId trafia do ścieżki URL Places API — tylko bezpieczne znaki.
    const placeId =
      typeof input.placeId === 'string' && /^[A-Za-z0-9_-]{1,300}$/.test(input.placeId)
        ? input.placeId
        : undefined;

    if (!url) return json({ status: 'error', message: 'URL is required' }, 400);

    const safeUrl = safeHttpUrl(url);
    if (!safeUrl) return json({ status: 'error', message: 'Invalid URL' }, 400);
    // A13 (MIX-2409): mierzymy i buforujemy adres kanoniczny — warianty adresu nie omijają
    // cache, a wynik (client.url) pokazuje ten sam adres, który zmierzyliśmy.
    const normalizedUrl = canonicalAuditUrl(safeUrl);
    try {
      // A7 (MIX-2409): własny host odrzucony przed Turnstile, DNS i licznikami.
      assertNotOwnHost(assertUrlShape(normalizedUrl), ownHosts);
    } catch (e) {
      return unsafeUrl(e);
    }

    // Prefiks i historia wersji klucza: _shared/auditCache (wspólne z MIX-2194).
    const cacheKey = await auditCacheKey(normalizedUrl);
    // Trafienie w cache (pełny wynik); odpowiedź (wynik ogólny + nowy id) powstaje po bloku 3 s,
    // żeby zapis szczegółów w KV nie zjadał budżetu kroków przed PSI.
    let trafienie: any = null;

    // Z4 (MIX-2410): Turnstile, cache, DNS i liczniki mają ŁĄCZNIE 3 s (PRE_PSI_LIMIT_MS);
    // zawieszony siteverify albo DoH = 503 po 3 s, nie czekanie. null = przejdź do pomiaru.
    const pre = await withDeadline<Response | null>(
      PRE_PSI_LIMIT_MS,
      async (signal) => {
        // A17: success + hostname z allowlisty + action = audit_run; token użyty drugi raz = 403.
        const captcha = await gateCaptchaStrict(
          'audit-run',
          request,
          input.captcha_token,
          env.TURNSTILE_SECRET,
          auditTurnstileExpect(env),
          signal,
        );
        if (!captcha.ok) return denialResponse(captcha);

        // Cache: błąd odczytu = brak trafienia (dalej i tak obowiązują liczniki fail-closed).
        const cached = await kvGetJson<any>(env.CACHE, cacheKey);
        if (cached) {
          trafienie = cached;
          return null;
        }

        // DNS przed licznikami: adres prywatny nie zużywa limitu, a PSI nie dostaje
        // adresu, którego i tak nie wolno nam pobrać. Po przekroczeniu limitu spóźnione
        // kroki nie pytają DNS i nie zużywają limitów (wynik i tak = 503).
        if (signal.aborted) return null;
        try {
          await assertPublicUrl(normalizedUrl, fetchWithSignal(signal), ownHosts);
        } catch (e) {
          return unsafeUrl(e);
        }

        if (signal.aborted) return null;
        const limits = await gateLimits(env.CACHE, request, {
          name: 'audit-run',
          ipLimit: LIVE_AUDITS_PER_HOUR,
          ipWindowSec: 3600,
          dailyBudget: envInt(env.AUDIT_DAILY_BUDGET, LIVE_AUDITS_PER_DAY),
          // A12 (MIX-2411): limit na host celu; krok przed PSI, więc w budżecie 3 s (MIX-2441).
          targetHost: {
            key: auditTargetHost(normalizedUrl),
            limit: envInt(env.AUDIT_HOST_LIMIT, LIVE_AUDITS_PER_HOST_PER_HOUR),
            windowSec: 3600,
          },
        });
        if (!limits.ok) return denialResponse(limits);
        return null;
      },
      prePsiTimeout,
    );
    if (pre) return pre;
    const przedPsiMs = Date.now() - t0;
    const pomiarArgs: PomiarArgs = {
      context,
      env,
      normalizedUrl,
      ownHosts,
      placeId,
      companyName,
      cacheKey,
    };

    // MIX-2449 (Z7, E2): strumień postępu NDJSON tylko przy fladze AUDIT_NA_ZYWO=1 i prośbie
    // klienta (`Accept: application/x-ndjson`). Odmowy (400/403/429/503 przed PSI) zapadły
    // wyżej, zanim strumień ruszył; w strumieniu porażka = ostatnia linia błędu. Inni klienci
    // (i flaga wyłączona) dostają jeden JSON jak dotąd.
    if (!audytNaZywoWlaczony(env) || !chceStrumienia(request)) {
      if (trafienie) return wydajWynikOgolny(env, trafienie, { source: 'cache' });
      const w = await zmierz(pomiarArgs);
      return w.ok ? wydajWynikOgolny(env, w.pelny, w.extra) : json(w.body, w.status);
    }
    const cached = trafienie;
    return strumienPostepu(t0, context, async (krok) => {
      krok('pre_psi', 'ok', przedPsiMs);
      if (cached) return { ok: true, cialo: await cialoWyniku(env, cached, { source: 'cache' }) };
      const w = await zmierz(pomiarArgs, krok);
      if (!w.ok) return w;
      const cialo = await cialoWyniku(env, w.pelny, w.extra);
      krok('score', 'ok');
      return { ok: true, cialo };
    });
  } catch (err: unknown) {
    return serverError(err, 'audit/run_audit', {
      message: 'Nie udało się przeprowadzić audytu. Spróbuj ponownie za chwilę.',
      extra: { status: 'error' },
    });
  }
};

/** Oznaczenie wyniku z cache, gdy pomiar na żywo nie zdążył (data tylko, gdy znana). */
function staleNotice(generatedAt: unknown): string {
  const d = typeof generatedAt === 'string' ? new Date(generatedAt) : null;
  if (!d || Number.isNaN(d.getTime())) {
    return 'Wynik z wcześniejszego pomiaru (do 24 h temu), pomiar na żywo nie zdążył.';
  }
  const when = d.toLocaleString('pl-PL', {
    timeZone: 'Europe/Warsaw',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `Wynik z ${when}, pomiar na żywo nie zdążył.`;
}

/**
 * MIX-2447 (Z2): odpowiedź sukcesu = wynik ogólny + nowy identyfikator audytu; pełny wynik
 * zapisany w KV pod identyfikatorem (24 h). Błąd zapisu KV nie zamienia gotowego wyniku w 500
 * (fail-open jak cache) — `capture-lead` odda wtedy 404 i UI powie, że szczegóły wygasły.
 */
async function wydajWynikOgolny(
  env: Pick<Env, 'CACHE' | 'AUDIT_NA_ZYWO'>,
  pelny: unknown,
  extra: Record<string, unknown>,
): Promise<Response> {
  // R2 (zasada ukrytej funkcji): flaga wyłączona = odpowiedź sprzed Z2 (pełny wynik, bez
  // audit_id, bez zapisu szczegółów w KV) — dawny kreator dalej robi PDF i wysyła go mailem.
  if (!audytNaZywoWlaczony(env)) return json({ status: 'success', ...extra, data: pelny });
  return json(await cialoWyniku(env, pelny, extra));
}

/** Ciało sukcesu Z2 (wynik ogólny + nowy audit_id; pełny wynik zapisany w KV) — JSON i strumień. */
async function cialoWyniku(
  env: Pick<Env, 'CACHE'>,
  pelny: unknown,
  extra: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const auditId = nowyIdAudytu();
  if (!(await zapiszSzczegoly(env.CACHE, auditId, pelny))) {
    console.error('[run_audit] szczegóły: zapis w KV nieudany');
  }
  return { status: 'success', ...extra, audit_id: auditId, data: wynikOgolny(pelny) };
}

// ---- MIX-2449 (Z7, E2): pomiar z krokami i strumień postępu NDJSON ----

/** Typ treści strumienia postępu (jeden obiekt JSON na linię). */
export const NDJSON_CONTENT_TYPE = 'application/x-ndjson; charset=utf-8';

/**
 * Kroki strumienia: kroki przed PSI (Turnstile, cache, DNS, liczniki), odczyt HTML, PSI,
 * Mapy (Places) i wynik ogólny. Linie kroków idą w kolejności UKOŃCZENIA (kroki html, psi,
 * maps biegną równolegle); `score` zawsze ostatni przed linią końcową.
 */
export type KrokId = 'pre_psi' | 'html' | 'psi' | 'maps' | 'score';
/** ok = krok się udał; error = nie udał się; skipped = nie było czego szukać (Mapy bez firmy). */
export type KrokStatus = 'ok' | 'error' | 'skipped';
type Krok = (id: KrokId, status: KrokStatus, ms?: number) => void;

/** Klient prosi o strumień postępu (kreator za flagą wysyła `Accept: application/x-ndjson`). */
export function chceStrumienia(request: Request): boolean {
  return /\bapplication\/x-ndjson\b/i.test(request.headers.get('Accept') ?? '');
}

interface PomiarArgs {
  context: { waitUntil?: (p: Promise<unknown>) => void };
  env: Env;
  normalizedUrl: string;
  ownHosts: OwnHostList;
  placeId: string | undefined;
  companyName: string | undefined;
  cacheKey: string;
}

type Pomiar =
  | { ok: true; pelny: any; extra: Record<string, unknown> }
  | { ok: false; status: number; body: { status: 'error'; message: string } };

type Koniec =
  | { ok: true; cialo: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> };

/** Obietnica źródła z linią kroku po jej rozstrzygnięciu (bez `krok` = bez zmian). */
function sledzKrok<T>(
  krok: Krok | undefined,
  id: KrokId,
  p: Promise<T>,
  statusOk: (v: T) => KrokStatus = () => 'ok',
): Promise<T> {
  if (!krok) return p;
  return p.then(
    (v) => {
      krok(id, statusOk(v));
      return v;
    },
    (e: unknown) => {
      krok(id, 'error');
      throw e;
    },
  );
}

/**
 * Silnik równoległy: scrape + PSI + Places. allSettled: awaria jednego źródła (DNS/TLS/403 od
 * WAF przy scrape, timeout Places) nie zabija całego audytu — wcześniej Promise.all odrzucał
 * wynik, choć kosztowny pomiar PSI się udał. `krok` (strumień, MIX-2449) dostaje linię każdego
 * źródła w chwili jego ukończenia.
 */
async function zmierz(a: PomiarArgs, krok?: Krok): Promise<Pomiar> {
  const { context, env, normalizedUrl, ownHosts, placeId, companyName, cacheKey } = a;
  // Ostatnia odmowa PSI (status + kod Google) — dla trwałego śladu w KV (MIX-2198).
  // Czas pomiaru PSI mierzony osobno (allSettled czeka też na scrape i Places) — MIX-2386.
  const psiFail: PsiFail = {};
  const psiStart = Date.now();
  const mapySzukane = !!(placeId || (companyName && companyName.trim()));
  const [scrapeRes, psiRes, placesRes] = await Promise.allSettled([
    sledzKrok(krok, 'html', scrapePage(normalizedUrl, ownHosts, env.AUDIT_SPRAWDZ_HTTP === '1')),
    sledzKrok(
      krok,
      'psi',
      fetchPSI(normalizedUrl, env.GOOGLE_BACKEND_KEY, psiFail).finally(() => {
        psiFail.czas_ms = Date.now() - psiStart;
      }),
      (v) => (v?.lighthouseResult ? 'ok' : 'error'),
    ),
    sledzKrok(krok, 'maps', fetchPlaces(placeId, companyName, env.GOOGLE_BACKEND_KEY), () =>
      mapySzukane ? 'ok' : 'skipped',
    ),
  ]);

  const unavailable: Source[] = [];
  let pageContent: ScrapeResult | null = null;
  if (scrapeRes.status === 'fulfilled') pageContent = scrapeRes.value;
  else {
    unavailable.push('scrape');
    console.error('[run_audit] scrape:', errText(scrapeRes.reason));
  }
  let placesData: any = null;
  if (placesRes.status === 'fulfilled') placesData = placesRes.value;
  else {
    unavailable.push('reputation');
    console.error('[run_audit] places:', errText(placesRes.reason));
  }
  const psiData = psiRes.status === 'fulfilled' ? psiRes.value : null;
  if (psiRes.status === 'rejected') {
    const r = psiRes.reason;
    // DOMException z AbortSignal.timeout nie zawsze jest instanceof Error — patrzymy na nazwę.
    const timeout = (r as { name?: unknown } | null)?.name === 'TimeoutError';
    console.error(
      '[run_audit] psi:',
      timeout ? `przekroczony limit ${TIMEOUTS_MS.psi / 1000} s` : errText(r),
    );
  }

  // Trwały ślad ostatniego błędu / sukcesu PSI w KV (MIX-2198). Tylko pola z zamkniętych
  // list (status, kod Google, czas) — bez klucza, adresu strony i treści odpowiedzi.
  // fail-open + waitUntil: błąd KV nie zmienia odpowiedzi audytu.
  const diag = recordPsiDiag(env.CACHE, psiOutcome(psiRes, psiFail)).catch(() => false);
  if (typeof context.waitUntil === 'function') context.waitUntil(diag);
  else await diag;

  // Bez pomiaru PSI nie ma uczciwego wyniku — fallbacki (LCP 2.5s, score 0)
  // pokazywaly uzytkownikowi zmyslone liczby jako JEGO pomiar. Jedyny dopuszczalny
  // zamiennik to PRAWDZIWY wcześniejszy wynik z cache (z jawnym oznaczeniem daty).
  if (!psiData?.lighthouseResult) {
    const stale = await kvGetJson<any>(env.CACHE, cacheKey);
    if (stale?.client) {
      return {
        ok: true,
        pelny: stale,
        extra: {
          source: 'cache_stale',
          stale: true,
          notice: staleNotice(stale.client.generated_at),
        },
      };
    }
    return {
      ok: false,
      status: 503,
      body: {
        status: 'error',
        message:
          'Pomiar wydajności (PageSpeed Insights) chwilowo niedostępny — spróbuj ponownie za minutę.',
      },
    };
  }

  const auditResult = calculateScore({
    url: normalizedUrl,
    scrape: pageContent ?? emptyScrape(normalizedUrl),
    scrapeOk: pageContent !== null,
    performance: psiData,
    reputation: placesData,
  });
  const partial = unavailable.length > 0;
  if (partial) Object.assign(auditResult.client, { partial: true, unavailable });

  // Cache 24h tylko pełnego wyniku — chwilowa awaria źródła nie może utknąć na dobę.
  // fail-open + waitUntil: błąd/limit KV nie zamienia gotowego wyniku w 500.
  if (!partial) {
    const put = kvPut(env.CACHE, cacheKey, JSON.stringify(auditResult), {
      expirationTtl: 86400,
    });
    if (typeof context.waitUntil === 'function') context.waitUntil(put);
    else await put;
  }

  return { ok: true, pelny: auditResult, extra: partial ? { partial } : {} };
}

/**
 * Strumień postępu (NDJSON, status 200): linia na każdy ukończony krok
 * `{"type":"step","step":<KrokId>,"status":<KrokStatus>,"elapsed_ms":<ms od wejścia żądania>}`,
 * potem DOKŁADNIE jedna linia końcowa: `{"type":"result", ...ciało Z2 (status, audit_id,
 * data.client = wynik ogólny), "elapsed_ms"}` albo `{"type":"error","status":"error","code":
 * <status HTTP, jaki dałby JSON>,"message", "elapsed_ms"}` — bez liczb pomiaru. Wyjątek w pracy =
 * linia błędu 500 (serverError: log z request_id), nigdy urwany strumień bez linii końcowej.
 */
function strumienPostepu(
  t0: number,
  context: { waitUntil?: (p: Promise<unknown>) => void },
  praca: (krok: Krok) => Promise<Koniec>,
): Response {
  const enc = new TextEncoder();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
    },
  });
  const linia = (o: Record<string, unknown>) => {
    try {
      ctrl.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
    } catch {
      /* klient się rozłączył — pomiar i zapis w KV i tak kończą się w tle */
    }
  };
  const krok: Krok = (id, status, ms) =>
    linia({ type: 'step', step: id, status, elapsed_ms: ms ?? Date.now() - t0 });

  const koniec = praca(krok)
    .catch(async (err: unknown): Promise<Koniec> => {
      const r = serverError(err, 'audit/run_audit', {
        message: 'Nie udało się przeprowadzić audytu. Spróbuj ponownie za chwilę.',
        extra: { status: 'error' },
      });
      return { ok: false, status: r.status, body: (await r.json()) as Record<string, unknown> };
    })
    .then((k) => {
      const elapsed_ms = Date.now() - t0;
      linia(
        k.ok
          ? { type: 'result', ...k.cialo, elapsed_ms }
          : { type: 'error', ...k.body, status: 'error', code: k.status, elapsed_ms },
      );
      try {
        ctrl.close();
      } catch {
        /* już zamknięty */
      }
    });
  if (typeof context.waitUntil === 'function') context.waitUntil(koniec);

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': NDJSON_CONTENT_TYPE,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Z4 (MIX-2410): kroki przed PSI nie zmieściły się w łącznym limicie 3 s (fail-closed). */
function prePsiTimeout(): Response {
  console.error(`[gate:audit-run] odmowa 503: przed PSI: limit ${PRE_PSI_LIMIT_MS / 1000} s`);
  return json(
    {
      status: 'error',
      reason: 'przed-psi',
      message: 'Usługa chwilowo niedostępna. Spróbuj ponownie za chwilę.',
    },
    503,
  );
}

/** Odmowa dla adresu spoza allowlisty albo przy awarii DNS (fail-closed). */
function unsafeUrl(e: unknown): Response {
  const reason = e instanceof UnsafeUrlError ? e.reason : 'kontrola adresu';
  console.error(`[gate:audit-run] odmowa 400: adres — ${reason}`);
  return json(
    { status: 'error', reason: 'url', message: 'Ten adres nie może być audytowany.' },
    400,
  );
}

const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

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
function emptyScrape(url: string): ScrapeResult {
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

interface ScrapeResult {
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

/**
 * Streaming scraper (HTMLRewriter) — jeden przebieg po HTML.
 */
async function scrapePage(
  url: string,
  ownHosts: OwnHostList,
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
  const fetched = await safePublicFetch(
    url,
    {
      headers: { 'User-Agent': UA },
      signal,
    },
    sledzonyFetch,
    ownHosts,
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
      ? sprawdzPrzekierowanieHttps(url, ownHosts, fetch, { headers: { 'User-Agent': UA } })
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

// Jedno ponowienie PSI przy 429 (limit na minutę) i 5xx (chwilowa awaria Google), w tym
// samym limicie czasu co pierwsza próba. 400/403 (zły adres, ograniczenie klucza) nie mają
// sensu ponawiać — wynik byłby ten sam (MIX-1826).
export const PSI_RETRY_DELAY_MS = 1_000;
const psiRetryable = (status: number) => status === 429 || status >= 500;

/**
 * Powód odmowy PSI do logów: status Google (np. RESOURCE_EXHAUSTED), reason
 * (np. rateLimitExceeded) i skrócony komunikat. Klucz nigdy nie trafia do logu:
 * wycinamy go z treści, gdyby Google go powtórzył (MIX-1826).
 */
export function psiErrorReason(body: string, key: string): string {
  let text = body;
  try {
    const e = JSON.parse(body)?.error;
    if (e && typeof e === 'object') {
      const reason = Array.isArray(e.errors) ? e.errors[0]?.reason : undefined;
      text = [e.status, reason, e.message].filter((x) => typeof x === 'string' && x).join(' ');
    }
  } catch {
    // treść nie jest JSON — logujemy jej początek
  }
  if (key) text = text.split(key).join('[klucz]');
  text = text.replace(/([?&]key=)[^&\s"']+/gi, '$1[klucz]');
  return text.replace(/\s+/g, ' ').trim().slice(0, 300) || '(pusta odpowiedź)';
}

// ---- Trwały ślad PSI w KV (MIX-2198) ----
// Konsola Functions jest ulotna (tail z serwera nie łapie zdarzeń), więc ostatni błąd PSI
// trafia do KV. Lider czyta go skryptem scripts/diag/psi-ostatni.sh.
export const PSI_DIAG_KEY = 'diag:psi:ostatni';
export const PSI_DIAG_OK_KEY = 'diag:psi:ostatni_ok';
export const PSI_DIAG_TTL = 7 * 86400;

/** Zamknięta lista kodów Google, które zapisujemy. Każdy inny = „inny”. */
export const PSI_REASONS = [
  'RATE_LIMIT_EXCEEDED',
  'RESOURCE_EXHAUSTED',
  'API_KEY_INVALID',
  'API_KEY_EXPIRED',
  'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED',
  'API_KEY_SERVICE_BLOCKED',
  'SERVICE_DISABLED',
  'PERMISSION_DENIED',
  'BILLING_DISABLED',
  'INVALID_ARGUMENT',
  'UNAVAILABLE',
  'INTERNAL',
  'DEADLINE_EXCEEDED',
] as const;
const PSI_REASON_SET: ReadonlySet<string> = new Set(PSI_REASONS);

/** Status ostatniej odmowy PSI (HTTP) i kod Google z zamkniętej listy. */
export interface PsiFail {
  status?: number;
  reason?: string;
  /** Czas pomiaru PSI w ms (obie próby razem), zapisywany w śladzie jako czas_ms (MIX-2386). */
  czas_ms?: number;
}

/**
 * Kod Google z treści błędu PSI, tylko z listy PSI_REASONS, inaczej „inny”.
 * Kolejność: error.details[].reason (ErrorInfo, np. RATE_LIMIT_EXCEEDED), potem
 * error.errors[].reason (camelCase, np. rateLimitExceeded → RATE_LIMIT_EXCEEDED),
 * potem error.status (np. PERMISSION_DENIED). Pierwszy kod z listy wygrywa.
 */
export function psiReasonCode(body: string): string {
  let e: any;
  try {
    e = JSON.parse(body)?.error;
  } catch {
    return 'inny';
  }
  if (!e || typeof e !== 'object') return 'inny';
  const candidates: unknown[] = [];
  if (Array.isArray(e.details)) for (const d of e.details) candidates.push(d?.reason);
  if (Array.isArray(e.errors)) for (const d of e.errors) candidates.push(d?.reason);
  candidates.push(e.status);
  for (const c of candidates) {
    if (typeof c !== 'string') continue;
    const code = c.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
    if (PSI_REASON_SET.has(code)) return code;
  }
  return 'inny';
}

/** czas_ms: czas pomiaru PSI w ms (MIX-2386); brak = nieznany. */
export type PsiOutcome =
  | { ok: true; czas_ms?: number }
  | { ok: false; status: number | 'timeout' | 'blad'; reason: string; czas_ms?: number };

/** Wynik PSI do śladu: odrzucenie (timeout/błąd), odmowa HTTP albo sukces. */
export function psiOutcome(res: PromiseSettledResult<any>, fail: PsiFail): PsiOutcome {
  const czas = fail.czas_ms === undefined ? {} : { czas_ms: fail.czas_ms };
  if (res.status === 'rejected') {
    const timeout = (res.reason as { name?: unknown } | null)?.name === 'TimeoutError';
    return {
      ok: false,
      status: timeout ? 'timeout' : 'blad',
      reason: timeout ? 'timeout' : 'inny',
      ...czas,
    };
  }
  // Sukces po ponowieniu (np. 429, potem 200) to sukces — wcześniejsza odmowa się nie liczy.
  if (res.value?.lighthouseResult) return { ok: true, ...czas };
  // fail.reason pochodzi z psiReasonCode (lista zamknięta); recordPsiDiag filtruje drugi raz.
  if (typeof fail.status === 'number') {
    return { ok: false, status: fail.status, reason: fail.reason ?? 'inny', ...czas };
  }
  return { ok: false, status: 200, reason: 'inny', ...czas }; // 2xx bez wyniku Lighthouse
}

/** czas_ms do śladu: wyłącznie całkowita liczba ms ≥ 0; cokolwiek innego = pole pominięte. */
function czasMsPole(v: unknown): { czas_ms?: number } {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? { czas_ms: Math.round(v) } : {};
}

/** Doba w czasie polskim (YYYY-MM-DD) — licznik błędów zeruje się o północy. */
function dobaPL(now: Date): string {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
}

/**
 * Zapis śladu do KV. Zapisywane są WYŁĄCZNIE: czas ISO, czas pomiaru w ms (czas_ms), status,
 * kod z listy, doba i licznik błędów w tej dobie. Nigdy nie rzuca (kvGetJson/kvPut są fail-open).
 */
export async function recordPsiDiag(
  kv: Pick<KVNamespace, 'get' | 'put' | 'delete'> | undefined,
  outcome: PsiOutcome,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const czas = now.toISOString();
    const czasMs = czasMsPole(outcome.czas_ms);
    if (outcome.ok) {
      return await kvPut(kv, PSI_DIAG_OK_KEY, JSON.stringify({ czas, ...czasMs }), {
        expirationTtl: PSI_DIAG_TTL,
      });
    }
    const doba = dobaPL(now);
    const prev = await kvGetJson<{ doba?: unknown; bledy_doby?: unknown }>(kv, PSI_DIAG_KEY);
    const prevCount =
      prev?.doba === doba && typeof prev.bledy_doby === 'number' && prev.bledy_doby > 0
        ? Math.floor(prev.bledy_doby)
        : 0;
    const status =
      typeof outcome.status === 'number' && Number.isInteger(outcome.status)
        ? outcome.status
        : outcome.status === 'timeout'
          ? 'timeout'
          : 'blad';
    const reason =
      PSI_REASON_SET.has(outcome.reason) || outcome.reason === 'timeout' ? outcome.reason : 'inny';
    const entry = { czas, ...czasMs, status, reason, doba, bledy_doby: prevCount + 1 };
    return await kvPut(kv, PSI_DIAG_KEY, JSON.stringify(entry), { expirationTtl: PSI_DIAG_TTL });
  } catch {
    return false;
  }
}

async function fetchPSI(url: string, key: string, fail: PsiFail = {}): Promise<any> {
  const psiUrl =
    `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}` +
    `&key=${key}&strategy=mobile&category=PERFORMANCE&category=SEO&category=ACCESSIBILITY&category=BEST_PRACTICES`;
  // Jeden sygnał na obie próby: ponowienie nie wydłuża limitu (TIMEOUTS_MS.psi, 110 s).
  const signal = AbortSignal.timeout(TIMEOUTS_MS.psi);
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(psiUrl, { signal });
    // Bez res.ok cicha awaria PSI fabrykowała wynik (fallback „LCP 2.50 s"
    // pokazywany użytkownikowi jako JEGO pomiar). Teraz brak pomiaru = błąd,
    // a status i powód Google trafiają do logów (wcześniej 503 bez śladu przyczyny).
    if (res.ok) return res.json();
    const body = await res.text().catch(() => '');
    const reason = psiErrorReason(body, key);
    fail.status = res.status;
    fail.reason = psiReasonCode(body);
    const retry = attempt === 1 && psiRetryable(res.status);
    console.error(
      `[run_audit] psi: HTTP ${res.status} (próba ${attempt}${retry ? ', ponawiam' : ''}): ${reason}`,
    );
    if (!retry) return null;
    await new Promise((r) => setTimeout(r, PSI_RETRY_DELAY_MS));
  }
}

/**
 * Reputacja z Google Places (nowe Places API v1).
 * Priorytet: placeId (Details). Fallback: nazwa firmy (Text Search) -> pierwszy wynik.
 */
async function fetchPlaces(
  placeId: string | undefined,
  companyName: string | undefined,
  key: string,
): Promise<any> {
  // Brak klucza albo brak danych do wyszukania = brak reputacji (null), a nie awaria.
  // Błąd sieci/timeout/HTTP rzuca — run_audit oznacza wtedy wynik jako częściowy.
  if (!key) return null;
  const signal = AbortSignal.timeout(TIMEOUTS_MS.places);
  if (placeId) {
    const res = await fetch(`https://places.googleapis.com/v1/places/${placeId}`, {
      headers: {
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'rating,userRatingCount,addressComponents,displayName',
      },
      signal,
    });
    if (!res.ok) throw new Error(`places HTTP ${res.status}`);
    return await res.json();
  }
  if (companyName && companyName.trim()) {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask':
          'places.rating,places.userRatingCount,places.addressComponents,places.displayName,places.id',
      },
      body: JSON.stringify({
        textQuery: companyName.trim(),
        languageCode: 'pl',
        regionCode: 'PL',
      }),
      signal,
    });
    if (!res.ok) throw new Error(`places HTTP ${res.status}`);
    const data = (await res.json()) as any;
    return data.places?.[0] || null;
  }
  return null;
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

function calculateScore(data: any) {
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
