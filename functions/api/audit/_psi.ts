/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Klient PageSpeed Insights audytu (MIX-2448, Z8): wydzielony z `run_audit.ts`, żeby ta sama
 * ścieżka pomiaru służyła publicznemu audytowi (`run_audit`) i dobowemu pomiarowi naszej strony
 * (`workers/wynik-mm`). Jedna kopia: ten plik. Nazwa pliku zaczyna się od `_`, więc nie tworzy
 * trasy Pages Functions. Zawiera: limity czasu źródeł, `fetchPSI` (jedno ponowienie przy
 * 429/5xx), powód odmowy (`psiErrorReason`, `psiReasonCode`) i trwały ślad w KV (`recordPsiDiag`).
 */

import { kvGetJson, kvPut } from '../_shared/kv';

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
  /** MIX-2531 (Z11): liczba wysłanych żądań PSI (1 albo 2 z ponowieniem). */
  proby?: number;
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

export async function fetchPSI(url: string, key: string, fail: PsiFail = {}): Promise<any> {
  const psiUrl =
    `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}` +
    `&key=${key}&strategy=mobile&category=PERFORMANCE&category=SEO&category=ACCESSIBILITY&category=BEST_PRACTICES`;
  // Jeden sygnał na obie próby: ponowienie nie wydłuża limitu (TIMEOUTS_MS.psi, 110 s).
  const signal = AbortSignal.timeout(TIMEOUTS_MS.psi);
  for (let attempt = 1; ; attempt++) {
    fail.proby = attempt;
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
