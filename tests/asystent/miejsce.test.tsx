import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CookieBanner from '@/components/features/CookieBanner';
import { pilnujMiejsca } from '@/components/features/asystent/miejsce';
import { uruchomCzat, type Czat } from '@/components/features/asystent/uruchom';

vi.mock('@/utils/analytics', async (oryginal) => ({
  ...(await oryginal<typeof import('@/utils/analytics')>()),
  applyConsent: vi.fn(),
}));

/** jsdom nie liczy układu: wysokości banera i paska podajemy z atrybutu testowego. */
let wysokosci: { baner: number; pasek: number };
let czat: Czat | undefined;

const kontener = () => document.querySelector<HTMLElement>('[data-mm-asystent]')!;
const dol = () => kontener().style.getPropertyValue('--mm-czat-dol');
const widok = () => kontener().style.getPropertyValue('--mm-czat-widok');
const styl = () =>
  [...kontener().querySelector('asystent-czat')!.shadowRoot!.querySelectorAll('style')]
    .map((s) => s.textContent)
    .join('\n');

const dodaj = (atrybuty: Record<string, string>) => {
  const e = document.createElement('div');
  for (const [n, v] of Object.entries(atrybuty)) e.setAttribute(n, v);
  document.body.appendChild(e);
  return e;
};
const baner = () => dodaj({ role: 'region', 'aria-label': 'Baner plików cookies' });
const pasek = () => dodaj({ 'data-sticky-bar-panel': '' });

beforeEach(() => {
  localStorage.clear();
  wysokosci = { baner: 300, pasek: 68 };
  vi.stubGlobal('innerHeight', 640);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.getAttribute('aria-label') === 'Baner plików cookies') return wysokosci.baner;
    if (this.hasAttribute('data-sticky-bar-panel')) return wysokosci.pasek;
    return 0;
  });
});
afterEach(() => {
  czat?.zniszcz();
  czat = undefined;
  document.body.innerHTML = '';
  delete document.body.dataset.stickyMobileBar;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('przycisk czatu a dół ekranu', () => {
  it('reguła trafia w przycisk rdzenia i stoi po jego stylu', () => {
    czat = uruchomCzat();
    const korzen = kontener().querySelector('asystent-czat')!.shadowRoot!;
    expect(korzen.querySelector('button.uruchom')).not.toBeNull();
    const css = styl();
    expect(css).toContain(
      '.uruchom{bottom:var(--mm-czat-dol,16px);visibility:var(--mm-czat-widok,visible)}',
    );
    expect(css.indexOf('var(--mm-czat-dol')).toBeGreaterThan(css.indexOf('bottom:16px'));
    expect([dol(), widok()]).toEqual(['16px', 'visible']);
  });

  it('staje nad prawdziwym banerem zgód i wraca po jego zamknięciu', async () => {
    czat = uruchomCzat();
    render(
      <MemoryRouter>
        <CookieBanner />
      </MemoryRouter>,
    );
    const odrzuc = await screen.findByRole('button', { name: 'Odrzuć opcjonalne' });
    await vi.waitFor(() => expect(dol()).toBe('308px'));
    expect(widok()).toBe('visible');
    odrzuc.click();
    await vi.waitFor(() => expect(dol()).toBe('16px'));
  });

  it('staje nad paskiem tylko, gdy pasek jest pokazany', async () => {
    pasek();
    czat = uruchomCzat();
    expect(dol()).toBe('16px');
    document.body.dataset.stickyMobileBar = 'true';
    await vi.waitFor(() => expect(dol()).toBe('76px'));
    delete document.body.dataset.stickyMobileBar;
    await vi.waitFor(() => expect(dol()).toBe('16px'));
  });

  it('pasek ukryty na komputerze (wysokość 0) nie podnosi przycisku', () => {
    wysokosci.pasek = 0;
    pasek();
    document.body.dataset.stickyMobileBar = 'true';
    czat = uruchomCzat();
    expect(dol()).toBe('16px');
  });

  it('baner i pasek naraz: liczy wyższy', () => {
    baner();
    pasek();
    document.body.dataset.stickyMobileBar = 'true';
    czat = uruchomCzat();
    expect(dol()).toBe('308px');
  });

  it('bez miejsca przycisk się chowa; po zmianie rozmiaru okna wraca', async () => {
    wysokosci.baner = 497; // 497 + 8 + 56 + 80 = 641 > 640
    baner();
    czat = uruchomCzat();
    expect(widok()).toBe('hidden');
    vi.stubGlobal('innerHeight', 641);
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(widok()).toBe('visible'));
    expect(dol()).toBe('505px');
  });

  it('po zniszcz() nie mierzy dalej; kontener bez widżetu to pusta funkcja', async () => {
    czat = uruchomCzat();
    const stary = kontener();
    czat.zniszcz();
    czat = undefined;
    baner();
    window.dispatchEvent(new Event('resize'));
    await new Promise((r) => requestAnimationFrame(r));
    expect(stary.style.getPropertyValue('--mm-czat-dol')).toBe('16px');
    expect(() => pilnujMiejsca(document.createElement('div'))()).not.toThrow();
  });
});
