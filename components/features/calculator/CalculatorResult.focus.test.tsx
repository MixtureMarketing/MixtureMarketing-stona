// MIX-2394 (uwaga weryfikatora MIX-2382, mutant M7): fokus na nagłówku wyniku ma nie tylko wylądować
// na h2, ale też na nim ZOSTAĆ. Dotychczasowe asercje sprawdzały tylko chwilę, w której fokus trafia na
// nagłówek, więc „focus, potem blur po 50 ms” przechodził.
// - ResultWithContact (VITE_MM_RESULT_CONTACT, przekazanie do /contact/), nowy wygląd: pełny przebieg
//   kalkulatora, deterministyczne `waitFor` na fokus (jak MIX-2382), potem okno `waitFor`, w którym
//   fokus NIE może zejść z nagłówka (bez sleepów: oczekujemy, że to `waitFor` przekroczy limit).
// - Te same dwa ekrany (ResultWithContact i NewResult) renderowane wprost na sztucznych zegarach:
//   fokus po renderze i nadal po przesunięciu zegara o 5 s; stary wygląd fokusu nie rusza.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PublicQuestion } from '../../../services/calculatorService';

const QUESTIONS: PublicQuestion[] = [
  {
    code: 'project_goal',
    text: 'Jaki jest cel projektu?',
    help_text: null,
    answer_type: 'select',
    options: [{ value: 'sklep', label: 'Sklep' }],
    visible_if: null,
    group: 'projekt',
    sort_order: 1,
  },
];
const submitPublicQuote = vi.fn();
vi.mock('../../../services/calculatorService', () => ({
  fetchPublicQuestions: () => Promise.resolve(QUESTIONS),
  submitPublicQuote: (...a: unknown[]) => submitPublicQuote(...a),
}));
vi.mock('../../../utils/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/analytics')>()),
  trackEvent: () => {},
}));
vi.mock('../contact/TurnstileWidget', async () => {
  const R = await import('react');
  return {
    default: R.forwardRef((_p: unknown, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({
        getToken: () => Promise.resolve('tok'),
        reset: () => {},
        prepare: () => {},
      }));
      return null;
    }),
  };
});
import PublicCalculator from './PublicCalculator';
import CalculatorResult from './CalculatorResult';
import { HANDOFF_VERSION } from './calculatorHandoff';

/** Okno obserwacji po wylądowaniu fokusu (ms): dużo dłuższe niż 50 ms mutanta M7. */
const STAY_WINDOW_MS = 400;

beforeEach(() => {
  for (const f of ['VITE_MM_CONFIG_LINK', 'VITE_MM_CONFIG_PREVIEW', 'VITE_MM_LIVE_PRICE_BAR'])
    vi.stubEnv(f, '');
  vi.stubEnv('VITE_MM_LEAD_CONFIG', '1');
  vi.stubEnv('VITE_MM_RESULT_CONTACT', '1');
  vi.stubEnv('VITE_MM_CALC_NEW_UI', '1');
  vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', '');
  vi.stubEnv('VITE_MM_BOOKING_EMBED', '');
  submitPublicQuote.mockReset();
  submitPublicQuote.mockResolvedValue({
    ok: true,
    result: { priceRange: { min: 27500, max: 53000 } },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  delete document.body.dataset.resultCookie;
  delete document.body.dataset.formCookie;
});
vi.setConfig({ testTimeout: 30_000 });

describe('MIX-2394 ResultWithContact: fokus na nagłówku wyniku ląduje i zostaje', () => {
  it('pełny przebieg (nowy wygląd, przekazanie do kontaktu): fokus na h2 i nie schodzi', async () => {
    render(
      <MemoryRouter initialEntries={['/wycena/']}>
        <PublicCalculator />
      </MemoryRouter>,
    );
    await screen.findByText('Jaki jest cel projektu?');
    fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    fireEvent.change(screen.getByLabelText('Twój e-mail'), { target: { value: 'jan@firma.pl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Wyślij i umów rozmowę' }));
    // Ekran ResultWithContact (ma pasek akcji; NewResult go nie ma).
    await screen.findByTestId('calc-result-actions');
    const h = within(screen.getByTestId('calc-result')).getByRole('heading', {
      level: 2,
      name: /Twój projekt:.*netto/,
    });
    // Ląduje: deterministycznie czekamy na efekt pasywny (jak MIX-2382).
    await waitFor(() => expect(document.activeElement).toBe(h));
    // Zostaje: przez całe okno fokus nie może zejść z h2. To `waitFor` ma przekroczyć limit;
    // gdyby fokus zszedł (np. blur po 50 ms), warunek spełni się i obietnica się rozwiąże.
    await expect(
      waitFor(() => expect(document.activeElement).not.toBe(h), {
        timeout: STAY_WINDOW_MS,
        interval: 10,
      }),
    ).rejects.toThrow();
    expect(document.activeElement).toBe(h);
  });
});

const HANDOFF = { v: HANDOFF_VERSION, text: 'Konfiguracja', email: '' } as const;
const SCREENS = [
  { name: 'ResultWithContact', handoff: HANDOFF, head: /Twój projekt:.*netto/ },
  { name: 'NewResult', handoff: null, head: /^Twój projekt: orientacyjne widełki$/ },
];

describe('MIX-2394 ekran wyniku na sztucznych zegarach', () => {
  for (const s of SCREENS) {
    it(`${s.name}, nowy wygląd: fokus na h2 po renderze i nadal po 5 s`, () => {
      vi.useFakeTimers();
      render(
        <MemoryRouter>
          <CalculatorResult
            priceRange={{ min: 27500, max: 53000 }}
            onReset={() => {}}
            newUi
            handoff={s.handoff}
          />
        </MemoryRouter>,
      );
      const h = screen.getByRole('heading', { level: 2, name: s.head });
      // render() kończy act(), więc efekt z fokusem już się wykonał.
      expect(document.activeElement).toBe(h);
      act(() => {
        vi.advanceTimersByTime(50);
      });
      expect(document.activeElement).toBe(h);
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(document.activeElement).toBe(h);
    });
  }

  it('ResultWithContact, stary wygląd: fokus zostaje tam, gdzie był', () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <CalculatorResult
          priceRange={{ min: 27500, max: 53000 }}
          onReset={() => {}}
          handoff={HANDOFF}
        />
      </MemoryRouter>,
    );
    screen.getByRole('heading', { level: 2, name: /Twój projekt:.*netto/ });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(document.activeElement).toBe(document.body);
  });
});
