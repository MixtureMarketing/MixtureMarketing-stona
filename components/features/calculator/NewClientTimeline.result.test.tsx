// MIX-1892: oś czasu (MIX-1816, VITE_MM_NEW_CLIENT_TIMELINE) na ekranie wyniku. Od MIX-2832 jeden
// wygląd (układ A, jasny): oś czasu jest TYLKO przy osi = 1 i zawsze jako ostatni element drugiej
// kolumny wyniku; karta „Twój projekt” z widełkami i fokusem na nagłówku zawsze ta sama.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

async function reachResult() {
  const view = render(
    <MemoryRouter>
      <PublicCalculator />
    </MemoryRouter>,
  );
  await screen.findByText('Jaki jest cel projektu?');
  fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
  fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
  fireEvent.change(screen.getByLabelText('Twój e-mail'), { target: { value: 'jan@firma.pl' } });
  fireEvent.click(screen.getByRole('button', { name: 'Poznaj widełki' }));
  await waitFor(() => expect(screen.getByTestId('calc-result')).toBeInTheDocument());
  return view;
}

beforeEach(() => {
  submitPublicQuote.mockReset();
  submitPublicQuote.mockResolvedValue({
    ok: true,
    result: { priceRange: { min: 27500, max: 53000 } },
  });
});
afterEach(() => vi.unstubAllEnvs());
vi.setConfig({ testTimeout: 30_000 });

const COMBOS = [{ timeline: '' }, { timeline: '1' }] as const;

describe('MIX-1892 / MIX-2832 oś czasu na ekranie wyniku (jeden wygląd, układ A)', () => {
  for (const combo of COMBOS) {
    it(`oś=${combo.timeline || 'pusta'}`, async () => {
      vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', combo.timeline);
      await reachResult();

      const box = screen.getByTestId('calc-result');
      const head = screen.getByRole('heading', { level: 2, name: /^Twój projekt:.*zł$/ });
      await waitFor(() => expect(head).toHaveFocus());
      expect(box.textContent!.replace(/\s/g, ' ')).toContain('27 500 – 53 000 zł');
      expect(screen.getByRole('link', { name: /Umów rozmowę/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Policz jeszcze raz' })).toBeInTheDocument();

      // oś czasu tylko przy osi = 1, jako ostatni element drugiej kolumny wyniku
      const sections = screen.queryAllByTestId('new-client-timeline');
      if (combo.timeline === '1') {
        expect(sections).toHaveLength(1);
        expect(box.children).toHaveLength(2);
        expect(box.lastElementChild!.lastElementChild).toBe(sections[0]);
        expect(
          screen.getByRole('heading', { level: 2, name: 'Co dostajesz i kiedy' }),
        ).toBeVisible();
        expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
          'Tydzień 1',
          'Miesiąc 1',
          '90 dni',
        ]);
      } else {
        expect(sections).toHaveLength(0);
        expect(box.children).toHaveLength(1);
        expect(screen.queryByText('Co dostajesz i kiedy')).not.toBeInTheDocument();
        expect(document.body.dataset.timelineCookie).toBeUndefined();
      }
    });
  }

  it('„Policz jeszcze raz” z osią wraca do formularza i zdejmuje oś', async () => {
    vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', '1');
    await reachResult();
    expect(screen.getByTestId('new-client-timeline')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Policz jeszcze raz' }));
    await screen.findByText('Jaki jest cel projektu?');
    expect(screen.queryByTestId('new-client-timeline')).not.toBeInTheDocument();
  });
});
