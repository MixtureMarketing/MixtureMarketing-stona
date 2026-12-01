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
import { ZASADA_POROWNANIA, czytajWynikMm, zastosujZasade } from './_wynikMm';
import {
  audytNaZywoWlaczony,
  nowyIdAudytu,
  wynikOgolny,
  zapiszSzczegoly,
} from './_szczegolyAudytu';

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
  CACHE: KVNamespace;
  DB: D1Database;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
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
    if (trafienie) return wydajWynikOgolny(env, trafienie, { source: 'cache' });

    // Silnik rownolegly: scrape + PSI + Places. allSettled: awaria jednego źródła
    // (DNS/TLS/403 od WAF przy scrape, timeout Places) nie zabija całego audytu —
    // wcześniej Promise.all odrzucał wynik, choć kosztowny pomiar PSI się udał.
    // Ostatnia odmowa PSI (status + kod Google) — dla trwałego śladu w KV (MIX-2198).
    // Czas pomiaru PSI mierzony osobno (allSettled czeka też na scrape i Places) — MIX-2386.
    const psiFail: PsiFail = {};
    const psiStart = Date.now();
    const [scrapeRes, psiRes, placesRes] = await Promise.allSettled([
      scrapePage(normalizedUrl, bramkaPubliczna(ownHosts), env.AUDIT_SPRAWDZ_HTTP === '1'),
      fetchPSI(normalizedUrl, env.GOOGLE_BACKEND_KEY, psiFail).finally(() => {
        psiFail.czas_ms = Date.now() - psiStart;
      }),
      fetchPlaces(placeId, companyName, env.GOOGLE_BACKEND_KEY),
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
        return wydajWynikOgolny(env, stale, {
          source: 'cache_stale',
          stale: true,
          notice: staleNotice(stale.client.generated_at),
        });
      }
      return json(
        {
          status: 'error',
          message:
            'Pomiar wydajności (PageSpeed Insights) chwilowo niedostępny — spróbuj ponownie za minutę.',
        },
        503,
      );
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

    return wydajWynikOgolny(env, auditResult, partial ? { partial } : {});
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
  const kv = env.CACHE;
  const auditId = nowyIdAudytu();
  if (!(await zapiszSzczegoly(kv, auditId, pelny))) {
    console.error('[run_audit] szczegóły: zapis w KV nieudany');
  }
  const ogolny = wynikOgolny(pelny);
  // MIX-2448 (Z8): nasz wynik z dobowego pomiaru (KV, zapis: workers/wynik-mm) obok wyniku
  // odwiedzającego. Tylko przy fladze (tu: po jej sprawdzeniu). Brak wpisu, zepsuty JSON albo
  // błąd KV = brak `mm`, bez błędu i bez zmiany statusu. Zasada: ZASADA_POROWNANIA (_wynikMm.ts).
  const mm = zastosujZasade(ZASADA_POROWNANIA, await czytajWynikMm(kv), ogolny.client.total_score);
  return json({
    status: 'success',
    ...extra,
    audit_id: auditId,
    data: mm ? { ...ogolny, mm } : ogolny,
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
