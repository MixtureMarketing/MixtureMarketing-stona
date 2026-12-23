// MIX-4092 (K2): powrót ze strony kontaktu (Wstecz) nie kasuje wyniku wyceny. Pełny przebieg
// kalkulatora na BrowserRouter i prawdziwej historii jsdom; /contact/ to atrapa pokazująca stan.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import type { PublicQuestion } from '../../../services/calculatorService';

const QUESTIONS: PublicQuestion[] = [
  {
    code: 'project_goal',
    text: 'Jaki jest cel projektu?',
    help_text: null,
    answer_type: 'select',
    options: [
      { value: 'sklep', label: 'Sklep' },
      { value: 'portal', label: 'Portal' },
    ],
    visible_if: null,
    group: 'projekt',
    sort_order: 0,
  },
];
const fetchPublicQuestions = vi.fn();
const submitPublicQuote = vi.fn();
vi.mock('../../../services/calculatorService', () => ({
  fetchPublicQuestions: () => fetchPublicQuestions(),
  submitPublicQuote: (...a: unknown[]) => submitPublicQuote(...a),
}));
const trackEvent = vi.fn();
vi.mock('../../../utils/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/analytics')>()),
  trackEvent: (...a: unknown[]) => trackEvent(...a),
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
import { encodeConfigLink } from './configLink';

const SEND = 'Wyślij i umów rozmowę';
const price = () => screen.queryByTestId('calc-result-price')?.textContent ?? null;

function Contact() {
  return (
    <>
      <div data-testid="contact-state">{JSON.stringify(useLocation().state)}</div>
      <Link to="/wycena/">menu: wycena</Link>
    </>
  );
}

const start = (url = '/wycena/') => {
  window.history.pushState(null, '', url);
  return render(
    <BrowserRouter>
      <Link to="/contact/">menu: kontakt</Link>
      <Routes>
        <Route path="/wycena/" element={<PublicCalculator />} />
        <Route path="/contact/" element={<Contact />} />
      </Routes>
    </BrowserRouter>,
  );
};

const send = async (option = 'Portal') => {
  await screen.findByText('Jaki jest cel projektu?');
  fireEvent.click(screen.getByRole('radio', { name: option }));
  fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
  fireEvent.change(await screen.findByLabelText('Twój e-mail'), {
    target: { value: 'jan@firma.pl' },
  });
  fireEvent.click(screen.getByRole('button', { name: SEND }));
  await screen.findByTestId('calc-result');
};

const toContact = async (name = 'Umów rozmowę') => {
  fireEvent.click(screen.getByRole('link', { name }));
  return (await screen.findByTestId('contact-state')).textContent;
};
const back = async () => {
  await act(async () => window.history.back());
  await waitFor(() => expect(screen.queryByTestId('contact-state')).toBeNull());
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve()),
  );
  for (const f of [
    'VITE_MM_CONFIG_PREVIEW',
    'VITE_MM_LIVE_PRICE_BAR',
    'VITE_MM_NEW_CLIENT_TIMELINE',
    'VITE_MM_BOOKING_EMBED',
  ])
    vi.stubEnv(f, '');
  vi.stubEnv('VITE_MM_LEAD_CONFIG', '1');
  vi.stubEnv('VITE_MM_RESULT_CONTACT', '1');
  vi.stubEnv('VITE_MM_CONFIG_LINK', '1');
  fetchPublicQuestions.mockReset();
  fetchPublicQuestions.mockResolvedValue(QUESTIONS);
  submitPublicQuote.mockReset();
  submitPublicQuote.mockResolvedValue({
    ok: true,
    result: { priceRange: { min: 27500, max: 53000 } },
  });
  trackEvent.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('MIX-4092 powrót ze strony kontaktu', () => {
  it('Wstecz: ten sam wynik i ta sama konfiguracja, bez nowej wysyłki i zdarzeń', async () => {
    start();
    await send();
    const shown = price();
    expect(shown).toContain('zł');
    const state = await toContact();
    expect(state).toContain('jan@firma.pl');
    expect(state).toContain('Portal');
    const events = trackEvent.mock.calls.length;
    await back();
    expect(price()).toBe(shown);
    expect(screen.queryByRole('button', { name: SEND })).toBeNull();
    expect(submitPublicQuote).toHaveBeenCalledTimes(1);
    expect(fetchPublicQuestions).toHaveBeenCalledTimes(1);
    expect(trackEvent.mock.calls).toHaveLength(events);
    // drugi raz: ta sama droga, ta sama konfiguracja i nadal wynik po powrocie
    expect(await toContact()).toBe(state);
    await back();
    expect(price()).toBe(shown);
  });

  it('Wstecz odtwarza też telefon', async () => {
    start();
    await screen.findByText('Jaki jest cel projektu?');
    fireEvent.click(screen.getByRole('radio', { name: 'Portal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
    fireEvent.change(await screen.findByLabelText('Twój e-mail'), {
      target: { value: 'jan@firma.pl' },
    });
    fireEvent.change(screen.getByLabelText('Telefon (opcjonalnie)'), {
      target: { value: '600 700 800' },
    });
    fireEvent.click(screen.getByRole('button', { name: SEND }));
    await screen.findByTestId('calc-result');
    await toContact();
    await back();
    fireEvent.click(screen.getByRole('button', { name: 'Policz jeszcze raz' }));
    await screen.findByRole('radio', { name: 'Portal' });
    fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
    expect(await screen.findByLabelText('Telefon (opcjonalnie)')).toHaveValue('600 700 800');
  });

  it('kalendarz włączony: droga zapasowa pod kalendarzem i powrót do wyniku z kalendarzem', async () => {
    vi.stubEnv('VITE_MM_BOOKING_EMBED', '1');
    start();
    await send();
    await toContact('Przejdź do strony kontaktu');
    await back();
    expect(price()).toContain('zł');
    expect(screen.getByTestId('booking-embed')).toBeInTheDocument();
    expect(trackEvent.mock.calls.filter((c) => c[0] === 'calculator_booking_open')).toHaveLength(1);
  });

  it('nowe wejście linkiem (nie Wstecz) zaczyna od formularza', async () => {
    start();
    await send();
    await toContact();
    fireEvent.click(screen.getByRole('link', { name: 'menu: wycena' }));
    await screen.findByText('Jaki jest cel projektu?');
    expect(price()).toBeNull();
    expect(screen.getByRole('radio', { name: 'Portal' })).not.toBeChecked();
  });

  it('po powrocie „Policz jeszcze raz”: odpowiedzi i e-mail zostają, `?k=` ich nie nadpisuje', async () => {
    const k = encodeConfigLink(QUESTIONS, { project_goal: 'sklep' })!;
    start(`/wycena/?k=${k}`);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Sklep' })).toBeChecked());
    await send('Portal');
    await toContact();
    await back();
    expect(window.location.search).toBe(`?k=${k}`);
    fireEvent.click(screen.getByRole('button', { name: 'Policz jeszcze raz' }));
    expect(await screen.findByRole('radio', { name: 'Portal' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
    expect(await screen.findByLabelText('Twój e-mail')).toHaveValue('jan@firma.pl');
  });

  it('„Policz jeszcze raz” kasuje zapamiętany wynik: po wyjściu i Wstecz formularz', async () => {
    start();
    await send();
    await toContact('menu: kontakt');
    await back();
    fireEvent.click(screen.getByRole('button', { name: 'Policz jeszcze raz' }));
    await screen.findByText('Jaki jest cel projektu?');
    await toContact('menu: kontakt');
    await back();
    await screen.findByText('Jaki jest cel projektu?');
    expect(price()).toBeNull();
  });
});
