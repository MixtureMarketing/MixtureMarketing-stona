// MIX-2416 (uwaga weryfikatora MIX-2405 r2, mutant V2, forma F5): wygasły token podglądu (401),
// powrót do Turnstile kończy się odmową -> pasek pokazuje komunikat o zabezpieczeniu i NIE zostawia
// starej ceny z poprzednich odpowiedzi. Bliźniak: ten sam przebieg z działającym Turnstile daje nową cenę.
// MIX-2432 (uwaga 1 weryfikatora MIX-2416, mutant W4): po odmowie znika też stara lista zakresu `scope`,
// zarówno po 401, jak i po 403 tokenu podglądu.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLivePriceRange } from './useLivePriceRange';

const requestPricePreview = vi.fn();
vi.mock('../services/pricePreviewService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/pricePreviewService')>()),
  requestPricePreview: (...a: unknown[]) => requestPricePreview(...a),
}));

const OLD = { min: 8000, max: 15000 };
const NEW = { min: 20000, max: 30000 };
const OLD_SCOPE = [{ client_name: 'Sklep internetowy', client_description: null }];
const NEW_SCOPE = [{ client_name: 'Portal', client_description: 'Konta użytkowników' }];

const tick = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const mountHook = (getCaptchaToken: () => Promise<string>) =>
  renderHook(
    (p: { answers: Record<string, unknown> }) =>
      useLivePriceRange({ enabled: true, answers: p.answers, getCaptchaToken }),
    { initialProps: { answers: { project_goal: 'sklep' } as Record<string, unknown> } },
  );

describe('useLivePriceRange: 401 tokenu podglądu i odmowa Turnstile (MIX-2416)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    requestPricePreview.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([401, 403])(
    'F5: po %i i odmowie Turnstile status captcha, stara cena i stary zakres znikają, 2 zapytania',
    async (expired) => {
      const getter = vi
        .fn<() => Promise<string>>()
        .mockResolvedValueOnce('t1')
        .mockRejectedValueOnce(new Error('TURNSTILE_TIMEOUT'));
      requestPricePreview
        .mockResolvedValueOnce({ ok: true, priceRange: OLD, previewToken: 'pv1', scope: OLD_SCOPE })
        .mockResolvedValueOnce({ ok: false, status: expired });

      const h = mountHook(getter);
      await tick(2000);
      expect(h.result.current.status).toBe('ok');
      expect(h.result.current.priceRange).toEqual(OLD);
      expect(h.result.current.scope).toEqual(OLD_SCOPE);

      h.rerender({ answers: { project_goal: 'portal' } });
      await tick(3000);

      expect(h.result.current.status).toBe('captcha');
      expect(h.result.current.priceRange).toBeNull();
      // MIX-2432: lista „Twój zakres” nie może zostać ze starej odpowiedzi.
      expect(h.result.current.scope).toBeUndefined();
      expect(requestPricePreview).toHaveBeenCalledTimes(2);
      // Drugie zapytanie szło z tokenem podglądu, nie z captcha (Turnstile pytany dopiero po 401/403).
      expect(requestPricePreview.mock.calls[1][0]).toMatchObject({ preview_token: 'pv1' });
      expect(getter).toHaveBeenCalledTimes(2);
    },
  );

  it('bliźniak: po 401 Turnstile daje token -> nowa cena, 3 zapytania', async () => {
    const getter = vi.fn<() => Promise<string>>().mockResolvedValue('t-ok');
    requestPricePreview
      .mockResolvedValueOnce({ ok: true, priceRange: OLD, previewToken: 'pv1', scope: OLD_SCOPE })
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({ ok: true, priceRange: NEW, previewToken: 'pv2', scope: NEW_SCOPE });

    const h = mountHook(getter);
    await tick(2000);
    expect(h.result.current.priceRange).toEqual(OLD);

    h.rerender({ answers: { project_goal: 'portal' } });
    await tick(3000);

    expect(h.result.current.status).toBe('ok');
    expect(h.result.current.priceRange).toEqual(NEW);
    expect(h.result.current.scope).toEqual(NEW_SCOPE);
    expect(requestPricePreview).toHaveBeenCalledTimes(3);
    expect(requestPricePreview.mock.calls[2][0]).toMatchObject({ captcha_token: 't-ok' });
    expect(getter).toHaveBeenCalledTimes(2);
  });
});
