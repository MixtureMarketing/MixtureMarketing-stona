import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { auditService, type AuditResult } from '@/services/auditService';
import {
  createTokenPrefetch,
  TOKEN_MAX_AGE_MS,
} from '@/components/features/audit/auditTokenPrefetch';

/**
 * MIX-2410 (SPEC-MIX-1315 Z4): token Turnstile audytu pobierany w tle przy wpisywaniu adresu.
 * Kryterium: od kliknięcia „Sprawdź” do wysłania żądania ≤ 0,5 s, gdy token jest gotowy
 * (zegar sztuczny). Noga negatywna: bez tokenu z tła żądanie czeka na Turnstile (2 s).
 */

const TURNSTILE_MS = 2000; // ile trwa wyzwanie Turnstile w atrapie
const CLICK_TO_REQUEST_MAX_MS = 500;

let tokenCalls = 0;
let widgetAction: unknown;

vi.mock('@/components/features/contact/TurnstileWidget', async () => {
  const R = await import('react');
  return {
    default: R.forwardRef((p: { action?: string }, ref: React.Ref<unknown>) => {
      widgetAction = p.action;
      R.useImperativeHandle(ref, () => ({
        getToken: () =>
          new Promise<string>((resolve) => {
            tokenCalls += 1;
            const n = tokenCalls;
            setTimeout(() => resolve(`tok-${n}`), TURNSTILE_MS);
          }),
        reset: () => {},
        prepare: () => {},
      }));
      return null;
    }),
  };
});
vi.mock('@/components/features/audit/steps/AuditProgress', () => ({ default: () => null }));
vi.mock('@/components/features/audit/steps/AuditDashboard', () => ({ default: () => null }));

const RESULT = { client: { url: 'https://sklep.pl', total_score: 72 } } as unknown as AuditResult;

describe('createTokenPrefetch (jednostkowo, zegar sztuczny)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const slowToken = () => {
    let n = 0;
    return vi.fn(
      () =>
        new Promise<string>((resolve) => {
          n += 1;
          const k = n;
          setTimeout(() => resolve(`t${k}`), TURNSTILE_MS);
        }),
    );
  };

  it('token gotowy z tła: take() oddaje go od razu (≤ 0,5 s), bez drugiego wyzwania', async () => {
    const get = slowToken();
    const tp = createTokenPrefetch(get);
    tp.prefetch();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    const t0 = Date.now();
    let got: string | undefined;
    void tp.take().then((t) => (got = t));
    await vi.advanceTimersByTimeAsync(0);
    expect(got).toBe('t1');
    expect(Date.now() - t0).toBeLessThanOrEqual(CLICK_TO_REQUEST_MAX_MS);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('noga negatywna: bez prefetch take() czeka na pełne wyzwanie (2 s)', async () => {
    const get = slowToken();
    const tp = createTokenPrefetch(get);
    let got: string | undefined;
    void tp.take().then((t) => (got = t));
    await vi.advanceTimersByTimeAsync(CLICK_TO_REQUEST_MAX_MS);
    expect(got).toBeUndefined();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    expect(got).toBe('t1');
  });

  it('token jednorazowy: drugi take() prosi o nowy', async () => {
    const get = slowToken();
    const tp = createTokenPrefetch(get);
    tp.prefetch();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    const a = tp.take();
    await vi.advanceTimersByTimeAsync(0);
    const b = tp.take();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    expect(await a).toBe('t1');
    expect(await b).toBe('t2');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('prefetch idempotentny (wpisywanie kolejnych liter = jedno wyzwanie)', async () => {
    const get = slowToken();
    const tp = createTokenPrefetch(get);
    tp.prefetch();
    tp.prefetch();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    tp.prefetch();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('take() w trakcie pobierania w tle czeka na ten sam token (bez drugiego wyzwania)', async () => {
    const get = slowToken();
    const tp = createTokenPrefetch(get);
    tp.prefetch();
    await vi.advanceTimersByTimeAsync(1500);
    let got: string | undefined;
    void tp.take().then((t) => (got = t));
    await vi.advanceTimersByTimeAsync(500);
    expect(got).toBe('t1');
    expect(get).toHaveBeenCalledTimes(1);
    // zużyty: kolejny take nie dostanie t1
    const next = tp.take();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    expect(await next).toBe('t2');
  });

  it('token starszy niż 240 s nie jest użyty (Turnstile: ważny 300 s)', async () => {
    const get = slowToken();
    const tp = createTokenPrefetch(get);
    tp.prefetch();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    await vi.advanceTimersByTimeAsync(TOKEN_MAX_AGE_MS);
    const p = tp.take();
    await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    expect(await p).toBe('t2');
    expect(TOKEN_MAX_AGE_MS).toBeLessThan(300_000);
  });

  it('błąd pobierania w tle → take() próbuje jeszcze raz; drugi błąd → undefined', async () => {
    const get = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('TURNSTILE_TIMEOUT'))
      .mockResolvedValueOnce('nowy')
      .mockRejectedValue(new Error('TURNSTILE_TIMEOUT'));
    const tp = createTokenPrefetch(get);
    tp.prefetch();
    await vi.advanceTimersByTimeAsync(0);
    expect(await tp.take()).toBe('nowy');
    expect(await tp.take()).toBeUndefined();
  });
});

describe('AuditWizard — token w tle i czas od kliknięcia do żądania (MIX-2410)', () => {
  const origUrl = window.location.href;
  let requestAt: number | null;

  beforeEach(() => {
    vi.useFakeTimers();
    tokenCalls = 0;
    widgetAction = undefined;
    requestAt = null;
    window.history.pushState({}, '', '/audyt-360/');
    vi.spyOn(auditService, 'runAudit').mockImplementation(async () => {
      requestAt = Date.now();
      return RESULT;
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    window.history.pushState({}, '', origUrl);
    vi.restoreAllMocks();
  });

  async function mount() {
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    const view = render(<AuditWizard />);
    const input = view.container.querySelector('input[type="url"]') as HTMLInputElement;
    const form = input.closest('form') as HTMLFormElement;
    return { input, form };
  }

  it('widget audytu renderuje się z akcją audit_run (A17)', async () => {
    await mount();
    expect(widgetAction).toBe('audit_run');
  });

  it('adres wpisany, token gotowy → żądanie ≤ 0,5 s po kliknięciu, z tokenem z tła', async () => {
    const { input, form } = await mount();
    await act(async () => {
      fireEvent.change(input, { target: { value: 'https://sklep.pl' } });
    });
    expect(tokenCalls).toBe(1); // wyzwanie ruszyło przy wpisywaniu, nie przy kliknięciu
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    });
    const clickAt = Date.now();
    await act(async () => {
      fireEvent.submit(form);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(auditService.runAudit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(auditService.runAudit).mock.calls[0][2]).toBe('tok-1');
    expect(requestAt! - clickAt).toBeLessThanOrEqual(CLICK_TO_REQUEST_MAX_MS);
    expect(tokenCalls).toBe(1);
  });

  it('noga negatywna: kliknięcie zanim token gotowy → żądanie dopiero po wyzwaniu', async () => {
    const { input, form } = await mount();
    await act(async () => {
      fireEvent.change(input, { target: { value: 'https://sklep.pl' } });
    });
    const clickAt = Date.now();
    await act(async () => {
      fireEvent.submit(form);
      await vi.advanceTimersByTimeAsync(CLICK_TO_REQUEST_MAX_MS);
    });
    expect(auditService.runAudit).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TURNSTILE_MS);
    });
    expect(auditService.runAudit).toHaveBeenCalledTimes(1);
    expect(requestAt! - clickAt).toBeGreaterThan(CLICK_TO_REQUEST_MAX_MS);
    expect(tokenCalls).toBe(1); // ten sam token z tła, bez drugiego wyzwania
  });

  it('puste pole nie uruchamia wyzwania', async () => {
    const { input } = await mount();
    await act(async () => {
      fireEvent.change(input, { target: { value: '   ' } });
    });
    expect(tokenCalls).toBe(0);
  });
});
