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
