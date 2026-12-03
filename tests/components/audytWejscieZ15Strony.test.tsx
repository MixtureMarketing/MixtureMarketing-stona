// MIX-2585 (K3, uwaga 2 weryfikatora MIX-2579): przy wyłączonej fladze VITE_MM_AUDYT_NA_ZYWO
// każda z 16 stron usług z pasem T15 ma DOKŁADNIE ten sam DOM co na bazie sprzed Z15 (61e11e3,
// dev przed scaleniem MIX-2579). Pas wyłączony zwraca null, ale opakowanie pasa na stronie (np.
// `<div className="py-8"><AudytWejscieSekcja /></div>`) zostawiłoby pusty element — ten test go łapie.
// Wzorzec `tests/fixtures/strony-z15-off.json` (sha256 i długość znormalizowanego innerHTML)
// zapisał TEN SAM plik testu uruchomiony na bazie (bez importów nowego kodu, żeby dał się tam
// uruchomić). Brak wzorca = test czerwony (bez cichego zapisu); zapis tylko jawnie:
// M2585_ZAPISZ_WZORZEC=1. Zmiana treści strony = świadoma aktualizacja wzorca w tym samym commicie.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ModalProvider } from '../../context/ModalContext';
import { NotificationProvider } from '../../context/NotificationContext';

// CMS (Sanity) poza testem: odczyty cennika nigdy się nie kończą (stały stan „bez danych CMS”),
// lista artykułów pusta; powiązane artykuły = znacznik. LazyHydrate renderuje dzieci od razu, więc
// odcisk obejmuje też sekcje leniwe (pasy stoją także między nimi).
vi.mock('../../services/cmsService', () => ({
  cmsService: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'getArticles' ? () => Promise.resolve([]) : () => new Promise(() => {}),
    },
  ),
}));
// Budowniczy adresów obrazów Sanity: każda metoda łańcucha zwraca łańcuch, url() stały adres
// (wspólny mock z tests/setup.ts nie zna `.auto()`, którego używa urlFor).
vi.mock('@sanity/image-url', () => {
  const STALY = 'test-image-url';
  const lancuch: Record<string, unknown> = new Proxy(
    {},
    { get: (_t, k) => (k === 'url' || k === 'toString' ? () => STALY : () => lancuch) },
  );
  return { default: () => ({ image: () => lancuch }) };
});
// jsdom nie ma ResizeObservera (nagłówki i silniki wizualne go używają) — obserwator bez zdarzeń.
class ObserwatorBezZdarzen {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ObserwatorBezZdarzen);
vi.mock('../../components/articles/RelatedArticles', async () => {
  const R = await import('react');
  return { default: () => R.createElement('div', { 'data-mock': 'related' }) };
});
vi.mock('../../components/common/LazyHydrate', async () => {
  const R = await import('react');
  return {
    default: ({ children }: { children: React.ReactNode }) =>
      R.createElement(R.Fragment, null, children),
  };
});

const WZORZEC = path.resolve(__dirname, '../fixtures/strony-z15-off.json');
const TEKST = 'Sprawdź swoją stronę w minutę';
const ZAPIS = process.env.M2585_ZAPISZ_WZORZEC === '1';

/** 16 stron z pasem T15 (MIX-2579): plik komponentu i adres. */
const STRONY: Array<[string, string]> = [
  ['WebDevelopment', '/web-development/'],
  ['Ecommerce', '/web-development/ecommerce/'],
  ['LandingPage', '/web-development/landing-page/'],
  ['CorporateWebsite', '/web-development/corporate/'],
  ['CustomWebApp', '/web-development/custom-app/'],
  ['AiSystemsApps', '/web-development/systemy-ai-aplikacje/'],
  ['Marketing', '/marketing/'],
  ['GoogleAds', '/marketing/google-ads/'],
  ['MetaAds', '/marketing/meta-ads/'],
  ['MarketingSeo', '/marketing/seo/'],
  ['Analytics', '/marketing/analytics/'],
  ['DesignBranding', '/design/'],
  ['BrandIdentity', '/design/branding/'],
  ['UiUxDesign', '/design/ui-ux/'],
  ['PrintDesign', '/design/print/'],
  ['VisualAudit', '/design/visual-audit/'],
];

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
});

/** Identyfikatory useId zależą od licznika globalnego (kolejność renderów w pliku) — normalizacja. */
const normalizuj = (html: string) =>
  html.replace(/:r[0-9a-z]+:|«r[0-9a-z]+»|_r_[0-9a-z]+_/g, ':rX:');
const odcisk = (html: string) => ({
  dlugosc: html.length,
  sha256: crypto.createHash('sha256').update(html).digest('hex'),
});

/** Render strony i czekanie, aż DOM przestanie się zmieniać (4 odczyty po 150 ms bez zmian). */
async function domStrony(plik: string, adres: string): Promise<{ html: string; c: HTMLElement }> {
  const mod = (await import(`../../components/pages/${plik}.tsx`)) as { default: React.FC };
  const Strona = mod.default;
  const { container } = render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[adres]}>
        <NotificationProvider>
          <ModalProvider>
            <Strona />
          </ModalProvider>
        </NotificationProvider>
      </MemoryRouter>
    </HelmetProvider>,
  );
  let poprzedni = '';
  let stabilne = 0;
  for (let i = 0; i < 80 && stabilne < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    const teraz = container.innerHTML;
    stabilne = teraz === poprzedni ? stabilne + 1 : 0;
    poprzedni = teraz;
  }
  expect(stabilne, `${plik}: DOM nie ustabilizował się`).toBe(4);
  return { html: normalizuj(container.innerHTML), c: container };
}

function wzorzec(): Record<string, { dlugosc: number; sha256: string }> {
  expect(fs.existsSync(WZORZEC), `brak wzorca ${WZORZEC}`).toBe(true);
  return JSON.parse(fs.readFileSync(WZORZEC, 'utf8'));
}

describe('Z15 K2/MIX-2585 K3: flaga wyłączona — DOM 16 stron usług = baza sprzed Z15', () => {
  for (const [plik, adres] of STRONY) {
    for (const raw of [undefined, '0']) {
      it(`${plik} (${adres}), VITE_MM_AUDYT_NA_ZYWO=${JSON.stringify(raw)}: odcisk = wzorzec bazy`, async () => {
        if (raw !== undefined) vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', raw);
        const { html, c } = await domStrony(plik, adres);
        // Strona naprawdę się wyrenderowała (nie granica błędu ani pusty kontener).
        expect(c.querySelector('h1'), `${plik}: brak h1`).not.toBeNull();
        expect(html.length).toBeGreaterThan(5000);
        expect(html).not.toContain(TEKST);
        if (ZAPIS && raw === undefined) {
          const stary = fs.existsSync(WZORZEC)
            ? (JSON.parse(fs.readFileSync(WZORZEC, 'utf8')) as Record<string, unknown>)
            : {};
          fs.mkdirSync(path.dirname(WZORZEC), { recursive: true });
          const nowy = { ...stary, [plik]: odcisk(html) };
          const posortowany = Object.fromEntries(
            Object.keys(nowy)
              .sort()
              .map((k) => [k, nowy[k]]),
          );
          fs.writeFileSync(WZORZEC, JSON.stringify(posortowany, null, 2) + '\n');
          process.stdout.write(`M2585WZORZEC ${plik} ${JSON.stringify(odcisk(html))}\n`);
        }
        expect(odcisk(html)).toEqual(wzorzec()[plik]);
      });
    }
  }
});

describe('MIX-2585 K3: kontrola uprzęży — flaga włączona daje pas i inny odcisk', () => {
  for (const [plik, adres] of STRONY) {
    it(`${plik}: flaga=1 → co najmniej 1 pas T15, odcisk ≠ wzorzec bazy`, async () => {
      vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
      const { html, c } = await domStrony(plik, adres);
      const pasy = c.querySelectorAll('[data-testid="audyt-wejscie-sekcja"]');
      expect(pasy.length).toBeGreaterThanOrEqual(1);
      expect(html).toContain(TEKST);
      expect(odcisk(html).sha256).not.toBe(wzorzec()[plik].sha256);
    });
  }
});
