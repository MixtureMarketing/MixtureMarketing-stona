// MIX-2843: pasek „Liczę…” od kroku 2 do wysyłki. Przyczyna: przed pierwszą odpowiedzią podglądu
// każda zmiana odpowiedzi (po zwłoce 400 ms) zamawiała NOWY token Turnstile, a tokeny idą po kolei
// (tokenChain w usePublicCalculator). Anulowane zapytania nie zwalniały kolejki, więc ostatnie
// czekało na wszystkie zbędne tokeny (n zmian × czas tokenu). Tu: kolejka tokenów jak w
// usePublicCalculator, token 2 s, szybkie przejście (zmiana co 700 ms) i limit „Liczę…”.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLivePriceRange } from './useLivePriceRange';
import { LIVE_PRICE_STALL_MS } from '../components/features/calculator/livePrice';

const requestPricePreview = vi.fn();
vi.mock('../services/pricePreviewService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/pricePreviewService')>()),
  requestPricePreview: (...a: unknown[]) => requestPricePreview(...a),
}));

const TOKEN_MS = 2000;

/** Kolejka tokenów jak `nextToken` w usePublicCalculator: każde pobranie trwa TOKEN_MS, po kolei. */
const serialTokens = () => {
  let chain: Promise<unknown> = Promise.resolve();
  let n = 0;
  const fn = vi.fn((): Promise<string> => {
    const run = () =>
      new Promise<string>((resolve) => setTimeout(() => resolve(`t${++n}`), TOKEN_MS));
    const p = chain.then(run, run);
    chain = p.catch(() => undefined);
    return p;
  });
  return fn;
};

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe('useLivePriceRange: szybkie przejście i limit „Liczę…” (MIX-2843)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    requestPricePreview.mockReset();
    requestPricePreview.mockResolvedValue({
      ok: true,
      priceRange: { min: 8000, max: 15000 },
      previewToken: 'pt',
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('6 zmian co 700 ms przed pierwszą odpowiedzią: jeden token, cena ≤ 3 s po ostatniej zmianie', async () => {
    const getCaptchaToken = serialTokens();
    const { result, rerender } = renderHook(
      ({ a }) => useLivePriceRange({ enabled: true, answers: { q: a }, getCaptchaToken }),
      { initialProps: { a: 'v0' } },
    );
    for (let i = 1; i <= 5; i++) {
      await tick(700);
      rerender({ a: `v${i}` });
    }
    await tick(3000);
    expect(result.current.status).toBe('ok');
    expect(getCaptchaToken).toHaveBeenCalledTimes(1);
    expect(requestPricePreview).toHaveBeenCalledTimes(1);
    // Zapytanie niesie ostatnie odpowiedzi i jedyny token.
    expect(requestPricePreview.mock.calls[0][0]).toEqual({
      answers: { q: 'v5' },
      captcha_token: 't1',
    });
  });

  it('token zamówiony przez anulowane zapytanie nie przepada: następne go używa', async () => {
    const getCaptchaToken = serialTokens();
    const { result, rerender } = renderHook(
      ({ a }) => useLivePriceRange({ enabled: true, answers: { q: a }, getCaptchaToken }),
      { initialProps: { a: 'v0' } },
    );
    await tick(1000); // zwłoka minęła, token v0 w drodze
    rerender({ a: 'v1' });
    await tick(TOKEN_MS + 1500);
    expect(result.current.status).toBe('ok');
    expect(getCaptchaToken).toHaveBeenCalledTimes(1);
    expect(requestPricePreview.mock.calls.map((c) => c[0].captcha_token)).toEqual(['t1']);
  });

  it(`„Liczę…” najwyżej ${LIVE_PRICE_STALL_MS} ms: token nie przychodzi = komunikat błędu`, async () => {
    const never = vi.fn(() => new Promise<string>(() => undefined));
    const { result } = renderHook(() =>
      useLivePriceRange({ enabled: true, answers: { q: 'v0' }, getCaptchaToken: never }),
    );
    await tick(500);
    expect(result.current.status).toBe('loading');
    await tick(LIVE_PRICE_STALL_MS - 500 - 50);
    expect(result.current.status).toBe('loading');
    await tick(500);
    expect(result.current.status).toBe('error');
    expect(result.current.priceRange).toBeNull();
  });

  it('limit liczy się od pierwszego „Liczę…”, nie od każdej zmiany odpowiedzi', async () => {
    const never = vi.fn(() => new Promise<string>(() => undefined));
    const { result, rerender } = renderHook(
      ({ a }) => useLivePriceRange({ enabled: true, answers: { q: a }, getCaptchaToken: never }),
      { initialProps: { a: 'v0' } },
    );
    // Zmiana co 1000 ms przez cały czas; próbki stanu co 100 ms.
    let firstError = -1;
    for (let t = 100; t <= LIVE_PRICE_STALL_MS + 2000; t += 100) {
      await tick(100);
      if (t % 1000 === 0) rerender({ a: `v${t}` });
      if (firstError < 0 && result.current.status === 'error') firstError = t;
    }
    // Pierwsze „Liczę…” po zwłoce 400 ms, komunikat najpóźniej limit później (+ krok próbki).
    expect(firstError).toBeGreaterThan(0);
    expect(firstError).toBeLessThanOrEqual(400 + LIVE_PRICE_STALL_MS + 100);
  });

  it('odpowiedź po limicie dalej pokazuje cenę', async () => {
    let release: (t: string) => void = () => undefined;
    const slow = vi.fn(() => new Promise<string>((r) => (release = r)));
    const { result } = renderHook(() =>
      useLivePriceRange({ enabled: true, answers: { q: 'v0' }, getCaptchaToken: slow }),
    );
    await tick(LIVE_PRICE_STALL_MS + 500);
    expect(result.current.status).toBe('error');
    release('t1');
    await tick(100);
    expect(result.current.status).toBe('ok');
    expect(result.current.priceRange).toEqual({ min: 8000, max: 15000 });
  });
});
