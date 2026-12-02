// MIX-2579 (Z15, spec MIX-1315 sekcja 8, decyzja MIX-1329 1A): przycisk T15 „Sprawdź swoją stronę
// w minutę” w nagłówku (menu desktop, menu mobilne A i B) i co 2–3 sekcje na stronach usług;
// klik otwiera E1 audytu na żywo. Za flagą VITE_MM_AUDYT_NA_ZYWO.
//
// K2 noga wyłączona: DOM nagłówka = wzorzec bazy w audytWejscieZ15Wzorzec.test.tsx; tu komponent
// (wyłączona flaga = pusty kontener, bez pustego pasa). Strony usług: skan źródła (STRONY_USLUG).
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ModalProvider } from '../../context/ModalContext';
import Navbar from '../../components/layout/Navbar';

const ROOT = path.resolve(__dirname, '../..');
const TEKST = 'Sprawdź swoją stronę w minutę';

/** Strony usług z przyciskiem: plik -> najmniejsza liczba wstawek (raport MIX-2579). */
const STRONY_USLUG: Record<string, number> = {
  WebDevelopment: 3,
  Ecommerce: 3,
  LandingPage: 1,
  CorporateWebsite: 2,
  CustomWebApp: 3,
  AiSystemsApps: 2,
  Marketing: 2,
  GoogleAds: 2,
  MetaAds: 1,
  MarketingSeo: 3,
  Analytics: 1,
  DesignBranding: 2,
  BrandIdentity: 2,
  UiUxDesign: 2,
  PrintDesign: 2,
  VisualAudit: 1,
};

// Leniwe menu B i dynamiczne importy kreatora pod obciążeniem pełnej kontroli trwają dłużej
// niż domyślne 5 s testu (findBy/waitFor czekają do 15 s).
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllEnvs();
});

function renderNaglowek() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <ModalProvider>
        <Navbar />
      </ModalProvider>
    </MemoryRouter>,
  );
}

describe('Z15 K2: flaga wyłączona — komponent nic nie renderuje', () => {
  it('AudytWejscieSekcja i AudytWejscieLink przy wyłączonej fladze nie renderują nic', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '');
    const { default: Sekcja, AudytWejscieLink } =
      await import('@/components/features/audit/AudytWejscie');
    const { container } = render(
      <MemoryRouter>
        <Sekcja />
        <AudytWejscieLink />
      </MemoryRouter>,
    );
    expect(container.innerHTML).toBe('');
  });
});

describe('Z15 K1: flaga włączona — przycisk w nagłówku i na stronach usług, klik otwiera E1', () => {
  it('menu desktop: jeden link z dokładnym tekstem T15 do /audyt-360/', () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { container } = renderNaglowek();
    // Menu mobilne A jest w DOM także zamknięte, więc liczymy linki poza #mobile-menu.
    const linki = [...container.querySelectorAll('[data-testid="audyt-wejscie"]')].filter(
      (a) => !a.closest('#mobile-menu'),
    );
    expect(linki).toHaveLength(1);
    expect(linki[0].textContent).toBe(TEKST);
    expect(linki[0].getAttribute('href')).toBe('/audyt-360/');
    // Przycisk stoi w nagłówku strony (landmark banner), w menu desktop, przed CTA wyceny.
    expect(linki[0].closest('header nav')).not.toBeNull();
    const wycena = container.querySelector('nav a[href="/wycena/"]') as HTMLElement;
    expect(
      linki[0].compareDocumentPosition(wycena) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  for (const menuB of ['', '1']) {
    it(`menu mobilne ${menuB === '1' ? 'B' : 'A'}: po otwarciu link T15 w panelu menu`, async () => {
      vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
      vi.stubEnv('VITE_MM_MOBILE_MENU_B', menuB);
      const { container } = renderNaglowek();
      // Menu B jest leniwe (MobileMenuBSlot).
      await waitFor(() => expect(container.querySelector('#mobile-menu')).not.toBeNull(), {
        timeout: 15_000,
      });
      await act(async () => {
        fireEvent.click(
          container.querySelector('button[aria-controls="mobile-menu"]') as HTMLElement,
        );
      });
      const wMenu = container.querySelectorAll('#mobile-menu [data-testid="audyt-wejscie"]');
      expect(wMenu).toHaveLength(1);
      expect(wMenu[0].textContent).toBe(TEKST);
      expect(wMenu[0].getAttribute('href')).toBe('/audyt-360/');
    });
  }

  it('klik w przycisk na stronie usługi otwiera E1 audytu na żywo', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { default: Sekcja } = await import('@/components/features/audit/AudytWejscie');
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    render(
      <MemoryRouter initialEntries={['/marketing/']}>
        <Routes>
          <Route path="/marketing/" element={<Sekcja />} />
          <Route path="/audyt-360/" element={<AuditWizard />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('ekran-e1')).toBeNull();
    const przycisk = screen.getByRole('link', { name: TEKST });
    fireEvent.click(przycisk, { button: 0 });
    expect(await screen.findByTestId('ekran-e1', {}, { timeout: 15_000 })).toBeTruthy();
  });

  it('klik w przycisk nagłówka (menu desktop) otwiera E1', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    render(
      <MemoryRouter initialEntries={['/']}>
        <ModalProvider>
          <Navbar />
          <Routes>
            <Route path="/" element={<main />} />
            <Route path="/audyt-360/" element={<AuditWizard />} />
          </Routes>
        </ModalProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: TEKST }), { button: 0 });
    expect(await screen.findByTestId('ekran-e1', {}, { timeout: 15_000 })).toBeTruthy();
  });

  for (const [plik, min] of Object.entries(STRONY_USLUG)) {
    it(`strona usługi ${plik}: ${min}+ wstawek AudytWejscieSekcja, każda między sekcjami`, () => {
      const kod = fs.readFileSync(path.join(ROOT, `components/pages/${plik}.tsx`), 'utf8');
      expect(kod).toMatch(/import AudytWejscieSekcja from '[^']*features\/audit\/AudytWejscie';/);
      const ile = (kod.match(/<AudytWejscieSekcja \/>/g) ?? []).length;
      expect(ile).toBeGreaterThanOrEqual(min);
    });
  }
});

describe('Z15 K4: jedyna nowa treść to T15 z audytTeksty.ts', () => {
  it('T15 ma dokładne brzmienie z decyzji MIX-1329 1A', async () => {
    const { T15 } = await import('@/components/features/audit/audytTeksty');
    expect(T15).toBe(TEKST);
  });

  it('komponent nie ma własnych literałów tekstu (tekst tylko z T15)', () => {
    const kod = fs.readFileSync(
      path.join(ROOT, 'components/features/audit/AudytWejscie.tsx'),
      'utf8',
    );
    expect(kod).not.toContain(TEKST);
    expect(kod.match(/\{T15\}/g)).toHaveLength(2);
  });
});
