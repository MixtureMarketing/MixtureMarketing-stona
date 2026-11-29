// MIX-1864 (przeniesione w MIX-2405): komunikat paska widełek, gdy przeglądarka nie dostała tokenu
// Turnstile (np. 110200 na Preview), i bliźniaki: odmowa serwera i inne błędy zostają ogólnym komunikatem.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PublicQuestion } from '../../../services/calculatorService';

const Q = (over: Partial<PublicQuestion>): PublicQuestion => ({
  code: 'x',
  text: '?',
  help_text: null,
  answer_type: 'select',
  options: null,
  visible_if: null,
  group: null,
  sort_order: 0,
  ...over,
});

const QUESTIONS: PublicQuestion[] = [
  Q({
    code: 'project_goal',
    text: 'Jaki jest cel projektu?',
    group: 'projekt',
    options: [
      { value: 'sklep', label: 'Sklep' },
      { value: 'wizytowka', label: 'Wizytówka' },
      { value: 'portal', label: 'Portal' },
    ],
  }),
];

const requestPricePreview = vi.fn();
// MIX-1466: prawdziwe isPreviewUnavailable (rozpoznanie braku endpointu), atrapa tylko zapytania.
vi.mock('../../../services/pricePreviewService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/pricePreviewService')>()),
  requestPricePreview: (...a: unknown[]) => requestPricePreview(...a),
}));
const submitPublicQuote = vi.fn();
vi.mock('../../../services/calculatorService', () => ({
  fetchPublicQuestions: () => Promise.resolve(QUESTIONS),
  submitPublicQuote: (...a: unknown[]) => submitPublicQuote(...a),
}));

const getToken = vi.fn();
vi.mock('../contact/TurnstileWidget', async () => {
  const R = await import('react');
  return {
    default: R.forwardRef((_p: unknown, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({
        getToken: () => getToken(),
        reset: () => {},
        prepare: () => {},
      }));
      return null;
    }),
  };
});

import PublicCalculator from './PublicCalculator';
import { CAPTCHA_START_ERROR } from './calcUi';

const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const mount = async () => {
  render(
    <MemoryRouter>
      <PublicCalculator />
    </MemoryRouter>,
  );
  await screen.findByText('Jaki jest cel projektu?');
  vi.useFakeTimers();
};

const GENERIC = 'Nie udało się teraz policzyć ceny';

// MIX-1864: na Preview widżet Turnstile nie wydawał tokenu (110200), a pasek pisał ogólne
// „Nie udało się teraz policzyć ceny”. Brak tokenu ma mieć własny, jasny komunikat.
describe('MIX-1864: pasek widełek bez tokenu Turnstile', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_MM_LIVE_PRICE_BAR', '1');
    requestPricePreview.mockReset();
    submitPublicQuote.mockReset();
    getToken.mockReset();
    requestPricePreview.mockResolvedValue({ ok: true, priceRange: { min: 8000, max: 15000 } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ['TURNSTILE_NOT_READY', () => Promise.reject(new Error('TURNSTILE_NOT_READY'))],
    ['TURNSTILE_TIMEOUT', () => Promise.reject(new Error('TURNSTILE_TIMEOUT'))],
    ['TURNSTILE_SCRIPT_ERROR', () => Promise.reject(new Error('TURNSTILE_SCRIPT_ERROR'))],
    ['pusty token', () => Promise.resolve('')],
    ['token undefined', () => Promise.resolve(undefined)],
  ])('%s: komunikat o zabezpieczeniu, bez zapytania do serwera', async (_n, impl) => {
    getToken.mockImplementation(impl);
    await mount();
    pick('Sklep');
    await wait(1000);
    expect(requestPricePreview).not.toHaveBeenCalled();
    const bar = screen.getByTestId('live-price-bar');
    expect(bar).toHaveTextContent(CAPTCHA_START_ERROR);
    expect(bar).not.toHaveTextContent(GENERIC);
    expect(bar).not.toHaveTextContent(/zł|Liczę/);
  });

  it('bliźniak: odmowa serwera 403 przy dobrym tokenie zostaje ogólnym komunikatem', async () => {
    getToken.mockResolvedValue('dobry-token');
    requestPricePreview.mockResolvedValue({ ok: false, status: 403 });
    await mount();
    pick('Sklep');
    await wait(1000);
    expect(requestPricePreview).toHaveBeenCalled();
    const bar = screen.getByTestId('live-price-bar');
    expect(bar).toHaveTextContent(GENERIC);
    expect(bar).not.toHaveTextContent(CAPTCHA_START_ERROR);
  });

  it('bliźniak: inny wyjątek niż Turnstile zostaje ogólnym komunikatem', async () => {
    getToken.mockResolvedValue('dobry-token');
    requestPricePreview.mockRejectedValue(new Error('boom'));
    await mount();
    pick('Sklep');
    await wait(1000);
    const bar = screen.getByTestId('live-price-bar');
    expect(bar).toHaveTextContent(GENERIC);
    expect(bar).not.toHaveTextContent(CAPTCHA_START_ERROR);
  });

  it('bliźniak: po powrocie tokenu następna odpowiedź pokazuje cenę', async () => {
    getToken.mockRejectedValueOnce(new Error('TURNSTILE_TIMEOUT')).mockResolvedValue('dobry');
    await mount();
    pick('Sklep');
    await wait(1000);
    expect(screen.getByTestId('live-price-bar')).toHaveTextContent(CAPTCHA_START_ERROR);
    pick('Wizytówka');
    await wait(1500);
    const bar = screen.getByTestId('live-price-bar');
    expect(bar).toHaveTextContent(/8\s?000/);
    expect(bar).not.toHaveTextContent(CAPTCHA_START_ERROR);
  });
});
