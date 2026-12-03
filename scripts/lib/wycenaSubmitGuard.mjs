// MIX-2554: strażnik trybu końcowej wysyłki lejka `wycena` (scripts/e2e-cta-prod.mjs --wyslij-testowo).
// Fail-closed: wysyłka, prawdziwy Turnstile i nagłówki Cloudflare Access WYŁĄCZNIE dla aliasu Preview
// gałęzi dev (dokładne porównanie hosta, https, port domyślny). Produkcja, hashowe adresy *.pages.dev,
// localhost i każdy inny host = brak trybu. Czyste funkcje, bez sieci (testy: tests/scripts/).

/** Jedyny host trybu wysyłki (Preview ma testowy sekret Turnstile, MIX-1934). */
export const TEST_SUBMIT_HOST = 'dev.mixturemarketing-stona.pages.dev';
export const TEST_SUBMIT_ORIGIN = `https://${TEST_SUBMIT_HOST}`;

/** POST-y przepuszczane w trybie wysyłki (tylko na TEST_SUBMIT_ORIGIN). */
export const SUBMIT_POST_PATHS = Object.freeze([
  '/api/estimation/public-quote',
  '/api/estimation/public-preview',
]);
export const QUOTE_PATH = '/api/estimation/public-quote';

const TURNSTILE_HOST = 'challenges.cloudflare.com';

function parse(u) {
  try {
    return new URL(u);
  } catch {
    return null;
  }
}

/** Adres bazowy to dokładnie alias dev (https, bez portu, bez danych logowania). */
export function isTestBase(base) {
  const u = parse(base);
  return !!u && u.origin === TEST_SUBMIT_ORIGIN && !u.username && !u.password;
}

/** POST z sesji wysyłki: tylko allowlista ścieżek na aliasie dev (bez zapytania i fragmentu). */
export function isAllowedSubmitPost(url, base) {
  if (!isTestBase(base)) return false;
  const u = parse(url);
  if (!u || u.origin !== TEST_SUBMIT_ORIGIN || u.search) return false;
  return SUBMIT_POST_PATHS.includes(u.pathname);
}

/** Prawdziwy Turnstile (challenges.cloudflare.com, https) tylko w sesji wysyłki na aliasie dev. */
export function isTurnstileAllowed(url, base, realSubmit) {
  if (realSubmit !== true || !isTestBase(base)) return false;
  const u = parse(url);
  return !!u && u.protocol === 'https:' && u.hostname === TURNSTILE_HOST;
}

/** Nagłówki Access z env — tylko gdy baza to alias dev i oba pola niepuste; inaczej null. */
export function accessHeadersFromEnv(base, env) {
  if (!isTestBase(base)) return null;
  const id = String(env?.CF_ACCESS_CLIENT_ID ?? '').trim();
  const secret = String(env?.CF_ACCESS_CLIENT_SECRET ?? '').trim();
  if (!id || !secret) return null;
  return { 'cf-access-client-id': id, 'cf-access-client-secret': secret };
}

/** Nagłówki dla danego żądania: Access dokładany wyłącznie do żądań na alias dev. */
export function headersFor(url, reqHeaders, access) {
  if (!access) return null;
  const u = parse(url);
  if (!u || u.origin !== TEST_SUBMIT_ORIGIN) return null;
  return { ...reqHeaders, ...access };
}

// ---- MIX-2554 r2 (R2-2): która prośba jest wysyłką leada.
// Kod strony (components/features/calculator → functions/api/estimation/public-quote.ts): po
// „Wyślij i umów rozmowę” lead to POST /api/estimation/public-quote na naszym hoście; na Preview
// odpowiedź 200 z nagłówkiem X-MM-Turnstile-Test: 1 (MIX-1934). public-preview = widełki na żywo,
// nie wysyłka. RPC kalendarza Google (osadzony BookingEmbed: calendar-pa.clients6.google.com,
// calendar.google.com) to strona trzecia: dozwolona w ocenie (nie ostrzeżenie), ale NIE wysyłka.

export const CALENDAR_HOSTS = Object.freeze([
  'calendar-pa.clients6.google.com',
  'calendar.google.com',
]);

/** POST do kalendarza Google (https, dokładny host z listy). */
export function isCalendarRpc(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && CALENDAR_HOSTS.includes(u.hostname);
}

/** Klasa żądania nie-GET: 'submission' | 'preview' | 'calendar' | 'other'. */
export function classifyPost(url, base) {
  const u = parse(url);
  if (!u) return 'other';
  if (isTestBase(base) && u.origin === TEST_SUBMIT_ORIGIN && !u.search) {
    if (u.pathname === QUOTE_PATH) return 'submission';
    if (u.pathname === '/api/estimation/public-preview') return 'preview';
  }
  if (isCalendarRpc(url)) return 'calendar';
  return 'other';
}

/**
 * Ocena wysyłki leada z zapisu żądań nie-GET sesji.
 * @param {{method:string,url:string,status?:number|null,testHeader?:string|null}[]} posts
 * @returns {{ok:boolean, reason:string, submission:{method:string,url:string,status?:number|null,testHeader?:string|null}|null, calendar:number, other:string[]}}
 */
export function evaluateSubmission(posts, base) {
  const list = Array.isArray(posts) ? posts : [];
  let calendar = 0;
  const other = [];
  const subs = [];
  for (const p of list) {
    if (String(p?.method).toUpperCase() !== 'POST') continue;
    const k = classifyPost(p.url, base);
    if (k === 'submission') subs.push(p);
    else if (k === 'calendar') calendar++;
    else if (k === 'other') other.push(String(p.url).slice(0, 140));
  }
  const good = subs.find((p) => p.status === 200 && p.testHeader === '1');
  const cal = calendar ? ` (kalendarz Google, nie wysyłka: ${calendar})` : '';
  if (good)
    return {
      ok: true,
      reason: `POST ${QUOTE_PATH} 200, X-MM-Turnstile-Test: 1${cal}`,
      submission: good,
      calendar,
      other,
    };
  if (subs.length) {
    const s = subs[subs.length - 1];
    return {
      ok: false,
      reason: `POST ${QUOTE_PATH}: HTTP ${s.status ?? 'brak'}, X-MM-Turnstile-Test=${s.testHeader ?? 'brak'}`,
      submission: s,
      calendar,
      other,
    };
  }
  return { ok: false, reason: `brak POST ${QUOTE_PATH}${cal}`, submission: null, calendar, other };
}
