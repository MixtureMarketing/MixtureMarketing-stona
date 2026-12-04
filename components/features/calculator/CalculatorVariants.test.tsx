// MIX-2793: warianty wyglądu /wycena/?wariant=a|b|c (VITE_MM_CALC_VARIANTS=1). Bez wariantu DOM
// kalkulatora jak dotąd; każdy wariant ma swój kluczowy element na kroku pytań, stan „liczę”
// (role=status) i ekran wyniku z „Umów rozmowę”. Atrapy API i Turnstile jak w
// CalculatorNewUi.test.tsx; stan ceny na żywo z atrapy hooka (bez sieci).
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import type { PublicQuestion } from '../../../services/calculatorService';
import type { LivePriceState } from '../../../hooks/useLivePriceRange';

const QUESTIONS: PublicQuestion[] = [
  {
    code: 'project_goal',
    text: 'Jaki jest cel projektu?',
    help_text: 'Wybierz najbliższy.',
    answer_type: 'select',
    options: [
      { value: 'sklep', label: 'Sklep' },
      { value: 'wizytowka', label: 'Wizytówka' },
    ],
    visible_if: null,
    group: 'projekt',
    sort_order: 1,
  },
  {
    code: 'languages',
    text: 'Ile wersji językowych?',
    help_text: null,
    answer_type: 'number',
    options: null,
    visible_if: null,
    group: 'platforma',
    sort_order: 2,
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

let live: LivePriceState = { status: 'idle', priceRange: null };
vi.mock('../../../hooks/useLivePriceRange', () => ({
  useLivePriceRange: () => live,
}));

import WycenaCalculator from '../../pages/WycenaCalculator';
import { NEW_UI_CONTRAST, NEW_UI_SHELL } from './calcUi';

const OLD_SHELL = 'rounded-3xl border border-white/10 bg-white/[0.02] p-6 md:p-10 shadow-xl';
const VARIANTS = ['a', 'b', 'c'] as const;

const renderPage = (search: string) => {
  window.history.pushState({}, '', `/wycena/${search}`);
  return render(
    <HelmetProvider>
      <MemoryRouter>
        <WycenaCalculator />
      </MemoryRouter>
    </HelmetProvider>,
  );
};

/** Tekst z normalizacją spacji (Intl pl-PL wstawia twarde spacje). */
const norm = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const fillAndSubmit = async (submit: string | RegExp = 'Poznaj widełki') => {
  await screen.findByText('Jaki jest cel projektu?');
  fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
  fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
  fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
  fireEvent.change(screen.getByLabelText('Twój e-mail'), { target: { value: 'jan@firma.pl' } });
  fireEvent.click(screen.getByRole('button', { name: submit }));
};

beforeEach(() => {
  submitPublicQuote.mockReset();
  submitPublicQuote.mockResolvedValue({
    ok: true,
    result: { priceRange: { min: 12000, max: 18000 } },
  });
  live = {
    status: 'ok',
    priceRange: { min: 23500, max: 47000 },
    scope: [{ client_name: 'Sklep internetowy', client_description: 'Koszyk i płatności' }],
  };
  vi.stubEnv('VITE_MM_CALC_VARIANTS', '1');
  vi.stubEnv('VITE_MM_LIVE_PRICE_BAR', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
  window.history.pushState({}, '', '/');
});

describe('MIX-2793 bez wariantu: kalkulator jak dotąd', () => {
  it('przełącznik wyłączony + ?wariant=a: brak data-calc-variant, stara otoczka i pasek ceny', async () => {
    vi.stubEnv('VITE_MM_CALC_VARIANTS', '');
    const { container } = renderPage('?wariant=a');
    await screen.findByText('Jaki jest cel projektu?');
    expect(container.querySelector('[data-calc-variant]')).toBeNull();
    expect(container.querySelector('[data-calc-ui]')).toBeNull();
    expect(container.querySelector('[data-calc-layout]')).toBeNull();
    const root = container.querySelector('div.max-w-2xl > div')!;
    expect(root.getAttribute('class')).toBe(OLD_SHELL);
    expect(screen.queryByRole('complementary')).toBeNull();
    const bar = screen.getByTestId('live-price-bar');
    expect(bar.getAttribute('data-layout')).toBeNull();
    expect(bar.className).not.toContain('lg:hidden');
    expect(bar.className).toContain('lg:fixed');
  });

  it('przełącznik włączony, bez parametru (nowy wygląd): otoczka = NEW_UI_SHELL + kontrast', async () => {
    vi.stubEnv('VITE_MM_CALC_NEW_UI', '1');
    const { container } = renderPage('');
    await screen.findByText('Jaki jest cel projektu?');
    expect(container.querySelector('[data-calc-variant]')).toBeNull();
    expect(container.querySelector('[data-calc-layout]')).toBeNull();
    const root = container.querySelector('[data-calc-ui="new"]')!;
    expect(root.getAttribute('class')).toBe(`${NEW_UI_SHELL} ${NEW_UI_CONTRAST}`);
    expect(root.parentElement!.getAttribute('class')).toBe('max-w-2xl');
    expect(screen.queryByTestId('calc-submitting')).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it.each(['?wariant=A', '?wariant=d', '?wariant= a', '?wariant=ab', '?wariant='])(
    'przełącznik włączony, zły parametr %s: bez wariantu',
    async (search) => {
      const { container } = renderPage(search);
      await screen.findByText('Jaki jest cel projektu?');
      expect(container.querySelector('[data-calc-variant]')).toBeNull();
      expect(container.querySelector('div.max-w-2xl > div')!.getAttribute('class')).toBe(OLD_SHELL);
    },
  );
});

describe('MIX-2793 krok pytań: kluczowy element wariantu', () => {
  it('A: prawa kolumna „Twój projekt” z ceną i zakresem; pasek ceny tylko poniżej lg', async () => {
    const { container } = renderPage('?wariant=a');
    await screen.findByText('Jaki jest cel projektu?');
    expect(container.querySelector('[data-calc-variant="a"]')).not.toBeNull();
    expect(container.querySelector('div.max-w-6xl')).not.toBeNull();
    const aside = screen.getByRole('complementary', { name: 'Twój projekt' });
    expect(norm(aside)).toContain('23 500 – 47 000 zł');
    expect(within(aside).getByText('Sklep internetowy')).toBeInTheDocument();
    expect(aside.className).toContain('lg:sticky');
    const bar = screen.getByTestId('live-price-bar');
    expect(bar.className.split(/\s+/)).toContain('lg:hidden');
    expect(container.querySelector('[data-calc-layout="a"]')!.className).toContain(
      'lg:grid-cols-[minmax(0,1fr)_340px]',
    );
  });

  it('A: liczenie ceny = szkielet i „Liczę…” z aria-busy; pusty zakres = komunikat', async () => {
    live = { status: 'loading', priceRange: null };
    renderPage('?wariant=a');
    await screen.findByText('Jaki jest cel projektu?');
    const aside = screen.getByRole('complementary', { name: 'Twój projekt' });
    expect(within(aside).getByText('Liczę…').closest('[aria-busy="true"]')).not.toBeNull();
    expect(within(aside).getByText('Zakres pojawi się po pierwszych odpowiedziach.')).toBeTruthy();
  });

  it('B: cena w pasku nagłówka karty, bez paska ceny i bez prawej kolumny', async () => {
    const { container } = renderPage('?wariant=b');
    await screen.findByText('Jaki jest cel projektu?');
    expect(container.querySelector('[data-calc-variant="b"]')).not.toBeNull();
    const head = screen.getByTestId('calc-header-price');
    expect(norm(head)).toContain('Twój projekt');
    expect(norm(head)).toContain('23 500 – 47 000 zł');
    expect(head.getAttribute('aria-live')).toBe('polite');
    expect(head.parentElement!.className).toContain('bg-secondary');
    expect(within(head.parentElement!).getByText(/Krok 1 z 3/)).toBeInTheDocument();
    expect(screen.queryByTestId('live-price-bar')).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
    // Biała karta: opcja zaznaczona w secondary, nie w primary.
    fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
    const on = screen.getByRole('radio', { name: /Sklep/ }).className;
    expect(on).toContain('border-secondary');
    expect(on).not.toContain('border-primary');
  });

  it('C: jednolinijkowy pasek ceny w karcie nad przyciskami, licznik 01 / 03, bez kolumny', async () => {
    const { container } = renderPage('?wariant=c');
    await screen.findByText('Jaki jest cel projektu?');
    expect(container.querySelector('[data-calc-variant="c"]')).not.toBeNull();
    const card = container.querySelector('[data-calc-layout="c"]')!;
    const bar = within(card as HTMLElement).getByTestId('live-price-bar');
    expect(bar.getAttribute('data-layout')).toBe('inline');
    expect(bar.className).not.toContain('lg:fixed');
    expect(norm(bar)).toMatch(/^Twój projekt\s*·\s*23 500 – 47 000 zł$/);
    expect(within(bar.nextElementSibling as HTMLElement).getByText('Wstecz')).toBeTruthy();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByTestId('calc-header-price')).toBeNull();
    expect(screen.getByText('01 / 03')).toBeInTheDocument();
    expect(container.querySelector('div.mx-auto.max-w-xl')).not.toBeNull();
    // Litera opcji tylko wizualnie: nazwa radia bez litery.
    expect(screen.getByRole('radio', { name: 'Sklep' })).toBeInTheDocument();
  });
});

describe('MIX-2793 stan „liczę” po wysyłce', () => {
  it.each(VARIANTS)(
    'wariant %s: role=status „Liczę Twoje widełki…”, formularz zostaje pod spodem',
    async (v) => {
      submitPublicQuote.mockReturnValue(new Promise(() => {}));
      renderPage(`?wariant=${v}`);
      await fillAndSubmit();
      const msg = await screen.findByText('Liczę Twoje widełki…');
      const status = msg.closest('[role="status"]')!;
      expect(status).not.toBeNull();
      expect(status.getAttribute('aria-live')).toBe('polite');
      expect(status.className).toContain('absolute');
      // Reguła 75: tekst nakładki pełną bielą na granacie (A, C) albo granatem na bieli (B).
      expect(status.className.split(/\s+/)).toContain(v === 'b' ? 'text-[#213261]' : 'text-white');
      expect(screen.getByLabelText('Twój e-mail')).toBeInTheDocument();
    },
  );

  it('A: kroki „liczę” widoczne od razu, bez wygaszania przezroczystości (kontrast axe)', async () => {
    submitPublicQuote.mockReturnValue(new Promise(() => {}));
    renderPage('?wariant=a');
    await fillAndSubmit();
    await screen.findByText('Liczę Twoje widełki…');
    const items = within(screen.getByTestId('calc-submitting')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    for (const li of items) {
      expect(li.className).not.toMatch(/opacity|animate-/);
      expect(li.getAttribute('style')).toBeNull();
    }
  });

  it('przed wysyłką region statusu jest pusty i ukryty (sr-only)', async () => {
    renderPage('?wariant=a');
    await screen.findByText('Jaki jest cel projektu?');
    const s = screen.getByTestId('calc-submitting');
    expect(s.className).toBe('sr-only');
    expect(s.textContent).toBe('');
  });
});

describe('MIX-2793 ekran wyniku', () => {
  it.each(VARIANTS)(
    'wariant %s: widełki i nagłówek „Umów rozmowę” nad harmonogramem',
    async (v) => {
      vi.stubEnv('VITE_MM_BOOKING_EMBED', '1');
      // Harmonogram działa tylko razem z VITE_MM_LEAD_CONFIG (isBookingEmbedEnabled), który daje przycisk
      // „Wyślij i umów rozmowę”.
      vi.stubEnv('VITE_MM_LEAD_CONFIG', '1');
      renderPage(`?wariant=${v}`);
      await fillAndSubmit('Wyślij i umów rozmowę');
      const result = await screen.findByTestId('calc-result', {}, { timeout: 5000 });
      expect(norm(screen.getByTestId('calc-result-price'))).toBe('12 000 – 18 000 zł');
      expect(screen.getByRole('heading', { level: 2, name: /Twój projekt/ })).toHaveFocus();
      const h = within(result).getByRole('heading', { name: 'Umów rozmowę' });
      expect(within(h.closest('section')!).getByTestId('booking-embed')).toBeInTheDocument();
      expect(within(result).getByRole('link', { name: /Umów rozmowę/ })).toBeInTheDocument();
      expect(
        within(result).getByRole('button', { name: 'Policz jeszcze raz' }),
      ).toBeInTheDocument();
    },
  );

  it('bez harmonogramu: brak nagłówka „Umów rozmowę” (zostaje przycisk)', async () => {
    renderPage('?wariant=a');
    await fillAndSubmit();
    const result = await screen.findByTestId('calc-result', {}, { timeout: 5000 });
    expect(within(result).queryByRole('heading', { name: 'Umów rozmowę' })).toBeNull();
    expect(within(result).getByRole('link', { name: /Umów rozmowę/ })).toBeInTheDocument();
  });
});
