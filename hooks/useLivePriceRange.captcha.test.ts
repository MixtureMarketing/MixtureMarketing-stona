// MIX-2405 (bliźniak z werdyktu MIX-1864, V2): status 'captcha' paska widełek tylko dla błędów
// Turnstile (TURNSTILE_*). Blokada podglądu w trakcie wysyłki (PREVIEW_BLOCKED_BY_SUBMIT) i inne
// wyjątki zostają zwykłym 'error', bez komunikatu o zabezpieczeniu.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLivePriceRange } from './useLivePriceRange';
import { PREVIEW_BLOCKED_BY_SUBMIT, TURNSTILE_EMPTY_TOKEN } from './usePublicCalculator';

const requestPricePreview = vi.fn();
vi.mock('../services/pricePreviewService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/pricePreviewService')>()),
  requestPricePreview: (...a: unknown[]) => requestPricePreview(...a),
}));

const run = async (getCaptchaToken: () => Promise<string>) => {
  const { result } = renderHook(() =>
    useLivePriceRange({ enabled: true, answers: { project_goal: 'sklep' }, getCaptchaToken }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  return result.current;
};

describe('useLivePriceRange: błąd tokenu a status paska (MIX-2405)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    requestPricePreview.mockReset();
    requestPricePreview.mockResolvedValue({ ok: true, priceRange: { min: 8000, max: 15000 } });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    'TURNSTILE_TIMEOUT',
    'TURNSTILE_NOT_READY',
    'TURNSTILE_SCRIPT_ERROR',
    TURNSTILE_EMPTY_TOKEN,
  ])('%s: status captcha, bez zapytania do serwera, bez ceny', async (code) => {
    const s = await run(() => Promise.reject(new Error(code)));
    expect(s.status).toBe('captcha');
    expect(s.priceRange).toBeNull();
    expect(requestPricePreview).not.toHaveBeenCalled();
  });

  it('bliźniak: PREVIEW_BLOCKED_BY_SUBMIT (wysyłka w toku) = error, nie captcha', async () => {
    const s = await run(() => Promise.reject(new Error(PREVIEW_BLOCKED_BY_SUBMIT)));
    expect(s.status).toBe('error');
    expect(requestPricePreview).not.toHaveBeenCalled();
  });

  it.each([
    ['nazwa z TURNSTILE_ w środku', () => Promise.reject(new Error('X_TURNSTILE_TIMEOUT'))],
    ['sam tekst zamiast Error', () => Promise.reject('TURNSTILE_TIMEOUT')],
    ['małe litery', () => Promise.reject(new Error('turnstile_timeout'))],
  ])('bliźniak: %s = error, nie captcha', async (_n, impl) => {
    const s = await run(impl as () => Promise<string>);
    expect(s.status).toBe('error');
  });

  it('bliźniak: dobry token = cena z serwera (status ok)', async () => {
    const s = await run(() => Promise.resolve('dobry-token'));
    expect(requestPricePreview).toHaveBeenCalledTimes(1);
    expect(s.status).toBe('ok');
    expect(s.priceRange).toEqual({ min: 8000, max: 15000 });
  });
});
