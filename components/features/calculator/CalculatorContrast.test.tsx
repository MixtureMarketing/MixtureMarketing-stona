// MIX-1937 / MIX-2832: kontrast kalkulatora /wycena/ w jedynym, jasnym wyglądzie (układ A).
// axe nie liczy kontrastu tekstu na gradiencie tła ani w elemencie z samym znakiem nietekstowym
// (strzałka). Dlatego: pigułka ma jednolite tło z kontrastem ≥ 4,5:1, strzałki są ikonami SVG.
// MIX-2832 na jasnym tle (biała karta, strona bg-gray-50): biały tekst tylko na pigułce/indygo
// (albo na czerwonym znaczku błędu), primary (#61b6de) nigdy jako tekst, żadnych szarości jaśniejszych
// niż gray-600 (gray-100…500), żadnych granatowych teł; każdy kolor tekstu z listy dozwolonych
// (fail-closed: nieznany kolor = błąd) i z kontrastem ≥ 4,5:1 na bieli i na bg-gray-50.
// Atrapy API i Turnstile jak w CalculatorFrames.test.tsx (MIX-1894).
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

import PublicCalculator from './PublicCalculator';
import WycenaCalculator from '../../pages/WycenaCalculator';
import { CALC_UI } from './calcUi';

// Wszystkie przełączniki kalkulatora włączone (jak Preview): pasek ceny, kolumna, podgląd, link,
// wynik z kontaktem, harmonogram, oś czasu, klauzula RODO.
const ALL_ON = [
  'VITE_MM_LIVE_PRICE_BAR',
  'VITE_MM_CONFIG_PREVIEW',
  'VITE_MM_CONFIG_LINK',
  'VITE_MM_RESULT_CONTACT',
  'VITE_MM_LEAD_CONFIG',
  'VITE_MM_BOOKING_EMBED',
  'VITE_MM_NEW_CLIENT_TIMELINE',
  'VITE_RODO_KLAUZULA',
];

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
  for (const f of ALL_ON) vi.stubEnv(f, '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
});
vi.setConfig({ testTimeout: 30_000 });

// Kontrast WCAG 2.x (luminancja względna sRGB).
const lum = (hex: string) => {
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const l = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const tokens = (cls: string | null) => (cls ?? '').split(/\s+/).filter(Boolean);

/**
 * Dozwolone kolory tekstu na jasnym tle (index.css @theme i paleta Tailwind v4 w sRGB):
 * granat, tusz, akcent AA, indygo, czerwienie błędów i placeholder. Spoza listy = błąd.
 */
const TEXT_ON_LIGHT: Record<string, string> = {
  dark: '213261',
  'gray-700': '364153',
  'accent-dark': '2d739a',
  secondary: '3f3d91',
  'red-700': 'c10007',
  'red-800': '9f0712',
  '[#6b7280]': '6b7280',
};
const LIGHT_BGS = ['ffffff', 'f9fafb']; // biel, gray-50 (czerwienie także na red-50, alert)
/** Tła, na których wolno biały tekst (pigułka, indygo, czerwony znaczek błędu). */
const DARK_CHIP = /^bg-(?:\[#4D4B9F\]|secondary|red-700)$/;
const SIZE_OR_ALIGN =
  /^(?:xs|sm|base|lg|xl|[2-9]xl|left|right|center|start|end|justify|\[\d+(?:\.\d+)?(?:px|rem)\])$/;

/** Kolory tekstu (`text-*`, także z wariantami hover:/placeholder:) w klasach elementu. */
const textColors = (el: Element) =>
  tokens(el.getAttribute('class'))
    .map((t) => t.split(':').pop()!)
    .filter((t) => t.startsWith('text-'))
    .map((t) => t.slice(5))
    .filter((t) => !SIZE_OR_ALIGN.test(t));

/** Naruszenia reguł jasnego tła w poddrzewie (puste = OK). */
const violations = (root: Element) => {
  const out: string[] = [];
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    const cls = el.getAttribute('class') ?? '';
    const tag = `${el.tagName.toLowerCase()}.${tokens(cls).slice(0, 4).join('.')}`;
    if (/(?:^|\s)(?:[\w-]+:)*bg-(?:deep-dark|\[#0d1529\]|white\/|black\/)/.test(cls))
      out.push(`${tag}: ciemne/przezroczyste tło`);
    for (const c of textColors(el)) {
      if (c === 'white' || c.startsWith('white/')) {
        const chip = [el, el.parentElement].some((e) =>
          tokens(e?.getAttribute('class') ?? null).some((t) => DARK_CHIP.test(t)),
        );
        if (!chip) out.push(`${tag}: text-${c} poza pigułką/indygo`);
      } else if (c.startsWith('primary')) out.push(`${tag}: text-${c} (primary jako tekst)`);
      else if (/^gray-[1-5]00/.test(c)) out.push(`${tag}: text-${c} (szarość jaśniejsza niż 600)`);
      else if (!(c in TEXT_ON_LIGHT)) out.push(`${tag}: text-${c} spoza listy dozwolonych`);
    }
  }
  return out;
};

const renderPage = () =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={['/wycena/']}>
        <WycenaCalculator />
      </MemoryRouter>
    </HelmetProvider>,
  );

describe('MIX-2832: kolory tekstu na jasnym tle', () => {
  it('lista dozwolonych kolorów: każdy ≥ 4,5:1 na bieli, gray-50 i red-50', () => {
    for (const [name, hex] of Object.entries(TEXT_ON_LIGHT))
      for (const bg of LIGHT_BGS)
        expect(contrast(hex, bg), `${name} na #${bg}`).toBeGreaterThanOrEqual(4.5);
    for (const name of ['red-700', 'red-800'])
      expect(contrast(TEXT_ON_LIGHT[name], 'fef2f2'), name).toBeGreaterThanOrEqual(4.5);
    // świadek: primary na bieli nie trzyma AA (dlatego nie ma go na liście)
    expect(contrast('61b6de', 'ffffff')).toBeLessThan(4.5);
  });

  it('strażnik łapie złe klasy (świadkowie: biały na bieli, primary, gray-400, ciemne tła, nieznany)', () => {
    const box = document.createElement('div');
    box.innerHTML = [
      '<p class="text-white/75">a</p>',
      '<p class="text-primary/80">b</p>',
      '<p class="text-gray-400">c</p>',
      '<div class="bg-[#0d1529]"><p class="text-dark">d</p></div>',
      '<p class="text-[#999999]">e</p>',
      '<p class="hover:text-white">f</p>',
      // biały tekst na jasnym tle z klasą bg-* (tylko pigułka/indygo/czerwony znaczek zwalniają)
      '<p class="bg-white text-white">g</p>',
      // dawne ciemne tła wyglądu granatowego i przezroczyste nakładki
      '<div class="bg-deep-dark"><p class="text-dark">h</p></div>',
      '<p class="bg-white/10 text-dark">i</p>',
    ].join('');
    expect(violations(box)).toHaveLength(9);
    box.innerHTML =
      '<a class="bg-[#4D4B9F] text-white">ok</a><span class="bg-secondary"><svg class="text-white"></svg></span>';
    expect(violations(box)).toEqual([]);
  });

  it('strona, krok pytań, błędy, krok kontaktu (klauzula, link) i wynik z kalendarzem: 0 naruszeń', async () => {
    const { container } = renderPage();
    await screen.findByText('Jaki jest cel projektu?');
    expect(violations(container)).toEqual([]);
    // błędy walidacji (alert, komunikat pola)
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    fireEvent.change(screen.getByLabelText('Twój e-mail'), { target: { value: 'jan@firma.pl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Wyślij i umów rozmowę' }));
    await waitFor(() =>
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1'),
    );
    expect(screen.getByTestId('calc-question')).toHaveAttribute('data-invalid', 'true');
    expect(violations(container)).toEqual([]);
    // krok kontaktu z klauzulą RODO, linkiem do konfiguracji i podglądem
    fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    await screen.findByTestId('rodo-klauzula-krotka');
    expect(screen.getByTestId('config-link')).toBeInTheDocument();
    expect(screen.getByTestId('config-preview')).toBeInTheDocument();
    expect(violations(container)).toEqual([]);
    // wynik z harmonogramem i osią czasu
    fireEvent.click(screen.getByRole('button', { name: 'Wyślij i umów rozmowę' }));
    await screen.findByTestId('calc-result', {}, { timeout: 5000 });
    expect(screen.getByTestId('booking-embed')).toBeInTheDocument();
    expect(screen.getByTestId('new-client-timeline')).toBeInTheDocument();
    expect(violations(container)).toEqual([]);
  });

  it('kolumna i pasek ceny w stanach liczenia i problemu, nakładka „liczę”: 0 naruszeń', async () => {
    for (const status of ['loading', 'error', 'captcha'] as const) {
      live = { status, priceRange: { min: 1000, max: 2000 } };
      const { container, unmount } = render(
        <MemoryRouter>
          <PublicCalculator />
        </MemoryRouter>,
      );
      await screen.findByText('Jaki jest cel projektu?');
      expect(screen.getByTestId('live-price-bar')).toBeInTheDocument();
      expect(violations(container), status).toEqual([]);
      unmount();
    }
    submitPublicQuote.mockReturnValue(new Promise(() => {}));
    const { container } = render(
      <MemoryRouter>
        <PublicCalculator />
      </MemoryRouter>,
    );
    await screen.findByText('Jaki jest cel projektu?');
    fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
    fireEvent.change(screen.getByLabelText('Twój e-mail'), { target: { value: 'jan@firma.pl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Wyślij i umów rozmowę' }));
    await screen.findByText('Liczę Twoje widełki…');
    expect(violations(container)).toEqual([]);
  });

  it('nieaktualna cena przygaszona najwyżej do opacity-75 (granat na bieli ≥ 4,5:1)', async () => {
    live = { status: 'loading', priceRange: { min: 1000, max: 2000 } };
    const { container } = render(
      <MemoryRouter>
        <PublicCalculator />
      </MemoryRouter>,
    );
    await screen.findByText('Jaki jest cel projektu?');
    const dim = [...container.querySelectorAll('[class*="opacity-"]')].flatMap((e) =>
      tokens(e.getAttribute('class')).filter((t) => /^opacity-\d+$/.test(t)),
    );
    expect(dim.length).toBeGreaterThan(0);
    for (const t of dim) expect(Number(t.slice(8))).toBeGreaterThanOrEqual(75);
    // granat #213261 przy krycie 0,75 na bieli
    const mix = [0x21, 0x32, 0x61].map((v) => Math.round(0.75 * v + 0.25 * 255));
    const hex = mix.map((v) => v.toString(16).padStart(2, '0')).join('');
    expect(contrast(hex, 'ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});

/** Teksty w przyciskach i linkach kalkulatora złożone wyłącznie ze znaków nietekstowych (→, ←). */
const symbolOnlyTexts = (root: Element) => {
  const out: string[] = [];
  for (const el of Array.from(root.querySelectorAll('button, a'))) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = (n.textContent || '').trim();
      if (t && !/[\p{L}\p{N}]/u.test(t)) out.push(`${el.textContent?.trim()}: "${t}"`);
    }
  }
  return out;
};
const primaryHasIcon = (name: RegExp) =>
  screen.getByRole('button', { name }).querySelector('svg[aria-hidden="true"]') !== null;

describe('MIX-1937: kontrast liczalny dla axe', () => {
  it('pigułka: jednolite tło bez gradientu, biały tekst ≥ 4,5:1, kolor w zakresie dawnego gradientu', () => {
    const t = tokens(CALC_UI.btnPrimary);
    expect(t.filter((x) => /gradient|^from-|^via-|^to-/.test(x))).toEqual([]);
    expect(t).toContain('text-white');
    const bg = t.map((x) => /^bg-\[#([0-9a-fA-F]{6})\]$/.exec(x)?.[1]).filter(Boolean) as string[];
    expect(bg).toHaveLength(1);
    expect(contrast(bg[0], 'ffffff')).toBeGreaterThanOrEqual(4.5);
    // Dla oka bez zmiany: każdy kanał między #3f3d91 (secondary) a #5A58AD.
    const ch = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [lo, hi, c] = [ch('3f3d91'), ch('5a58ad'), ch(bg[0])];
    c.forEach((v, i) => {
      expect(v).toBeGreaterThanOrEqual(lo[i]);
      expect(v).toBeLessThanOrEqual(hi[i]);
    });
  });

  it('strzałki w Dalej / Wstecz / Umów rozmowę to ikony SVG, nie znaki tekstu (każdy krok i wynik)', async () => {
    vi.stubEnv('VITE_MM_LEAD_CONFIG', '');
    vi.stubEnv('VITE_MM_BOOKING_EMBED', '');
    const { container } = render(
      <MemoryRouter>
        <PublicCalculator />
      </MemoryRouter>,
    );
    await screen.findByText('Jaki jest cel projektu?');
    expect(symbolOnlyTexts(container)).toEqual([]);
    expect(primaryHasIcon(/^Dalej$/)).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /Sklep/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
    await screen.findByText('Ile wersji językowych?');
    expect(symbolOnlyTexts(container)).toEqual([]);
    const back = screen.getByRole('button', { name: /^Wstecz$/ });
    expect(back.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
    fireEvent.change(screen.getByLabelText('Twój e-mail'), { target: { value: 'jan@firma.pl' } });
    expect(symbolOnlyTexts(container)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Poznaj widełki' }));
    const cta = await screen.findByRole('link', { name: /Umów rozmowę/ });
    expect(cta.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(symbolOnlyTexts(container)).toEqual([]);
  });
});
