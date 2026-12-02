// MIX-2579 (Z15) K2, noga wyłączona: przy wyłączonej fladze VITE_MM_AUDYT_NA_ZYWO cały <header>
// (menu desktop i menu mobilne A albo B, zamknięte i otwarte) ma DOKŁADNIE ten sam DOM co na bazie
// 0b0905a. Wzorzec `tests/fixtures/naglowek-z15-off.json` zapisał TEN SAM plik testu uruchomiony
// na bazie (bez importów nowego kodu, żeby dał się tam uruchomić). Brak wzorca = test czerwony
// (bez cichego zapisu); zapis tylko jawnie: M2579_ZAPISZ_WZORZEC=1.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ModalProvider } from '../../context/ModalContext';
import Navbar from '../../components/layout/Navbar';

const WZORZEC = path.resolve(__dirname, '../fixtures/naglowek-z15-off.json');
const TEKST = 'Sprawdź swoją stronę w minutę';

// Leniwe menu B i dynamiczne importy kreatora pod obciążeniem pełnej kontroli trwają dłużej
// niż domyślne 5 s testu (findBy/waitFor czekają do 15 s).
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Nagłówek zamknięty i z otwartym menu mobilnym (outerHTML całego <header>). */
async function zrzutNaglowka(): Promise<{ closed: string; open: string }> {
  const { container } = render(
    <MemoryRouter initialEntries={['/']}>
      <ModalProvider>
        <Navbar />
      </ModalProvider>
    </MemoryRouter>,
  );
  // Menu B jest leniwe (MobileMenuBSlot): czekamy, aż #mobile-menu będzie w DOM.
  await waitFor(() => expect(container.querySelector('#mobile-menu')).not.toBeNull(), {
    timeout: 15_000,
  });
  const header = () => container.querySelector('header') as HTMLElement;
  const closed = header().outerHTML;
  await act(async () => {
    fireEvent.click(container.querySelector('button[aria-controls="mobile-menu"]') as HTMLElement);
  });
  return { closed, open: header().outerHTML };
}

describe('Z15 K2: flaga wyłączona — nagłówek bez przycisku i DOM jak w bazie', () => {
  for (const menuB of ['', '1']) {
    for (const raw of [undefined, '', '0', 'true', ' 1']) {
      it(`menu B=${JSON.stringify(menuB)}, VITE_MM_AUDYT_NA_ZYWO=${JSON.stringify(raw)}: DOM = wzorzec bazy`, async () => {
        vi.stubEnv('VITE_MM_MOBILE_MENU_B', menuB);
        if (raw !== undefined) vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', raw);
        const now = await zrzutNaglowka();
        const klucz = menuB === '1' ? 'menuB' : 'menuA';
        // Wzorzec ma sens tylko z wyrenderowanym menu właściwego wariantu.
        expect(now.open.includes('mmb')).toBe(menuB === '1');
        if (process.env.M2579_ZAPISZ_WZORZEC === '1' && raw === undefined) {
          const stary = fs.existsSync(WZORZEC)
            ? (JSON.parse(fs.readFileSync(WZORZEC, 'utf8')) as Record<string, unknown>)
            : {};
          fs.mkdirSync(path.dirname(WZORZEC), { recursive: true });
          fs.writeFileSync(WZORZEC, JSON.stringify({ ...stary, [klucz]: now }, null, 1) + '\n');
        }
        expect(fs.existsSync(WZORZEC), `brak wzorca ${WZORZEC}`).toBe(true);
        const baza = JSON.parse(fs.readFileSync(WZORZEC, 'utf8')) as Record<
          string,
          { closed: string; open: string }
        >;
        expect(now.closed).toBe(baza[klucz].closed);
        expect(now.open).toBe(baza[klucz].open);
        expect(now.open).not.toContain(TEKST);
      });
    }
  }
});
