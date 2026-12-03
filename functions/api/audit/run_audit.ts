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

import { clientIp, safeHttpUrl } from '../_shared/security';
import { auditCacheKey, auditTargetHost, canonicalAuditUrl } from '../_shared/auditCache';
import { serverError } from '../_shared/errors';
import { kvGetJson, kvPut } from '../_shared/kv';
import {
  denialResponse,
  envInt,
  gateCaptchaStrict,
  gateLimits,
  ipSkrot,
} from '../_shared/publicGate';
import { hmacSecret } from '../_shared/gateCounter';
import { PRE_PSI_LIMIT_MS, auditTurnstileExpect, fetchWithSignal, withDeadline } from './_przedPsi';
import {
  UnsafeUrlError,
  assertNotOwnHost,
  assertPublicUrl,
  assertUrlShape,
  ownHostsFor,
  type OwnHostList,
} from '../_shared/publicUrl';
// MIX-2448 (Z8): klient PSI i pomiar strony (scrape + wynik) leżą we wspólnych modułach, tych
// samych, których używa dobowy pomiar naszej strony (workers/wynik-mm). Reeksporty niżej
// zachowują dawne miejsce importu dla testów.
import {
  PSI_DIAG_KEY,
  PSI_DIAG_OK_KEY,
  PSI_DIAG_TTL,
  PSI_REASONS,
  PSI_RETRY_DELAY_MS,
  TIMEOUTS_MS,
  fetchPSI,
  psiErrorReason,
  psiOutcome,
  psiReasonCode,
  recordPsiDiag,
  type PsiFail,
  type PsiOutcome,
} from './_psi';
import {
  bramkaPubliczna,
  calculateScore,
  emptyScrape,
  isMissingAlt,
  isStructuredDataType,
  scrapePage,
  type ScrapeResult,
} from './_pomiar';
import { ZASADA_POROWNANIA, wynikMmDlaOdpowiedzi } from './_wynikMm';
import { nowyStanZdrowia, zapiszZdarzenie, zdarzenieZdrowia, type StanZdrowia } from './_zdrowie';
import {
  audytNaZywoWlaczony,
  nowyIdAudytu,
  wynikOgolny,
  zapiszSzczegoly,
} from './_szczegolyAudytu';
import { PLACES_DZIENNY_BUDZET, placesWlaczone, zarezerwujBudzet } from './_gdzieWGoogle';

export {
  PSI_DIAG_KEY,
  PSI_DIAG_OK_KEY,
  PSI_DIAG_TTL,
  PSI_REASONS,
  PSI_RETRY_DELAY_MS,
  TIMEOUTS_MS,
  psiErrorReason,
  psiOutcome,
  psiReasonCode,
  recordPsiDiag,
  isMissingAlt,
  isStructuredDataType,
};
export type { PsiFail, PsiOutcome, ScrapeResult };

const LIVE_AUDITS_PER_HOUR = 10;
// Domyślny dzienny budżet audytów na żywo (wszystkie IP). Zmiana bez wdrożenia kodu:
// zmienna AUDIT_DAILY_BUDGET w ustawieniach Pages.
const LIVE_AUDITS_PER_DAY = 100;
// A12 (MIX-2411): najwyżej 3 audyty na żywo na host celu na godzinę (wszystkie IP razem);
// kolejne o ten sam host w tej godzinie = wynik z cache (gdy jest) albo 429.
// Zmiana bez wdrożenia kodu: zmienna AUDIT_HOST_LIMIT w ustawieniach Pages.
export const LIVE_AUDITS_PER_HOST_PER_HOUR = 3;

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
  /** MIX-2500 (Z10): sól skrótu IP (≥ 32 znaki); brak = 503 przed Turnstile, cache i KV. */
  AUDIT_IP_SALT?: string;
  /** MIX-2532 (Z13): '1' = zapytanie o ocenę firmy liczy się do dziennego budżetu Places (A15). */
  AUDIT_PLACES?: string;
  AUDIT_PLACES_DAILY_BUDGET?: string;
  CACHE: KVNamespace;
  DB: D1Database;
}

/**
 * MIX-2531 (Z11): punkt końcowy przebiegu. Każdy przebieg po Turnstile (`stan.licz`) zapisuje
 * jedno zdarzenie zdrowia w D1 (_zdrowie.ts, bez adresu/IP/e-maila), także przy 503 i 500.
 * Droga JSON: koniec = gotowa odpowiedź. Droga strumienia (Z7, MIX-2449): odpowiedź wychodzi
 * od razu, więc koniec = linia końcowa strumienia (`stan.koniec`), czas liczony do niej.
 * Fail-open + waitUntil: błąd D1 nie zmienia odpowiedzi audytu.
 */
export const onRequestPost: PagesFunction<Env> = async (context) => {
  const start = Date.now();
  const stan = nowyStanZdrowia();
  const res = await obsluzAudyt(context, stan, start);
  if (stan.licz) {
    const zapis = (stan.koniec ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => zapiszZdarzenie(context.env.DB, zdarzenieZdrowia(stan, start, Date.now())));
    if (typeof context.waitUntil === 'function') context.waitUntil(zapis);
    else await zapis;
  }
  return res;
};

async function obsluzAudyt(
  context: Parameters<PagesFunction<Env>>[0],
  stan: StanZdrowia,
  // MIX-2449: zegar strumienia postępu (elapsed_ms liczone od wejścia żądania).
  t0: number,
): Promise<Response> {
  const { request, env } = context;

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
    // MIX-2500 (Z10): bez soli skrótu IP nie ma licznika bez IP wprost = odmowa przed
    // czymkolwiek (także przed trafieniem w cache). Linia logu bez IP.
    const solIp = hmacSecret(env.AUDIT_IP_SALT);
    if (solIp === null) {
      console.error('[gate:audit-run] odmowa 503: brak soli skrótu IP');
      return json(
        { status: 'error', message: 'Audyt jest chwilowo niedostępny. Spróbuj później.' },
        503,
      );
    }
    // Skrót IP liczony PRZED łącznym limitem 3 s (Z4): HMAC w WebCrypto nie zjada budżetu
    // kroków przed PSI (werdykt MIX-2500 r1, test przedPsiZ4 pod obciążeniem).
    const ipHash = await ipSkrot(solIp, clientIp(request));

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
        // Z11: od tej chwili to przebieg audytu (wynik domyślny refused do pomiaru albo cache).
        stan.licz = true;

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
          ipSalt: env.AUDIT_IP_SALT,
          ipHash,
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
      stan,
    };

    // MIX-2449 (Z7, E2): strumień postępu NDJSON tylko przy fladze AUDIT_NA_ZYWO=1 i prośbie
    // klienta (`Accept: application/x-ndjson`). Odmowy (400/403/429/503 przed PSI) zapadły
    // wyżej, zanim strumień ruszył; w strumieniu porażka = ostatnia linia błędu. Inni klienci
    // (i flaga wyłączona) dostają jeden JSON jak dotąd.
    if (!audytNaZywoWlaczony(env) || !chceStrumienia(request)) {
      if (trafienie) {
        stan.wynik = 'ok';
        return wydajWynikOgolny(env, trafienie, { source: 'cache' });
      }
      const w = await zmierz(pomiarArgs);
      return w.ok ? wydajWynikOgolny(env, w.pelny, w.extra) : json(w.body, w.status);
    }
    const cached = trafienie;
    if (cached) stan.wynik = 'ok';
    return strumienPostepu(t0, context, stan, async (krok) => {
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
}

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
  const ogolny = wynikOgolny(pelny);
  // MIX-2448 (Z8): nasz wynik z dobowego pomiaru (KV, zapis: workers/wynik-mm) obok wyniku
  // odwiedzającego. Tylko przy fladze (wołane wyłącznie po jej sprawdzeniu: JSON i strumień).
  // Brak wpisu, zepsuty JSON albo błąd KV = brak `mm`, bez błędu i bez zmiany statusu.
  // Zasada: ZASADA_POROWNANIA (_wynikMm.ts). MIX-2514: obowiązuje C (nie pokazujemy), więc
  // wpisu w KV tu w ogóle nie czytamy — ani dla JSON, ani dla linii końcowej strumienia (Z7).
  const mm = await wynikMmDlaOdpowiedzi(ZASADA_POROWNANIA, env.CACHE, ogolny.client.total_score);
  return { status: 'success', ...extra, audit_id: auditId, data: mm ? { ...ogolny, mm } : ogolny };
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
  /** MIX-2531 (Z11): stan zdarzenia zdrowia (wynik PSI, liczba wywołań PSI i Places). */
  stan: StanZdrowia;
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
  const { context, env, normalizedUrl, ownHosts, placeId, companyName, cacheKey, stan } = a;
  // Ostatnia odmowa PSI (status + kod Google) — dla trwałego śladu w KV (MIX-2198).
  // Czas pomiaru PSI mierzony osobno (allSettled czeka też na scrape i Places) — MIX-2386.
  const psiFail: PsiFail = {};
  const psiStart = Date.now();
  const mapySzukane = !!(placeId || (companyName && companyName.trim()));
  // MIX-2586 (K1, R1 dosłownie): strumień Z7 przy wyłączonym AUDIT_PLACES = bez kroku `maps`
  // (brak linii) i 0 żądań do Places. Droga JSON (stary kreator) bez zmian.
  const mapy = !krok || placesWlaczone(env);
  const [scrapeRes, psiRes, placesRes] = await Promise.allSettled([
    sledzKrok(
      krok,
      'html',
      scrapePage(normalizedUrl, bramkaPubliczna(ownHosts), env.AUDIT_SPRAWDZ_HTTP === '1'),
    ),
    sledzKrok(
      krok,
      'psi',
      fetchPSI(normalizedUrl, env.GOOGLE_BACKEND_KEY, psiFail).finally(() => {
        psiFail.czas_ms = Date.now() - psiStart;
      }),
      (v) => (v?.lighthouseResult ? 'ok' : 'error'),
    ),
    mapy
      ? sledzKrok(krok, 'maps', reputacjaWBudzecie(env, placeId, companyName, stan), () =>
          mapySzukane ? 'ok' : 'skipped',
        )
      : Promise.resolve(null),
  ]);
  // Z11: wynik przebiegu z PSI (cache przy awarii PSI nie zmienia błędu PSI).
  stan.psi = psiFail.proby ?? 0;
  stan.wynik =
    psiRes.status === 'fulfilled' && psiRes.value?.lighthouseResult
      ? 'ok'
      : psiRes.status === 'rejected' &&
          (psiRes.reason as { name?: unknown } | null)?.name === 'TimeoutError'
        ? 'timeout'
        : 'psi_error';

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
  stan: StanZdrowia,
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
  // Z11: zdarzenie zdrowia drogi strumienia zapisuje się po linii końcowej (onRequestPost).
  stan.koniec = koniec;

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
 * MIX-2532 (Z13, A15): przy włączonym `AUDIT_PLACES` zapytanie o ocenę badanej firmy zużywa
 * 1 z dziennego budżetu Places (wspólnego z „Gdzie jesteś w Google”, spec sekcja 7). Budżet
 * wyczerpany albo licznik nieczytelny = brak zapytania i reputacja „niedostępna” (wynik częściowy).
 * Przełącznik wyłączony = zachowanie sprzed Z13 (bez licznika). MIX-2586: licznik w D1
 * (`rate_counters`, atomowo); na strumieniu przy wyłączonym przełączniku `zmierz` w ogóle tu
 * nie wchodzi (K1).
 * MIX-2532 r2: jedna droga dla JSON i strumienia Z7 (`zmierz`, krok `maps`); odmowa budżetu =
 * linia kroku `maps` ze statusem `error` i 0 żądań do Places. `stan` = licznik Z11.
 */
export async function reputacjaWBudzecie(
  env: Env,
  placeId: string | undefined,
  companyName: string | undefined,
  stan?: StanZdrowia,
): Promise<any> {
  const zapyta = !!env.GOOGLE_BACKEND_KEY && (!!placeId || !!companyName?.trim());
  if (placesWlaczone(env) && zapyta) {
    const budzet = envInt(env.AUDIT_PLACES_DAILY_BUDGET, PLACES_DZIENNY_BUDZET);
    if (!(await zarezerwujBudzet(env.DB, 1, budzet))) {
      throw new Error('places: dzienny budżet');
    }
  }
  return fetchPlaces(placeId, companyName, env.GOOGLE_BACKEND_KEY, stan);
}

/**
 * Reputacja z Google Places (nowe Places API v1).
 * Priorytet: placeId (Details). Fallback: nazwa firmy (Text Search) -> pierwszy wynik.
 */
async function fetchPlaces(
  placeId: string | undefined,
  companyName: string | undefined,
  key: string,
  stan?: StanZdrowia,
): Promise<any> {
  // Brak klucza albo brak danych do wyszukania = brak reputacji (null), a nie awaria.
  // Błąd sieci/timeout/HTTP rzuca — run_audit oznacza wtedy wynik jako częściowy.
  if (!key) return null;
  const signal = AbortSignal.timeout(TIMEOUTS_MS.places);
  if (placeId) {
    if (stan) stan.places++;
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
    if (stan) stan.places++;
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
