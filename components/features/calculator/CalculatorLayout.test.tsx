// MIX-2832: /wycena/ bez żadnego parametru = układ A (MIX-2793) w jasnej kolorystyce. Cztery stany:
// kroki pytań (karta + prawa kolumna „Twój projekt” od lg), „liczę” (nakładka role=status), wynik
// (wynik | harmonogram i oś czasu) i kalendarz. Parametr `?wariant=` nic już nie zmienia.
// Uwagi weryfikatora MIX-2793: W7 (przekazanie odpowiedzi z wyniku do kontaktu w stanie historii) i
// W11 (klauzula RODO na białej karcie w tonie jasnym). Atrapy API i Turnstile jak w
// CalculatorNewUi.test.tsx; stan ceny na żywo z atrapy hooka (bez sieci).
import React from 'react';
import { readFileSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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
import { HANDOFF_KEY, readHandoff } from './calculatorHandoff';

// Strona kontaktu = sonda: stan historii wypisany jako JSON (null = bez stanu).
const ContactProbe: React.FC = () => (
  <pre data-testid="contact-state">{JSON.stringify(useLocation().state ?? null)}</pre>
);

const renderPage = (search = '') =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[`/wycena/${search}`]}>
        <Routes>
          <Route path="/wycena/" element={<WycenaCalculator />} />
          <Route path="/contact/" element={<ContactProbe />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

/** Tekst z normalizacją spacji (Intl pl-PL wstawia twarde spacje). */
const norm = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const cls = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);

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
  vi.stubEnv('VITE_MM_LIVE_PRICE_BAR', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
});
vi.setConfig({ testTimeout: 30_000 });

describe('MIX-2832 jeden wygląd: układ A bez parametru', () => {
  it('bez parametru: jasna strona, data-calc-ui="light", siatka A z prawą kolumną', async () => {
    const { container } = renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    expect(container.querySelector('[data-calc-ui]')!.getAttribute('data-calc-ui')).toBe('light');
    expect(container.querySelector('[data-calc-variant]')).toBeNull();
    const layout = container.querySelector('[data-calc-layout="a"]')!;
    expect(cls(layout)).toContain('lg:grid-cols-[minmax(0,1fr)_340px]');
    expect(container.querySelector('div.max-w-6xl')).not.toBeNull();
    // Strona jasna jak /cennik/: tło gray-50, tekst granatowy, H1 bez białego tekstu.
    const page = container.querySelector('.min-h-screen')!;
    expect(cls(page)).toEqual(expect.arrayContaining(['bg-gray-50', 'text-dark']));
    expect(cls(page)).not.toContain('bg-deep-dark');
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(cls(h1)).toContain('text-dark');
    expect(h1.outerHTML).not.toMatch(/text-white|text-primary/);
  });

  // Dawny przełącznik czytał małe litery (a|b|c) z window.location.search (nie z routera), więc
  // test regresji MUSI podać właśnie je i to w adresie okna (MemoryRouter go nie zmienia).
  // Adres składa URLSearchParams: w źródle nie ma dosłownego tekstu dawnego parametru (grep K2),
  // a w czasie testu adres jest dokładnie taki, jaki przyjmował stary przełącznik.
  it.each(['a', 'b', 'c', 'B', 'C', ''])(
    'parametr wariant=%s nic nie zmienia (ten sam układ A)',
    async (v) => {
      const search = `?${new URLSearchParams({ wariant: v })}`;
      expect(search).toBe(`?wariant=${v}`);
      window.history.replaceState(null, '', `/wycena/${search}`);
      expect(window.location.search).toBe(search);
      onTestFinished(() => window.history.replaceState(null, '', '/'));
      const { container } = renderPage(search);
      await screen.findByText('Jaki jest cel projektu?');
      expect(container.querySelectorAll('[data-calc-layout]')).toHaveLength(1);
      expect(container.querySelector('[data-calc-layout="a"]')).not.toBeNull();
      expect(container.querySelector('[data-calc-variant]')).toBeNull();
      expect(screen.queryByTestId('calc-header-price')).toBeNull();
      expect(screen.getByRole('complementary', { name: 'Twój projekt' })).toBeInTheDocument();
    },
  );

  it('podgląd ceny wyłączony (pasek i podgląd konfiguracji puste): bez prawej kolumny', async () => {
    vi.stubEnv('VITE_MM_LIVE_PRICE_BAR', '');
    vi.stubEnv('VITE_MM_CONFIG_PREVIEW', '');
    const { container } = renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByTestId('live-price-bar')).toBeNull();
    expect(cls(container.querySelector('[data-calc-layout="a"]')!)).not.toContain(
      'lg:grid-cols-[minmax(0,1fr)_340px]',
    );
  });
});

describe('MIX-2832 krok pytań', () => {
  it('prawa kolumna „Twój projekt” z ceną i zakresem; pasek ceny tylko poniżej lg', async () => {
    renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    const aside = screen.getByRole('complementary', { name: 'Twój projekt' });
    expect(norm(aside)).toContain('23 500 – 47 000 zł');
    expect(within(aside).getByText('Sklep internetowy')).toBeInTheDocument();
    expect(cls(aside)).toEqual(expect.arrayContaining(['lg:sticky', 'bg-white', 'lg:block']));
    const bar = screen.getByTestId('live-price-bar');
    expect(cls(bar)).toContain('lg:hidden');
    expect(cls(bar)).not.toContain('lg:fixed');
    expect(cls(bar)).toContain('bg-white');
    // Przyciski Wstecz/Dalej tuż po pasku (pasek sticky ich nie zasłania, MIX-1412).
    expect(within(bar.nextElementSibling as HTMLElement).getByText('Wstecz')).toBeTruthy();
  });

  it('liczenie ceny = szkielet i „Liczę…” z aria-busy; pusty zakres = komunikat', async () => {
    live = { status: 'loading', priceRange: null };
    renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    const aside = screen.getByRole('complementary', { name: 'Twój projekt' });
    expect(within(aside).getByText('Liczę…').closest('[aria-busy="true"]')).not.toBeNull();
    expect(within(aside).getByText('Zakres pojawi się po pierwszych odpowiedziach.')).toBeTruthy();
  });

  it('opcja zaznaczona w secondary (nie primary), znacznik wyboru, cele ≥ 48 px', async () => {
    renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    const sklep = screen.getByRole('radio', { name: 'Sklep' });
    fireEvent.click(sklep);
    expect(cls(sklep)).toEqual(expect.arrayContaining(['border-secondary', 'min-h-12']));
    expect(cls(sklep)).not.toContain('border-primary');
    expect(sklep.querySelector('[data-mark]')).toHaveAttribute('data-mark', 'on');
    for (const name of [/Dalej/, /Wstecz/])
      expect(cls(screen.getByRole('button', { name }))).toContain('min-h-12');
  });
});

describe('MIX-2832 stan „liczę” po wysyłce', () => {
  it('role=status „Liczę Twoje widełki…” na białej karcie, formularz zostaje pod spodem', async () => {
    submitPublicQuote.mockReturnValue(new Promise(() => {}));
    renderPage();
    await fillAndSubmit();
    const msg = await screen.findByText('Liczę Twoje widełki…');
    const status = msg.closest('[role="status"]')!;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(cls(status)).toEqual(expect.arrayContaining(['absolute', 'bg-white', 'text-dark']));
    expect(status.outerHTML).not.toMatch(/text-white/);
    expect(screen.getByLabelText('Twój e-mail')).toBeInTheDocument();
    const items = within(screen.getByTestId('calc-submitting')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    for (const li of items) {
      expect(li.className).not.toMatch(/opacity|animate-/);
      expect(li.getAttribute('style')).toBeNull();
    }
  });

  it('nakładka „liczę” pod stałym menu strony (--z-nav) i nad paskiem ceny (z-40)', async () => {
    const here = dirname(new URL(import.meta.url).pathname);
    const css = readFileSync(resolvePath(here, '../../../index.css'), 'utf8');
    const nav = Number(/--z-nav:\s*(\d+)/.exec(css)?.[1]);
    expect(nav).toBeGreaterThan(41);
    submitPublicQuote.mockReturnValue(new Promise(() => {}));
    renderPage();
    await fillAndSubmit();
    await screen.findByText('Liczę Twoje widełki…');
    const zs = cls(screen.getByTestId('calc-submitting'))
      .map((t) => /^z-\[?(\d+)\]?$/.exec(t)?.[1])
      .filter(Boolean)
      .map(Number);
    expect(zs).toHaveLength(1);
    expect(zs[0]).toBeGreaterThan(40);
    expect(zs[0]).toBeLessThan(nav);
  });

  it('przed wysyłką region statusu jest pusty i ukryty (sr-only)', async () => {
    renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    const s = screen.getByTestId('calc-submitting');
    expect(s.className).toBe('sr-only');
    expect(s.textContent).toBe('');
  });
});

describe('MIX-2832 wynik i kalendarz', () => {
  it('wynik | harmonogram obok siebie od lg, nagłówek „Umów rozmowę” nad kalendarzem', async () => {
    // MIX-3996: sonda kalendarza bez sieci.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve()),
    );
    vi.stubEnv('VITE_MM_BOOKING_EMBED', '1');
    vi.stubEnv('VITE_MM_LEAD_CONFIG', '1');
    vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', '1');
    renderPage();
    await fillAndSubmit('Wyślij i umów rozmowę');
    const result = await screen.findByTestId('calc-result', {}, { timeout: 5000 });
    expect(cls(result)).toContain('lg:grid-cols-2');
    expect(result.children).toHaveLength(2);
    expect(norm(screen.getByTestId('calc-result-price'))).toBe('12 000 – 18 000 zł');
    const head = screen.getByRole('heading', { level: 2, name: /Twój projekt/ });
    await waitFor(() => expect(head).toHaveFocus());
    const side = result.children[1] as HTMLElement;
    const block = within(side).getByTestId('calc-booking-block');
    expect(within(block).getByRole('heading', { name: 'Umów rozmowę' })).toBeInTheDocument();
    expect(within(block).getByTestId('booking-embed')).toBeInTheDocument();
    expect(side.lastElementChild).toBe(screen.getByTestId('new-client-timeline'));
    // MIX-3996: kalendarz widoczny = bez osobnego przycisku.
    expect(within(result).queryByRole('link', { name: /Umów rozmowę/ })).toBeNull();
    expect(within(result).getByRole('button', { name: 'Policz jeszcze raz' })).toBeInTheDocument();
  });

  it('bez harmonogramu i osi: jedna karta wyniku, bez nagłówka „Umów rozmowę” (zostaje link)', async () => {
    renderPage();
    await fillAndSubmit();
    const result = await screen.findByTestId('calc-result', {}, { timeout: 5000 });
    expect(result.getAttribute('class')).toBeNull();
    expect(within(result).queryByRole('heading', { name: 'Umów rozmowę' })).toBeNull();
    expect(within(result).getByRole('link', { name: /Umów rozmowę/ })).toBeInTheDocument();
  });
});

describe('MIX-2832 uwagi weryfikatora MIX-2793', () => {
  // W7: „Umów rozmowę” z wyniku niesie konfigurację (handoff) w stanie historii do /contact/.
  it('W7: link „Umów rozmowę” z wyniku niesie state z odpowiedziami i widełkami do /contact/', async () => {
    vi.stubEnv('VITE_MM_RESULT_CONTACT', '1');
    renderPage();
    await fillAndSubmit();
    const result = await screen.findByTestId('calc-result', {}, { timeout: 5000 });
    expect(result.textContent).toContain('Twoje odpowiedzi i widełki przeniesiemy');
    fireEvent.click(within(result).getByRole('link', { name: /Umów rozmowę/ }));
    const raw = JSON.parse((await screen.findByTestId('contact-state')).textContent ?? 'null');
    expect(raw).not.toBeNull();
    expect(Object.keys(raw)).toEqual([HANDOFF_KEY]);
    const handoff = readHandoff(raw);
    expect(handoff?.email).toBe('jan@firma.pl');
    const text = (handoff?.text ?? '').replace(/\s/g, ' ');
    expect(text).toContain('Jaki jest cel projektu?');
    expect(text).toContain('Sklep');
    expect(text).toContain('12 000 – 18 000 zł');
  });

  it('W7 bliźniak: przełącznik wyniku z kontaktem wyłączony = link bez stanu (jak dziś)', async () => {
    vi.stubEnv('VITE_MM_RESULT_CONTACT', '');
    renderPage();
    await fillAndSubmit();
    const result = await screen.findByTestId('calc-result', {}, { timeout: 5000 });
    expect(result.textContent).not.toContain('Twoje odpowiedzi i widełki przeniesiemy');
    fireEvent.click(within(result).getByRole('link', { name: /Umów rozmowę/ }));
    expect((await screen.findByTestId('contact-state')).textContent).toBe('null');
  });

  // W11: klauzula na białej karcie w tonie jasnym (ciemny tekst); ton navy = biały tekst na bieli.
  it('W11: klauzula RODO na kroku kontaktu ma ciemny tekst, bez text-white', async () => {
    vi.stubEnv('VITE_RODO_KLAUZULA', '1');
    renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    const rodo = await screen.findByTestId('rodo-klauzula-krotka');
    expect(rodo.closest('.bg-white')).not.toBeNull();
    expect(cls(rodo)).toContain('text-gray-700');
    expect(rodo.outerHTML).not.toMatch(/text-white/);
    const link = within(rodo).getByRole('link');
    expect(cls(link)).toContain('text-secondary');
    expect(cls(link)).not.toContain('text-primary');
  });
});
