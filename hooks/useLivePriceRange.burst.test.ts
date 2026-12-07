// MIX-2868 (runda 2 MIX-1466): pomiar „po” na Preview (dev 1b9599d) dał ≤ 1 s tylko w 3 z 5 zmian
// każdego lejka. Rozkład: token Turnstile był już gotowy (POST 0–0,1 s po „Liczę…”), serwer
// odpowiadał w 0,25–0,4 s. Poza 1 s wypadały dwie pierwsze zmiany, bo w kroku 1 trzy odpowiedzi
// przychodzą co ~0,38 s (w obu tempach): zwłoka 400 ms łączyła je w jedno zapytanie po ostatniej,
// więc 1. zmiana czekała ~1,5 s, a 2. ~1,1 s. Tu ten sam układ zmian (ms od pierwszej:
// 0, 380, 750, 1870, 2960, z lejka „szybko 1366”), token z góry, serwer 300 ms (i 400 ms).
// Metryka jak podsumuj.mjs: zmiana, której cena nie pojawiła się przed następną zmianą, liczy się
// do ceny po tej następnej. Dodatkowo testy zabijające mutanty V1, V4, V7, V8 weryfikatora r1.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLivePriceRange } from './useLivePriceRange';

const requestPricePreview = vi.fn();
vi.mock('../services/pricePreviewService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/pricePreviewService')>()),
  requestPricePreview: (...a: unknown[]) => requestPricePreview(...a),
}));

const TOKEN_MS = 1500;
const BURST = [0, 380, 750, 1870, 2960];

/** Token Turnstile po TOKEN_MS (po kolei); `fail` = pierwsze n pobrań z błędem. */
const tokens = (fail = 0) => {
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

type Reply = { ok: boolean; status?: number };
/**
 * Serwer: widełki zależne od odpowiedzi (v3 → min 3000), żeby było widać, której zmiany cena
 * jest w pasku. `ms(payload)` = czas odpowiedzi, `reply(payload)` = wynik (domyślnie 200).
 */
const server = (
  ms: (p: Record<string, unknown>) => number,
  reply?: (p: Record<string, unknown>) => Reply,
) =>
  requestPricePreview.mockImplementation(
    (payload: Record<string, unknown>, signal?: AbortSignal) =>
      new Promise((resolve, reject) => {
        const v = Number(String((payload.answers as { q: string }).q).slice(1));
        const r = reply?.(payload) ?? { ok: true };
        const t = setTimeout(
          () =>
            resolve(
              r.ok
                ? {
                    ok: true,
                    priceRange: { min: v * 1000, max: v * 2000 },
                    previewToken: 'captcha_token' in payload ? 'pt' : undefined,
                  }
                : { ok: false, status: r.status ?? 500 },
            ),
          ms(payload),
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

type P = { a?: string; warm?: boolean };
const setup = (getCaptchaToken: () => Promise<string>, initial: P) =>
  renderHook(
    ({ a, warm = true }: P) =>
      useLivePriceRange({
        enabled: true,
        answers: a === undefined ? {} : { q: a },
        getCaptchaToken,
        warm,
      }),
    { initialProps: initial },
  );

/**
 * Zmiany v1..v5 w chwilach BURST (krok 10 ms); zwraca czas zmiana → widełki tej zmiany
 * (ostrożnie, jak podsumuj.mjs). null = cena nie pojawiła się do końca.
 */
async function burstTimes(): Promise<(number | null)[]> {
  const getCaptchaToken = tokens();
  const { result, rerender } = setup(getCaptchaToken, {});
  await tick(TOKEN_MS + 500); // dotknięcie kalkulatora i czytanie pytania: token gotowy
  const seen: (number | null)[] = BURST.map(() => null);
  let cur = -1;
  for (let t = 0; t <= BURST.at(-1)! + 3000; t += 10) {
    const next = BURST.indexOf(t);
    if (next >= 0) {
      cur = next;
      rerender({ a: `v${next + 1}` });
    }
    const s = result.current;
    if (
      cur >= 0 &&
      seen[cur] === null &&
      s.status === 'ok' &&
      s.priceRange?.min === (cur + 1) * 1000
    ) {
      seen[cur] = t - BURST[cur];
    }
    await tick(10);
  }
  expect(getCaptchaToken).toHaveBeenCalledTimes(1);
  const L: (number | null)[] = new Array(BURST.length).fill(null);
  for (let i = BURST.length - 1; i >= 0; i--) {
    if (seen[i] !== null && (i === BURST.length - 1 || seen[i]! <= BURST[i + 1] - BURST[i]))
      L[i] = seen[i];
    else if (i < BURST.length - 1 && L[i + 1] !== null) L[i] = BURST[i + 1] - BURST[i] + L[i + 1]!;
  }
  return L;
}

describe('useLivePriceRange: seria szybkich zmian na początku lejka (MIX-2868)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    requestPricePreview.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('serwer 300 ms: każda z 5 zmian ma widełki w ≤ 1 s (przed: 1. i 2. ponad 1 s)', async () => {
    server(() => 300);
    const L = await burstTimes();
    expect(
      L.every((x) => x !== null && x <= 1000),
      JSON.stringify(L),
    ).toBe(true);
  });

  it('serwer jak najwolniej na Preview (z Turnstile 400 ms, z tokenem podglądu 330 ms): ≤ 1 s w ≥ 4 z 5, ≤ 2 s w każdej', async () => {
    server((p) => ('captcha_token' in p ? 400 : 330));
    const L = await burstTimes();
    expect(
      L.filter((x) => x !== null && x <= 1000).length,
      JSON.stringify(L),
    ).toBeGreaterThanOrEqual(4);
    expect(
      L.every((x) => x !== null && x <= 2000),
      JSON.stringify(L),
    ).toBe(true);
  });

  it('pierwsze zapytanie bez zwłoki, następne po zwłoce 200 ms i odstępie 1 s', async () => {
    server(() => 300);
    const { rerender } = setup(tokens(), {});
    await tick(TOKEN_MS + 500);
    rerender({ a: 'v1' });
    await tick(0);
    expect(requestPricePreview).toHaveBeenCalledTimes(1);
    await tick(1500);
    rerender({ a: 'v2' });
    await tick(190);
    expect(requestPricePreview).toHaveBeenCalledTimes(1);
    await tick(20);
    expect(requestPricePreview).toHaveBeenCalledTimes(2);
    rerender({ a: 'v3' });
    await tick(980); // zwłoka minęła, ale od wysłania v2 nie minęła 1 s
    expect(requestPricePreview).toHaveBeenCalledTimes(2);
    await tick(30);
    expect(requestPricePreview).toHaveBeenCalledTimes(3);
  });

  it('V1: zmiany w trakcie zapytania z Turnstile: po jego odpowiedzi jedno zapytanie, bez anulowanego', async () => {
    server((p) => ('captcha_token' in p ? 1500 : 300));
    const { result, rerender } = setup(tokens(), {});
    await tick(TOKEN_MS + 500);
    rerender({ a: 'v1' }); // zapytanie z Turnstile w drodze do 1500 ms
    await tick(300);
    rerender({ a: 'v2' }); // po zwłoce czeka na token podglądu
    await tick(400);
    rerender({ a: 'v3' }); // anuluje czekające v2
    await tick(800); // odpowiedź v1 (token podglądu): rusza tylko v3
    await tick(400);
    expect(requestPricePreview).toHaveBeenCalledTimes(2);
    expect(requestPricePreview.mock.calls[1][0]).toEqual({
      answers: { q: 'v3' },
      preview_token: 'pt',
    });
    expect((requestPricePreview.mock.calls[1][1] as AbortSignal).aborted).toBe(false);
    expect(result.current.status).toBe('ok');
    expect(result.current.priceRange?.min).toBe(3000);
  });

  it('V4/V8: po nieudanym zapytaniu z Turnstile następna zmiana zamawia token od razu, nie po zwłoce', async () => {
    server(
      () => 300,
      (p) => ('captcha_token' in p ? { ok: false, status: 500 } : { ok: true }),
    );
    const getCaptchaToken = tokens();
    const { result, rerender } = setup(getCaptchaToken, {});
    await tick(TOKEN_MS + 500);
    rerender({ a: 'v1' });
    await tick(1500);
    expect(result.current.status).toBe('error');
    expect(getCaptchaToken).toHaveBeenCalledTimes(1);
    rerender({ a: 'v2' });
    await tick(10);
    expect(getCaptchaToken).toHaveBeenCalledTimes(2);
  });

  it('V7: zmiana odpowiedzi przerywa zapytanie z tokenem podglądu', async () => {
    server(() => 300);
    const { rerender } = setup(tokens(), {});
    await tick(TOKEN_MS + 500);
    rerender({ a: 'v1' });
    await tick(1500); // token podglądu jest
    rerender({ a: 'v2' });
    await tick(250); // zapytanie v2 z tokenem podglądu w drodze
    expect(requestPricePreview).toHaveBeenCalledTimes(2);
    const signal = requestPricePreview.mock.calls[1][1] as AbortSignal;
    expect(requestPricePreview.mock.calls[1][0]).toHaveProperty('preview_token', 'pt');
    expect(signal.aborted).toBe(false);
    rerender({ a: 'v3' });
    expect(signal.aborted).toBe(true);
  });
});
