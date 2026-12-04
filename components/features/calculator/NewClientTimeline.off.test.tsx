// MIX-1816 (Z13) K2: przełącznik VITE_MM_NEW_CLIENT_TIMELINE. Wyłączony = jedna karta wyniku,
// 0 elementów osi czasu, karta wyniku taka sama dla każdej wartości „wyłączonej”. Włączony (tylko 1,
// MIX-1846) = ta sama karta wyniku plus druga kolumna z sekcją osi czasu na końcu (MIX-2832, układ A).
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PublicQuestion } from '../../../services/calculatorService';
import { isLivePriceBarEnabled, isNewClientTimelineEnabled } from './livePrice';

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
  fireEvent.click(screen.getByRole('radio', { name: 'Sklep' }));
  fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
  fireEvent.change(screen.getByLabelText('Twój e-mail'), { target: { value: 'jan@firma.pl' } });
  fireEvent.click(screen.getByRole('button', { name: 'Poznaj widełki' }));
  await waitFor(() => expect(screen.getByTestId('calc-result')).toBeInTheDocument());
  return view;
}
// Karta z widełkami = pierwsze dziecko ekranu wyniku.
const resultHtml = (c: HTMLElement) =>
  c.querySelector('[data-testid="calc-result"] > div')!.outerHTML;
const PRICE_HTML = '27&nbsp;500&nbsp;–&nbsp;53&nbsp;000&nbsp;zł';

beforeEach(() => {
  submitPublicQuote.mockReset();
  submitPublicQuote.mockResolvedValue({
    ok: true,
    result: { priceRange: { min: 27500, max: 53000 } },
  });
  vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('K2 parser przełącznika', () => {
  it('tylko 1 włącza; reszta wyłącza (także true, wielkie litery, spacje, 0, yes, on)', () => {
    expect(isNewClientTimelineEnabled('1')).toBe(true);
    for (const v of [undefined, '', '0', 'true', 'TRUE', ' 1', 'yes', 'on', 'false', 1, true, null])
      expect(isNewClientTimelineEnabled(v), String(v)).toBe(false);
  });

  it('brak zmiennej osi czasu nie dziedziczy VITE_MM_LIVE_PRICE_BAR (MIX-1885, mutant V4)', () => {
    // Zmienna osi czasu naprawdę nieustawiona (undefined), nie pusta: tylko wtedy domyślny parametr
    // parsera wspólnego sięgnąłby po VITE_MM_LIVE_PRICE_BAR.
    vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', undefined);
    vi.stubEnv('VITE_MM_LIVE_PRICE_BAR', '1');
    expect(import.meta.env.VITE_MM_NEW_CLIENT_TIMELINE).toBeUndefined();
    expect(isLivePriceBarEnabled()).toBe(true); // świadek: podstawienie zadziałało
    expect(isNewClientTimelineEnabled(undefined)).toBe(false);
    expect(isNewClientTimelineEnabled()).toBe(false);
  });
});

describe('K2 ekran wyniku', () => {
  it('wyłączony (brak, pusty, "0", "true", "TRUE", "yes"): jedna karta wyniku, ta sama dla każdej wartości, 0 osi czasu', async () => {
    let base: string | null = null;
    for (const v of ['', '0', 'true', 'TRUE', ' 1', 'yes', 'on']) {
      vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', v);
      const { container, unmount } = await reachResult();
      const html = resultHtml(container);
      if (base === null) base = html;
      expect(html).toBe(base);
      expect(html).toContain(PRICE_HTML);
      expect(screen.getByTestId('calc-result').children).toHaveLength(1);
      expect(screen.queryByTestId('new-client-timeline')).not.toBeInTheDocument();
      expect(screen.queryByText('Co dostajesz i kiedy')).not.toBeInTheDocument();
      expect(document.body.dataset.timelineCookie).toBeUndefined();
      unmount();
    }
  }, 30_000);

  it('włączony (1): ta sama karta wyniku plus kolumna z sekcją osi czasu na końcu, ceny bez zmian', async () => {
    vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', '');
    const off = await reachResult();
    const base = resultHtml(off.container);
    off.unmount();
    for (const v of ['1']) {
      vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', v);
      const { container, unmount } = await reachResult();
      expect(resultHtml(container)).toBe(base);
      expect(screen.getByTestId('calc-result').children).toHaveLength(2);
      const section = screen.getByTestId('new-client-timeline');
      expect(section.parentElement!.lastElementChild).toBe(section);
      expect(screen.getByRole('heading', { level: 2, name: 'Co dostajesz i kiedy' })).toBeVisible();
      expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
        'Tydzień 1',
        'Miesiąc 1',
        '90 dni',
      ]);
      expect(screen.getByRole('link', { name: 'Umów rozmowę' })).toBeInTheDocument();
      unmount();
    }
  }, 30_000);

  it('oś czasu nie pojawia się na formularzu (tylko na ekranie wyniku)', async () => {
    vi.stubEnv('VITE_MM_NEW_CLIENT_TIMELINE', '1');
    render(
      <MemoryRouter>
        <PublicCalculator />
      </MemoryRouter>,
    );
    await screen.findByText('Jaki jest cel projektu?');
    expect(screen.queryByTestId('new-client-timeline')).not.toBeInTheDocument();
  });
});
