/**
 * Audyt na żywo, zadanie Z6 (MIX-2412, spec MIX-1315 sekcja 3): 7 pozycji bezpieczeństwa
 * z odpowiedzi tego samego `fetch`, który pobiera HTML (bez dodatkowego żądania):
 * HSTS, CSP, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, ochrona przed
 * ramkami (X-Frame-Options albo CSP `frame-ancestors`) i przekierowanie http → https.
 *
 * Zasady strażnika: każda wartość przechodzi ALLOWLISTĘ; wszystko, czego nie rozpoznajemy
 * (nieznana dyrektywa, zły zapis, kilka sprzecznych nagłówków, wartość > 4096 znaków), to
 * `zly` — nigdy `ok` (fail-closed). Wynik trafia do szczegółów audytu (`client.security_headers`),
 * NIE do wyniku ogólnego (`total_score`, `audit_results`) — decyzja P1.
 *
 * Do wyniku nie przechodzi żaden tekst ze strony: tylko stany z zamkniętej listy.
 *
 * Przekierowanie http → https:
 *  - adres wejściowy `http://`: oceniamy pierwszy skok łańcucha scrape (bez nowego żądania);
 *  - adres `https://`: potrzebne JEDNO dodatkowe żądanie `http://<host><ścieżka>`. Idzie przez
 *    tę samą bramkę `assertPublicUrl` (A1–A7, lista własnych hostów), bez podążania za
 *    przekierowaniem (`redirect: 'manual'`), w łącznym budżecie 3 s (DNS + żądanie); przekroczenie
 *    albo błąd = `nie_zmierzono`. Domyślnie WYŁĄCZONE (zmienna `AUDIT_SPRAWDZ_HTTP=1` włącza),
 *    bo dokłada żądanie wychodzące do każdego audytu — decyzja L-SYS.
 */
import { assertPublicUrl, type OwnHostList } from '../_shared/publicUrl';

export type StanNaglowka = 'ok' | 'brak' | 'zly' | 'nie_zmierzono';

export const POZYCJE_NAGLOWKOW = [
  'hsts',
  'csp',
  'x_content_type_options',
  'referrer_policy',
  'permissions_policy',
  'ochrona_ramek',
  'przekierowanie_https',
] as const;
export type PozycjaNaglowka = (typeof POZYCJE_NAGLOWKOW)[number];

export type NaglowkiBezpieczenstwa = Record<PozycjaNaglowka, StanNaglowka> & {
  /** Pozycje w stanie `brak` albo `zly`, w kolejności POZYCJE_NAGLOWKOW. */
  problemy: PozycjaNaglowka[];
};

/** Próg HSTS jak w narzędziu `audyt-strony` (progi `hsts_min`): rok. */
export const HSTS_MIN_MAX_AGE = 31_536_000;
/** Łączny budżet sprawdzenia http → https (DNS przez bramkę + jedno żądanie). */
export const HTTPS_PROBE_BUDGET_MS = 3_000;
/** Dłuższa wartość nagłówka = `zly` (nie parsujemy dowolnie długich wejść). */
export const MAX_DLUGOSC_WARTOSCI = 4096;

const za_dluga = (v: string) => v.length > MAX_DLUGOSC_WARTOSCI;
/** Wartość nagłówka: null = brak; pusta po przycięciu = też brak. */
function wartosc(h: Headers, nazwa: string): string | null {
  const v = h.get(nazwa);
  if (v === null) return null;
  const t = v.trim();
  return t === '' ? null : t;
}

// ---------- HSTS ----------
const HSTS_DYREKTYWY = new Set(['max-age', 'includesubdomains', 'preload']);

/** HSTS: tylko na odpowiedzi https; max-age (jedno, cyfry, opcjonalnie w cudzysłowie) ≥ rok. */
export function ocenHsts(v: string | null, https: boolean): StanNaglowka {
  if (v === null) return 'brak';
  if (!https || za_dluga(v) || v.includes(',')) return 'zly';
  const widziane = new Set<string>();
  let maxAge: number | null = null;
  for (const surowa of v.split(';')) {
    const d = surowa.trim();
    if (d === '') continue;
    const eq = d.indexOf('=');
    const nazwa = (eq === -1 ? d : d.slice(0, eq)).trim().toLowerCase();
    if (!HSTS_DYREKTYWY.has(nazwa) || widziane.has(nazwa)) return 'zly';
    widziane.add(nazwa);
    if (nazwa === 'max-age') {
      // cudzysłów tylko w parze (RFC 6797 quoted-string); niedomknięty = zly (r2 B1)
      const m = /^(?:(\d{1,10})|"(\d{1,10})")$/.exec(eq === -1 ? '' : d.slice(eq + 1).trim());
      if (!m) return 'zly';
      maxAge = Number(m[1] ?? m[2]);
    } else if (eq !== -1) return 'zly';
  }
  return maxAge !== null && maxAge >= HSTS_MIN_MAX_AGE ? 'ok' : 'zly';
}

// ---------- CSP ----------
const CSP_DYREKTYWY = new Set([
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'style-src',
  'style-src-elem',
  'style-src-attr',
  'img-src',
  'font-src',
  'connect-src',
  'media-src',
  'object-src',
  'frame-src',
  'child-src',
  'worker-src',
  'manifest-src',
  'prefetch-src',
  'fenced-frame-src',
  'base-uri',
  'form-action',
  'frame-ancestors',
  'sandbox',
  'upgrade-insecure-requests',
  'block-all-mixed-content',
  'report-uri',
  'report-to',
  'require-trusted-types-for',
  'trusted-types',
  'webrtc',
]);

type PolitykaCsp = Map<string, string[]>;

/** Polityki CSP (kilka nagłówków łączy się przecinkiem) albo null, gdy zapis spoza allowlisty. */
function parsujCsp(v: string): PolitykaCsp[] | null {
  if (za_dluga(v)) return null;
  const polityki: PolitykaCsp[] = [];
  for (const p of v.split(',')) {
    const pol: PolitykaCsp = new Map();
    for (const surowa of p.split(';')) {
      const tokeny = surowa.trim().split(/\s+/).filter(Boolean);
      if (tokeny.length === 0) continue;
      const nazwa = tokeny[0].toLowerCase();
      if (!CSP_DYREKTYWY.has(nazwa)) return null;
      // Powtórzona dyrektywa: przeglądarka bierze pierwszą — zostawiamy pierwszą.
      if (!pol.has(nazwa)) pol.set(nazwa, tokeny.slice(1));
    }
    if (pol.size === 0) return null;
    polityki.push(pol);
  }
  return polityki;
}

/**
 * CSP wymuszona (nie Report-Only) z polityką treści: `default-src` albo `script-src`, jak w
 * `audyt-strony` (samo `frame-ancestors` czy `upgrade-insecure-requests` nie chroni treści).
 */
export function ocenCsp(v: string | null): StanNaglowka {
  if (v === null) return 'brak';
  const pol = parsujCsp(v);
  if (!pol) return 'zly';
  return pol.some((p) => p.has('default-src') || p.has('script-src')) ? 'ok' : 'zly';
}

// ---------- X-Content-Type-Options ----------
/** Tylko `nosniff` (kilka nagłówków: wszystkie `nosniff`). */
export function ocenXcto(v: string | null): StanNaglowka {
  if (v === null) return 'brak';
  if (za_dluga(v)) return 'zly';
  return v.split(',').every((t) => t.trim().toLowerCase() === 'nosniff') ? 'ok' : 'zly';
}

// ---------- Referrer-Policy ----------
/** Wartości, które nie wysyłają pełnego adresu do obcych stron. */
export const REFERRER_DOZWOLONE: readonly string[] = Object.freeze([
  'no-referrer',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
]);

/** Każdy token z allowlisty (lista zapasowa dozwolona); `unsafe-url`, nieznane, puste = zly. */
export function ocenReferrer(v: string | null): StanNaglowka {
  if (v === null) return 'brak';
  if (za_dluga(v)) return 'zly';
  return v.split(',').every((t) => REFERRER_DOZWOLONE.includes(t.trim().toLowerCase()))
    ? 'ok'
    : 'zly';
}

// ---------- Permissions-Policy ----------
const PP_NAZWA = /^[a-z][a-z0-9-]*$/;
const PP_POCHODZENIE = /^"[^"\\\s]*"$/;

function ppElementListy(t: string): boolean {
  return t === 'self' || t === '*' || t === 'src' || PP_POCHODZENIE.test(t);
}

/**
 * Słownik structured fields: `nazwa=()`, `nazwa=(self "https://x")`, `nazwa=*`, `nazwa=self`.
 * Każdy wpis musi pasować; parametry (`;report-to=…`) i inny zapis = zly.
 */
export function ocenPermissionsPolicy(v: string | null): StanNaglowka {
  if (v === null) return 'brak';
  if (za_dluga(v)) return 'zly';
  for (const surowy of v.split(',')) {
    const wpis = surowy.trim();
    const eq = wpis.indexOf('=');
    if (eq === -1) return 'zly';
    const nazwa = wpis.slice(0, eq);
    const wart = wpis.slice(eq + 1);
    if (!PP_NAZWA.test(nazwa)) return 'zly';
    if (wart === '*' || wart === 'self') continue;
    if (!wart.startsWith('(') || !wart.endsWith(')')) return 'zly';
    const elementy = wart.slice(1, -1).trim().split(/\s+/).filter(Boolean);
    if (!elementy.every(ppElementListy)) return 'zly';
  }
  return 'ok';
}

// ---------- Ochrona przed ramkami ----------
// Bez symboli wieloznacznych: `https://*.com`, `*.co.uk` = cała domena najwyższego poziomu;
// listy sufiksów publicznych nie mamy, więc każde `*.` = zly (fail-closed, r2 B2).
const FA_ZRODLO = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?(?:\/[^\s;,]*)?$/i;

/** `frame-ancestors`: `'none'` samo, `'self'`, adresy https bez gołej gwiazdki i bez schematu samego. */
function ocenFrameAncestors(zrodla: string[]): boolean {
  if (zrodla.length === 0) return false;
  const lc = zrodla.map((z) => z.toLowerCase());
  if (lc.includes("'none'")) return lc.length === 1;
  return lc.every((z) => z === "'self'" || FA_ZRODLO.test(z));
}

/**
 * CSP `frame-ancestors` ma pierwszeństwo przed X-Frame-Options (przeglądarki ignorują XFO,
 * gdy jest frame-ancestors). XFO: tylko DENY albo SAMEORIGIN (ALLOW-FROM przestarzałe = zly).
 */
export function ocenOchroneRamek(xfo: string | null, csp: string | null): StanNaglowka {
  if (csp !== null && !za_dluga(csp)) {
    // frame-ancestors oceniamy nawet z polityki z nieznaną dyrektywą — liczy się ta jedna.
    const fa: string[][] = [];
    for (const p of csp.split(',')) {
      for (const surowa of p.split(';')) {
        const tokeny = surowa.trim().split(/\s+/).filter(Boolean);
        if (tokeny[0]?.toLowerCase() === 'frame-ancestors') {
          fa.push(tokeny.slice(1));
          break;
        }
      }
    }
    if (fa.length > 0) return fa.every(ocenFrameAncestors) ? 'ok' : 'zly';
  } else if (csp !== null) return 'zly';
  if (xfo === null) return 'brak';
  if (za_dluga(xfo)) return 'zly';
  const t = xfo.split(',').map((x) => x.trim().toLowerCase());
  return t.every((x) => x === t[0]) && (t[0] === 'deny' || t[0] === 'sameorigin') ? 'ok' : 'zly';
}

// ---------- Przekierowanie http → https ----------
const STATUSY_PRZEKIEROWANIA = new Set([301, 302, 303, 307, 308]);

const bezWww = (h: string) => (h.startsWith('www.') ? h.slice(4) : h);

/**
 * Pierwsza odpowiedź na adres `http://`: przekierowanie (3xx) na `https:` tego samego hosta
 * (dopuszczalny tylko dodatek/brak `www.`). Bez przekierowania = brak; inne przekierowanie = zly.
 */
export function ocenPrzekierowanie(
  status: number,
  location: string | null,
  httpUrl: string,
): StanNaglowka {
  if (!STATUSY_PRZEKIEROWANIA.has(status)) return status >= 300 && status < 400 ? 'zly' : 'brak';
  if (location === null || za_dluga(location)) return 'zly';
  let cel: URL;
  let zrodlo: URL;
  try {
    zrodlo = new URL(httpUrl);
    cel = new URL(location.trim(), zrodlo);
  } catch {
    return 'zly';
  }
  if (cel.protocol !== 'https:' || cel.username || cel.password) return 'zly';
  if (cel.port !== '' && cel.port !== '443') return 'zly';
  return bezWww(cel.hostname) === bezWww(zrodlo.hostname) ? 'ok' : 'zly';
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Adres `http://` odpowiadający adresowi audytu (port domyślny, ta sama ścieżka). */
export function adresHttp(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    u.protocol = 'http:';
    u.port = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Jedno dodatkowe żądanie `http://…` przez bramkę publicUrl (A1–A7), bez podążania za
 * przekierowaniem, łącznie najwyżej `budzetMs` (DNS + żądanie). Nigdy nie rzuca:
 * błąd, odmowa bramki albo przekroczony budżet = `nie_zmierzono`.
 */
export async function sprawdzPrzekierowanieHttps(
  url: string,
  own: OwnHostList,
  f: FetchLike,
  init: RequestInit = {},
  budzetMs = HTTPS_PROBE_BUDGET_MS,
): Promise<StanNaglowka> {
  const httpUrl = adresHttp(url);
  if (!httpUrl) return 'nie_zmierzono';
  const signal = AbortSignal.timeout(budzetMs);
  let zegar: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<StanNaglowka>((res) => {
    zegar = setTimeout(() => res('nie_zmierzono'), budzetMs);
  });
  const praca = (async (): Promise<StanNaglowka> => {
    await assertPublicUrl(httpUrl, f, own);
    if (signal.aborted) return 'nie_zmierzono';
    const res = await f(httpUrl, { ...init, redirect: 'manual', signal });
    const stan = ocenPrzekierowanie(res.status, res.headers.get('location'), httpUrl);
    res.body?.cancel().catch(() => {});
    return stan;
  })().catch((): StanNaglowka => 'nie_zmierzono');
  try {
    return await Promise.race([praca, limit]);
  } finally {
    clearTimeout(zegar);
  }
}

/** Pełna ocena 7 pozycji z nagłówków odpowiedzi HTML i stanu przekierowania. */
export function ocenNaglowki(
  h: Headers,
  koncowyUrl: string,
  przekierowanie: StanNaglowka,
): NaglowkiBezpieczenstwa {
  let https = false;
  try {
    https = new URL(koncowyUrl).protocol === 'https:';
  } catch {
    https = false;
  }
  const csp = wartosc(h, 'content-security-policy');
  const wynik: Record<PozycjaNaglowka, StanNaglowka> = {
    hsts: ocenHsts(wartosc(h, 'strict-transport-security'), https),
    csp: ocenCsp(csp),
    x_content_type_options: ocenXcto(wartosc(h, 'x-content-type-options')),
    referrer_policy: ocenReferrer(wartosc(h, 'referrer-policy')),
    permissions_policy: ocenPermissionsPolicy(wartosc(h, 'permissions-policy')),
    ochrona_ramek: ocenOchroneRamek(wartosc(h, 'x-frame-options'), csp),
    przekierowanie_https: przekierowanie,
  };
  return {
    ...wynik,
    problemy: POZYCJE_NAGLOWKOW.filter((p) => wynik[p] === 'brak' || wynik[p] === 'zly'),
  };
}
