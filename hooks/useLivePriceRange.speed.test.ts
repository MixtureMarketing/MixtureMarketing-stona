// MIX-1466: widełki po zmianie odpowiedzi w ≤ 1 s (≤ 2 s każda). Pomiar na Preview (109e818):
// serwer odpowiada w 0,2–0,4 s, a czas idzie na token Turnstile (~1,5–1,8 s od wejścia w
// „Liczę…”) i na przerwane zapytanie z tokenem Turnstile (drugi Turnstile, „Liczę…” 4,7–4,9 s).
// Tu: Turnstile 1500 ms (po kolei, jak tokenChain w usePublicCalculator), serwer 300 ms.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLivePriceRange } from './useLivePriceRange';

const requestPricePreview = vi.fn();
vi.mock('../services/pricePreviewService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/pricePreviewService')>()),
  requestPricePreview: (...a: unknown[]) => requestPricePreview(...a),
}));

const TOKEN_MS = 1500;
const SERVER_MS = 300;

/** Kolejka tokenów jak `nextToken` w usePublicCalculator; `fail` = pierwsze n pobrań z błędem. */
const serialTokens = (fail = 0) => {
  let chain: Promise<unknown> = Promise.resolve();
  let n = 0;
  return vi.fn((): Promise<string> => {
    const run = () =>
      new Promise<string>((resolve, reject) =>
        setTimeout(() => {
          n += 1;
          if (n <= fail) reject(new Error('TURNSTILE_TIMEOUT'));
          else resolve(`t${n}`);
        }, TOKEN_MS),
      );
    const p = chain.then(run, run);
    chain = p.catch(() => undefined);
    return p;
  });
};

/** Serwer: odpowiedź po SERVER_MS; przerwanie sygnałem = błąd jak w fetch. */
const server = () =>
  requestPricePreview.mockImplementation(
    (payload: Record<string, unknown>, signal?: AbortSignal) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(
          () =>
            resolve({
              ok: true,
              priceRange: { min: 1000, max: 2000 },
              previewToken: 'captcha_token' in payload ? 'pt' : undefined,
            }),
          SERVER_MS,
        );
        signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new DOMException('aborted', 'AbortError'));
        });
      }),
  );

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** Ile ms od teraz do statusu ok (krok 50 ms, najwyżej `max`). */
async function msToPrice(result: { current: { status: string } }, max = 6000): Promise<number> {
  for (let t = 0; t <= max; t += 50) {
    if (result.current.status === 'ok') return t;
    await tick(50);
  }
  return Infinity;
}

type P = { a?: string; warm?: boolean; enabled?: boolean };

const setup = (getCaptchaToken: () => Promise<string>, initial: P) =>
  renderHook(
    ({ a, warm = false, enabled = true }: P) =>
      useLivePriceRange({
        enabled,
        answers: a === undefined ? {} : { q: a },
        getCaptchaToken,
        warm,
      }),
    { initialProps: initial },
  );

describe('useLivePriceRange: czas widełek po zmianie odpowiedzi (MIX-1466)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    requestPricePreview.mockReset();
    server();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('token Turnstile z góry od pierwszej interakcji: pierwsza zmiana daje widełki w ≤ 1 s', async () => {
    const getCaptchaToken = serialTokens();
    const { result, rerender } = setup(getCaptchaToken, { warm: false });
    await tick(500);
    rerender({ warm: true }); // dotknięcie kalkulatora, jeszcze bez odpowiedzi
    await tick(3000); // czytanie pytania
    expect(requestPricePreview).not.toHaveBeenCalled(); // zamówienie tokenu nic nie wysyła
    rerender({ warm: true, a: 'v1' });
    expect(await msToPrice(result)).toBeLessThanOrEqual(1000);
    expect(getCaptchaToken).toHaveBeenCalledTimes(1);
  });

  it('zmiana w trakcie zapytania z Turnstile: bez drugiego Turnstile, widełki w ≤ 2 s', async () => {
    const getCaptchaToken = serialTokens();
    const { result, rerender } = setup(getCaptchaToken, { a: 'v1' });
    // Bez interakcji wcześniej: token zamówiony od razu przy zmianie, gotowy po 1500 ms,
    // zapytanie v1 w drodze 1500–1800 ms.
    await tick(1600);
    rerender({ a: 'v2' });
    const t2 = await msToPrice(result);
    expect(t2).toBeLessThanOrEqual(2000);
    expect(result.current.priceRange).toEqual({ min: 1000, max: 2000 });
    expect(getCaptchaToken).toHaveBeenCalledTimes(1);
    const payloads = requestPricePreview.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(payloads).toEqual([
      { answers: { q: 'v1' }, captcha_token: 't1' },
      { answers: { q: 'v2' }, preview_token: 'pt' },
    ]);
    // Zapytanie v1 nie zostało przerwane (sygnał), ale jego spóźniona cena nie trafia do pamięci
    // (MIX-1412): powrót do v1 pyta serwer z tokenem podglądu, bez Turnstile.
    expect((requestPricePreview.mock.calls[0][1] as AbortSignal).aborted).toBe(false);
    rerender({ a: 'v1' });
    await tick(2000);
    expect(requestPricePreview).toHaveBeenCalledTimes(3);
    expect(requestPricePreview.mock.calls[2][0]).toEqual({
      answers: { q: 'v1' },
      preview_token: 'pt',
    });
    expect(getCaptchaToken).toHaveBeenCalledTimes(1);
  });

  it('bez interakcji: token zamawiany przy zmianie, nie po zwłoce (≤ 1,9 s zamiast 2,2 s)', async () => {
    const getCaptchaToken = serialTokens();
    const { result } = setup(getCaptchaToken, { a: 'v1' });
    expect(await msToPrice(result)).toBeLessThanOrEqual(TOKEN_MS + SERVER_MS + 100);
  });

  it('szybkie przejście (zmiana co 600 ms) po interakcji: 1 Turnstile, każda cena ≤ 2 s', async () => {
    const getCaptchaToken = serialTokens();
    const { result, rerender } = setup(getCaptchaToken, { warm: true });
    await tick(2000);
    for (let i = 1; i <= 5; i++) {
      rerender({ warm: true, a: `v${i}` });
      await tick(600);
    }
    expect(await msToPrice(result)).toBeLessThanOrEqual(2000 - 600);
    expect(getCaptchaToken).toHaveBeenCalledTimes(1);
    const payloads = requestPricePreview.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(payloads.filter((p) => 'captcha_token' in p)).toHaveLength(1);
    expect(payloads.at(-1)).toEqual({ answers: { q: 'v5' }, preview_token: 'pt' });
  });

  it('nieudany token z góry nie zostaje: zmiana zamawia nowy i pokazuje cenę', async () => {
    const getCaptchaToken = serialTokens(1);
    const { result, rerender } = setup(getCaptchaToken, { warm: true });
    await tick(2000); // token z góry: błąd, bez komunikatu
    expect(result.current.status).toBe('idle');
    rerender({ warm: true, a: 'v1' });
    expect(await msToPrice(result)).toBeLessThanOrEqual(TOKEN_MS + SERVER_MS + 100);
    expect(getCaptchaToken).toHaveBeenCalledTimes(2);
  });

  it('wyłączenie paska (ekran wyniku) przerywa zapytanie z Turnstile w drodze', async () => {
    const getCaptchaToken = serialTokens();
    const { rerender } = setup(getCaptchaToken, { a: 'v1' });
    await tick(1600); // zapytanie v1 z Turnstile w drodze
    const signal = requestPricePreview.mock.calls[0][1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    rerender({ a: 'v1', enabled: false });
    expect(signal.aborted).toBe(true);
  });

  it('wyłączony przełącznik: interakcja i odpowiedzi nie zamawiają tokenu ani zapytań', async () => {
    const getCaptchaToken = serialTokens();
    const { rerender } = setup(getCaptchaToken, { warm: true, enabled: false });
    rerender({ warm: true, enabled: false, a: 'v1' });
    await tick(5000);
    expect(getCaptchaToken).not.toHaveBeenCalled();
    expect(requestPricePreview).not.toHaveBeenCalled();
  });
});
