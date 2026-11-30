// MIX-2410 (Z4, SPEC-MIX-1315 §2 i A17): kroki audytu na żywo PRZED PSI. Bez onRequest* → nie trasa.
//
// 1. Turnstile ściśle: `success` + `hostname` z allowlisty + `action = audit_run` (A17). Token użyty
//    drugi raz odrzuca siteverify (`success: false`) → 403. Brak oczekiwań = odmowa (fail-closed).
// 2. Łączny limit 3 s na siteverify + odczyt cache KV + DNS przez DoH + liczniki KV. Dotąd te kroki
//    szły po kolei bez wspólnego limitu (siteverify bez limitu, DoH do 3 s na zapytanie), więc
//    zawieszony siteverify trzymał żądanie bez końca. Po 3 s = odmowa 503, nie czekanie; zapytania
//    siteverify i DoH dostają sygnał przerwania, a spóźnione kroki nie liczą limitów i nie
//    uruchamiają PSI.

import { AUDIT_TURNSTILE_ACTION } from '../../../lib/audit/turnstileAction';
import { parseTurnstileExtraHosts, type TurnstileExpect } from '../_shared/security';

/** Łączny limit kroków przed PSI (budżet 60 s: 3 s tu + PSI + zapas, SPEC-MIX-1315 §2). */
export const PRE_PSI_LIMIT_MS = 3_000;

/** Jedyny host produkcji, na którym kreator audytu renderuje widget Turnstile. */
export const AUDIT_TURNSTILE_HOSTS: readonly string[] = ['mixturemarketing.pl'];

/**
 * Oczekiwania Turnstile audytu: host produkcji plus dokładne hosty Preview z env
 * `AUDIT_TURNSTILE_EXTRA_HOSTS` (lista po przecinku; wpis z `*`, schematem, portem albo ścieżką
 * pominięty — parseTurnstileExtraHosts). Produkcja: zmiennej nie ustawiać.
 */
export function auditTurnstileExpect(env: {
  AUDIT_TURNSTILE_EXTRA_HOSTS?: unknown;
}): TurnstileExpect {
  const extra = parseTurnstileExtraHosts(env.AUDIT_TURNSTILE_EXTRA_HOSTS).filter(
    (h) => !AUDIT_TURNSTILE_HOSTS.includes(h),
  );
  return { hostnames: [...AUDIT_TURNSTILE_HOSTS, ...extra], action: AUDIT_TURNSTILE_ACTION };
}

/**
 * Uruchamia `work` z sygnałem przerwania i limitem `ms`. Po limicie: sygnał przerwany (zapytania
 * z nim kończą się od razu) i wynik `onTimeout()`; późniejszy wynik albo błąd `work` jest
 * ignorowany. Zegar sprzątany po zakończeniu (bez wiszących timerów).
 */
export async function withDeadline<T>(
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
  onTimeout: () => T,
): Promise<T> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort(new DOMException(`limit ${ms} ms przed PSI`, 'TimeoutError'));
      resolve(onTimeout());
    }, ms);
  });
  // Wynik, który dojechał po przerwaniu, i tak liczy się jako przekroczenie limitu.
  const running = work(ctrl.signal).then((r) => (ctrl.signal.aborted ? onTimeout() : r));
  // Odrzucenie po przekroczeniu limitu nie może zostać nieobsłużone.
  running.catch(() => undefined);
  try {
    return await Promise.race([running, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** fetch z dodatkowym sygnałem przerwania (łączony z własnym sygnałem wywołania, np. DoH 3 s). */
export function fetchWithSignal(signal: AbortSignal): FetchLike {
  return (input, init = {}) => {
    const own = init.signal;
    const merged =
      own && typeof AbortSignal.any === 'function' ? AbortSignal.any([own, signal]) : signal;
    return fetch(input, { ...init, signal: merged });
  };
}
