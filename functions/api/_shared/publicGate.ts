// Jedna bramka dla publicznych endpointów audytu (MIX-1324).
// Kolejność: Turnstile → limit per IP (IPv6 liczone jako /64) → dzienny budżet globalny.
// W odróżnieniu od miękkiego limitera kalkulatora (estimation/_rateLimit, fail-open) tu
// błąd licznika = ODMOWA (fail-closed) z jedną linią powodu w logu: każde przepuszczone
// żądanie to płatne zapytania Google albo mail z domeny firmy.
// KV jest eventually consistent — równoległe żądania z różnych lokalizacji mogą minimalnie
// przekroczyć próg; twardą bramą botów jest Turnstile, liczniki ograniczają koszt.
// Bez handlerów → nie tworzy trasy.

import { clientIp, verifyTurnstile, verifyTurnstileStrict, type TurnstileExpect } from './security';
import { ipLimitKey } from './publicUrl';
import { hmacHex, hmacSecret } from './gateCounter';
import { turnstileMode } from './turnstileMode';

export interface GateStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface GateLimits {
  /** Nazwa endpointu w kluczach KV i w linii powodu (np. 'audit-run'). */
  name: string;
  ipLimit: number;
  ipWindowSec: number;
  /**
   * MIX-2500 (Z10): sól skrótu IP z wiązania środowiska `AUDIT_IP_SALT` (wartość ustawia
   * właściciel). Klucz licznika = HMAC-SHA-256(sól, IP po normalizacji), nigdy IP wprost.
   * Brak, pusta albo krótsza niż 32 znaki = odmowa 503 przed jakimkolwiek zapisem.
   */
  ipSalt: string | undefined;
  /**
   * Opcjonalny skrót IP policzony wcześniej przez wołającego (`ipSkrot` z tą samą solą), żeby
   * HMAC nie zjadał limitu czasu kroków przed PSI. Sól i tak musi być poprawna (wyżej).
   * MIX-2591 (A12, A13): przyjmowany tylko jako 64 małe znaki hex (wynik ipSkrot); każda inna
   * wartość (pusta, IP wprost, wielkie litery, 63/65 znaków, nie-string) = 503 przed zapisem.
   */
  ipHash?: string;
  /** Ile przepuszczonych żądań na dobę (UTC) łącznie, ze wszystkich IP. */
  dailyBudget: number;
  /**
   * A12 (MIX-2411): limit na host celu (ofiarę), niezależnie od IP. `key` = host już
   * znormalizowany (auditTargetHost); null = nie dało się go ustalić → odmowa 503.
   */
  targetHost?: { key: string | null; limit: number; windowSec: number };
}

/** Komunikat dla odwiedzającego przy wyczerpanym limicie na host celu (A12). */
export const HOST_LIMIT_MESSAGE =
  'Ten adres był w ostatniej godzinie sprawdzany kilka razy. Spróbuj później.';

export type GateDenial = { ok: false; status: number; reason: string; message: string };
export type GateResult = { ok: true } | GateDenial;

function deny(name: string, status: number, reason: string, message: string): GateDenial {
  // Linia powodu: jedna, bez danych osobowych (bez IP, bez e-maila).
  console.error(`[gate:${name}] odmowa ${status}: ${reason}`);
  return { ok: false, status, reason, message };
}

/** Krok 1: Turnstile. Brak tokenu, brak sekretu albo awaria weryfikacji = odmowa. */
export async function gateCaptcha(
  name: string,
  request: Request,
  token: unknown,
  secret: string | undefined,
): Promise<GateResult> {
  // MIX-1934: sekret testowy Turnstile tylko na aliasie Preview dev; gdzie indziej 503.
  const tm = turnstileMode(secret, request.url);
  if (tm.kind === 'refuse')
    return deny(name, 503, tm.reason, 'Usługa chwilowo niedostępna. Spróbuj później.');
  const ok = await verifyTurnstile(
    typeof token === 'string' ? token : '',
    secret,
    clientIp(request),
  );
  return ok ? { ok: true } : deny(name, 403, 'captcha', 'Weryfikacja captcha nieudana');
}

/**
 * Krok 1 w wersji ścisłej (MIX-2410, A17): `success` ORAZ `hostname` z allowlisty ORAZ `action`
 * równa oczekiwanej (verifyTurnstileStrict). Sekret testowy poza Preview = 503 jak w gateCaptcha;
 * na Preview w trybie testowym siteverify zwraca stały host i bez akcji (turnstileMode).
 * Każda inna odmowa = 403 z publicznym powodem `captcha` (jak gateCaptcha, kontrakt MIX-1324);
 * szczegół (token, hostname, action, odrzucony, siteverify) tylko w linii logu.
 */
export async function gateCaptchaStrict(
  name: string,
  request: Request,
  token: unknown,
  secret: string | undefined,
  expect: TurnstileExpect,
  signal?: AbortSignal,
): Promise<GateResult> {
  const tm = turnstileMode(secret, request.url);
  if (tm.kind === 'refuse')
    return deny(name, 503, tm.reason, 'Usługa chwilowo niedostępna. Spróbuj później.');
  const v = await verifyTurnstileStrict(
    token,
    secret,
    clientIp(request),
    expect,
    tm.kind === 'test' ? 'test' : 'real',
    signal,
  );
  if (v.ok) return { ok: true };
  console.error(`[gate:${name}] odmowa 403: ${v.reason}`);
  return { ok: false, status: 403, reason: 'captcha', message: 'Weryfikacja captcha nieudana' };
}

// MIX-2591: jedyna dopuszczona postać skrótu IP podanego przez wołającego (HMAC-SHA-256 hex).
const IP_HASH = /^[0-9a-f]{64}$/;

// Wartość licznika, którą sami zapisujemy: liczba dziesiętna bez znaku i zer wiodących.
const COUNTER_VALUE = /^(?:0|[1-9][0-9]{0,14})$/;

/**
 * Licznik ścisły: rzuca przy błędzie KV (wołający odmawia). Brak klucza (null) = 0; każda
 * inna wartość spoza allowlisty COUNTER_VALUE („abc”, „-3”, „5abc”, „”, „1e3”) = uszkodzony
 * licznik (MIX-1395: parseInt przepuszczał „5abc” jako 5).
 */
export async function strictBump(
  kv: GateStore,
  key: string,
  limit: number,
  ttl: number,
): Promise<boolean> {
  const raw = await kv.get(key);
  if (raw !== null && !COUNTER_VALUE.test(raw)) throw new Error('uszkodzony licznik');
  const count = raw === null ? 0 : Number(raw);
  if (count >= limit) return false;
  await kv.put(key, String(count + 1), { expirationTtl: ttl });
  return true;
}

/**
 * Krok 2: limit per IP (/64 dla IPv6), limit na host celu (A12, gdy podany) i dzienny budżet.
 * Kolejność IP → host → doba: odmowa za host nie zjada budżetu dziennego. Błąd licznika = 503.
 */
export async function gateLimits(
  kv: GateStore | undefined,
  request: Request,
  limits: GateLimits,
  now: Date = new Date(),
): Promise<GateResult> {
  const { name } = limits;
  const busy = 'Usługa chwilowo niedostępna. Spróbuj później.';
  if (!kv) return deny(name, 503, 'licznik: brak magazynu KV', busy);
  const sol = hmacSecret(limits.ipSalt);
  if (sol === null) return deny(name, 503, 'brak soli skrótu IP', busy);
  // Jeden odczyt `limits.ipHash` (W13 z werdyktu MIX-2591): sprawdzana wartość = wartość w kluczu.
  const podany: unknown = limits.ipHash;
  let skrot: string;
  if (podany === undefined) skrot = await ipSkrot(sol, clientIp(request));
  else if (typeof podany === 'string' && IP_HASH.test(podany)) skrot = podany;
  else return deny(name, 503, 'nieprawidłowy skrót IP', busy);
  const ipKey = `gate:${name}:ip:${skrot}`;
  const dayKey = `gate:${name}:day:${now.toISOString().slice(0, 10)}`;
  try {
    if (!(await strictBump(kv, ipKey, limits.ipLimit, limits.ipWindowSec))) {
      return deny(name, 429, 'limit IP', 'Limit na godzinę wyczerpany. Spróbuj później.');
    }
    const th = limits.targetHost;
    if (th) {
      if (th.key === null) throw new Error('host celu nieczytelny');
      const hostKey = `gate:${name}:host:${th.key}`;
      if (!(await strictBump(kv, hostKey, th.limit, th.windowSec))) {
        return deny(name, 429, 'limit hosta', HOST_LIMIT_MESSAGE);
      }
    }
    if (!(await strictBump(kv, dayKey, limits.dailyBudget, 2 * 86400))) {
      return deny(name, 429, 'budżet dzienny', 'Dzienny limit wyczerpany. Spróbuj jutro.');
    }
  } catch (e) {
    return deny(name, 503, `licznik: ${e instanceof Error ? e.message : String(e)}`, busy);
  }
  return { ok: true };
}

/**
 * MIX-2500 (Z10): skrót IP do kluczy KV. IP najpierw normalizowane (ipLimitKey: IPv4 bez zer
 * wiodących, `::ffff:a.b.c.d` = a.b.c.d, IPv6 = prefiks /64 w jednej postaci), potem
 * HMAC-SHA-256 z solą. Bez soli nie liczymy (wołający odmawia), żeby nie było klucza z IP.
 */
export async function ipSkrot(sol: string, ip: string): Promise<string> {
  return hmacHex(sol, 'audit-ip', ipLimitKey(ip));
}

/** Odpowiedź JSON dla odmowy (wspólny kształt endpointów audytu). */
export function denialResponse(d: GateDenial): Response {
  return new Response(JSON.stringify({ status: 'error', reason: d.reason, message: d.message }), {
    status: d.status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Dodatnia liczba całkowita z env (konfiguracja bez wdrażania kodu) albo domyślna. */
export function envInt(v: unknown, fallback: number): number {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
