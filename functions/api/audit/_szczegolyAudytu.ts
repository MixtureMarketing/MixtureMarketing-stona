/**
 * Podział wyniku audytu na żywo (MIX-2447, Z2, decyzja P1 = C): `run_audit` oddaje przeglądarce
 * tylko wynik ogólny i identyfikator audytu; szczegóły (kategorie, poprawki, nagłówki
 * bezpieczeństwa, treść strony) leżą w KV `CACHE` 24 h pod kluczem z identyfikatora i wydaje je
 * dopiero `capture-lead` po poprawnym e-mailu i Turnstile. Bez handlerów → nie tworzy trasy.
 *
 * Identyfikator: 32 bajty z crypto.getRandomValues (256 bitów) zapisane jako 64 znaki hex.
 * Nie wynika z adresu strony ani z czasu, więc nie da się go zgadnąć ani policzyć z adresu
 * (klucz cache wyniku `v9_live_<sha256(url)>` jest przewidywalny i dlatego NIE jest
 * identyfikatorem). Każde wywołanie `run_audit` (także trafienie w cache) dostaje nowy.
 */
import { kvGetJson, kvPut } from '../_shared/kv';

/** Prefiks kluczy szczegółów w KV; inny niż prefiks cache wyniku (AUDIT_CACHE_PREFIX). */
export const SZCZEGOLY_PREFIX = 'audyt:szczegoly:';
/** Czas życia szczegółów w KV (sekundy): 24 h (P2: adres strony bez e-maila trzymamy 24 h). */
export const SZCZEGOLY_TTL_S = 86_400;
/** Liczba losowych bajtów identyfikatora (≥ 16 = 128 bitów; tu 256 bitów). */
export const ID_AUDYTU_BAJTY = 32;
/** Dokładny kształt identyfikatora: 64 znaki hex, małe litery (allowlista). */
export const ID_AUDYTU_RE = /^[0-9a-f]{64}$/;

/** Nowy, nieprzewidywalny identyfikator audytu (256 bitów z CSPRNG). */
export function nowyIdAudytu(): string {
  const b = new Uint8Array(ID_AUDYTU_BAJTY);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Identyfikator w dokładnym kształcie z `nowyIdAudytu`; wszystko inne = false. */
export function poprawnyIdAudytu(v: unknown): v is string {
  return typeof v === 'string' && ID_AUDYTU_RE.test(v);
}

/**
 * R2 (MIX-2447, zasada ukrytej funkcji): podział wyniku działa WYŁĄCZNIE przy zmiennej Pages
 * `AUDIT_NA_ZYWO` równej dokładnie „1” (Preview). Brak albo inna wartość (produkcja dziś) =
 * zachowanie sprzed Z2: run_audit oddaje pełny wynik, capture-lead dawny przepływ z PDF.
 */
export const audytNaZywoWlaczony = (env: { AUDIT_NA_ZYWO?: string }): boolean =>
  env.AUDIT_NA_ZYWO === '1';

export const kluczSzczegolow = (id: string) => `${SZCZEGOLY_PREFIX}${id}`;

/**
 * Wynik ogólny (E3a) z pełnego wyniku — allowlista pól, nie lista wykluczeń: nowe pole
 * szczegółów dodane kiedyś w `calculateScore` nie wycieknie do przeglądarki samo.
 * url (adres zmierzony), generated_at (data pomiaru, T8), total_score (jedna liczba),
 * partial/unavailable (T10: która część pomiaru się nie udała).
 */
export function wynikOgolny(pelny: unknown): {
  client: {
    url?: string;
    generated_at?: string;
    total_score: number | null;
    partial?: true;
    unavailable?: string[];
  };
} {
  const c =
    pelny && typeof pelny === 'object' && 'client' in pelny
      ? ((pelny as { client: unknown }).client as Record<string, unknown> | null)
      : null;
  const src = c && typeof c === 'object' ? c : {};
  const out: ReturnType<typeof wynikOgolny>['client'] = {
    total_score:
      typeof src.total_score === 'number' && Number.isFinite(src.total_score)
        ? src.total_score
        : null,
  };
  if (typeof src.url === 'string') out.url = src.url;
  if (typeof src.generated_at === 'string') out.generated_at = src.generated_at;
  if (src.partial === true) out.partial = true;
  if (Array.isArray(src.unavailable)) {
    out.unavailable = src.unavailable.filter(
      (s): s is string => s === 'scrape' || s === 'reputation',
    );
  }
  return { client: out };
}

/** Zapis pełnego wyniku pod identyfikatorem (24 h). false = błąd KV (fail-open jak kvPut). */
export function zapiszSzczegoly(
  kv: Pick<KVNamespace, 'get' | 'put' | 'delete'> | undefined,
  id: string,
  pelny: unknown,
): Promise<boolean> {
  return kvPut(kv, kluczSzczegolow(id), JSON.stringify(pelny), {
    expirationTtl: SZCZEGOLY_TTL_S,
  });
}

/**
 * Pełny wynik spod identyfikatora albo null (zły kształt id, brak wpisu, wygasły wpis, błąd
 * KV, wpis bez obiektu `client`). Nigdy nie rzuca.
 */
export async function czytajSzczegoly(
  kv: Pick<KVNamespace, 'get' | 'put' | 'delete'> | undefined,
  id: unknown,
): Promise<{ client: Record<string, unknown> } | null> {
  if (!poprawnyIdAudytu(id)) return null;
  const v = await kvGetJson<unknown>(kv, kluczSzczegolow(id));
  if (!v || typeof v !== 'object') return null;
  const c = (v as { client?: unknown }).client;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  return v as { client: Record<string, unknown> };
}
