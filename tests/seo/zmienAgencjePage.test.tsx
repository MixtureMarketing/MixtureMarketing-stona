// MIX-1335: podstrona „Zmień agencję” z audytem. UKRYTA do testu Jakuba (noindex, poza sitemapą,
// llms.txt i menu), używa TEGO SAMEGO kreatora i endpointu audytu co /audyt-360/ (MIX-1315),
// treść = szkic z planu do akceptacji Jakuba. Publikacja = świadoma zmiana tych testów.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ModalProvider } from '../../context/ModalContext';
import { NotificationProvider } from '../../context/NotificationContext';
import { appRoutes } from '../../config/routes';
import { routes, prerenderOnlyRoutes } from '../../routes.js';
import { checkPrerenderedPage } from '../../scripts/prerender-gate.js';
import { auditService, AuditError, type AuditOgolny } from '../../services/auditService';
import AuditInputStep from '../../components/features/audit/AuditInputStep';
import AuditStartNaZywo from '../../components/features/audit/AuditStartNaZywo';
import { E1 } from '../../components/features/audit/audytTeksty';
import { CONSENT_STORAGE_KEY } from '../../utils/consentValue';
import {
  ZMIEN_AGENCJE_CONTENT as CONTENT,
  ZMIEN_AGENCJE_PATH,
} from '../../data/content/pages/zmien-agencje';

vi.mock('../../components/features/audit/steps/AuditProgress', async () => {
  const R = await import('react');
  const Stub = ({ onComplete, isDataReady }: { onComplete: () => void; isDataReady: boolean }) => {
    R.useEffect(() => {
      if (isDataReady) onComplete();
    }, [isDataReady, onComplete]);
    return <div data-testid="postep" />;
  };
  return { default: Stub };
});
vi.mock('../../components/features/audit/steps/AuditDashboard', () => ({
  default: () => <div data-testid="szczegoly" />,
}));
vi.mock('../../components/features/contact/TurnstileWidget', async () => {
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

const root = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const SITE = 'https://sklep-testowy.pl/';
const OGOLNY: AuditOgolny = { client: { url: SITE, total_score: 72 }, audit_id: 'ab'.repeat(32) };

async function renderPage(
  entry: string | { pathname: string; state?: unknown } = ZMIEN_AGENCJE_PATH,
) {
  const { default: ZmienAgencje } = await import('../../components/pages/ZmienAgencje');
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[entry]}>
        <NotificationProvider>
          <ModalProvider>
            <ZmienAgencje />
          </ModalProvider>
        </NotificationProvider>
      </MemoryRouter>
    </HelmetProvider>,
  );
}

type Ld = { '@type'?: string; [k: string]: unknown };
const headLd = (): Ld[] =>
  Array.from(document.head.querySelectorAll('script[type="application/ld+json"]')).flatMap((s) => {
    const d = JSON.parse(s.textContent || 'null') as Ld | Ld[];
    return Array.isArray(d) ? d : [d];
  });

let track: Mock<(event: string, data?: Record<string, unknown>) => void>;
const origUrl = window.location.href;

beforeEach(() => {
  document.head.innerHTML = '';
  track = vi.fn<(event: string, data?: Record<string, unknown>) => void>();
  window.zaraz = { track, consent: { set: vi.fn() } };
  window.localStorage.setItem(
    CONSENT_STORAGE_KEY,
    JSON.stringify({ analytics: true, marketing: false }),
  );
  window.history.pushState({}, '', ZMIEN_AGENCJE_PATH);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete window.zaraz;
  window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  window.history.pushState({}, '', origUrl);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('/zmien-agencje/: trasa i ukrycie (K1)', () => {
  it('trasa jest w tabeli routingu', () => {
    expect(appRoutes.map((r) => r.path)).toContain('/zmien-agencje');
  });

  it('jest prerenderowana (prerenderOnlyRoutes), ale NIE ma jej w liście sitemapy', () => {
    expect(ZMIEN_AGENCJE_PATH).toBe('/zmien-agencje/');
    expect(prerenderOnlyRoutes).toContain(ZMIEN_AGENCJE_PATH);
    expect(routes).not.toContain(ZMIEN_AGENCJE_PATH);
    expect(routes).not.toContain('/zmien-agencje');
  });

  it('nie ma jej w public/sitemap.xml ani w public/llms.txt', () => {
    expect(read('public/sitemap.xml')).not.toContain('zmien-agencje');
    expect(read('public/llms.txt')).not.toContain('zmien-agencje');
  });

  it('bramka prerenderu przepuszcza noindex tej trasy, ale odrzuca ją poza prerenderOnlyRoutes', () => {
    const signals = { noindex: true, title: CONTENT.seo.title };
    expect(checkPrerenderedPage(ZMIEN_AGENCJE_PATH, signals, { prerenderOnlyRoutes })).toBeNull();
    expect(checkPrerenderedPage(ZMIEN_AGENCJE_PATH, signals, { prerenderOnlyRoutes: [] })).toMatch(
      /nieoczekiwane <meta name="robots" content="noindex">/,
    );
  });

  it('żadne menu, stopka ani strona główna nie linkują do strony', () => {
    const files = [
      'components/layout/navbarData.ts',
      'components/layout/MegaMenu.tsx',
      'components/pages/Home.tsx',
      'components/pages/AuditPage.tsx',
      'components/layout/Footer.tsx',
      ...fs
        .readdirSync(path.join(root, 'components/layout/footer'))
        .map((f) => `components/layout/footer/${f}`),
    ];
    expect(files.filter((f) => /footer/i.test(f)).length).toBeGreaterThan(1);
    for (const f of files) expect(read(f), f).not.toContain('zmien-agencje');
  });

  it('strona jest noindex i ma kanoniczny adres ze slashem', async () => {
    await renderPage();
    await waitFor(() => {
      expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
        'noindex, follow',
      );
    });
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      `https://mixturemarketing.pl${ZMIEN_AGENCJE_PATH}`,
    );
  });
});

describe('/zmien-agencje/: treść ze szkicu (sekcje, kroki, FAQ)', () => {
  it('dokładnie jeden H1 = nagłówek ze szkicu; „bez ryzyka” nie trafia do H1 ani <title>', async () => {
    await renderPage();
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0].textContent).toBe(CONTENT.hero.title);
    await waitFor(() => expect(document.title).not.toBe(''));
    for (const t of [h1[0].textContent ?? '', document.title]) {
      expect(t).not.toMatch(/bez ryzyka/i);
    }
  });

  it('sekcje w kolejności z planu: audyt, kroki, co zostaje po Twojej stronie, FAQ, CTA rozmowy', async () => {
    await renderPage();
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
    const idx = (t: string) => h2.findIndex((x) => x.includes(t));
    const kolejnosc = [
      CONTENT.audyt.title,
      CONTENT.kroki.title,
      CONTENT.twojeStrony.title,
      'Najczęstsze pytania',
      CONTENT.cta.title,
    ].map(idx);
    expect(kolejnosc.every((i) => i >= 0)).toBe(true);
    expect([...kolejnosc].sort((a, b) => a - b)).toEqual(kolejnosc);
  });

  it('7 kroków przejścia, krok 7 = system dedykowany lub automatyzacja z AI (decyzja 24.11)', async () => {
    await renderPage();
    expect(CONTENT.kroki.items).toHaveLength(7);
    expect(CONTENT.kroki.items[6].title).toMatch(/system dedykowany lub automatyzacja z AI/);
    for (const k of CONTENT.kroki.items) expect(screen.getByText(k.title)).toBeTruthy();
  });

  it('FAQ: „Pomiar jest bezpłatny”, odpowiedź o danych z P2 (24 h / 90 dni), jeden FAQPage w JSON-LD', async () => {
    await renderPage();
    const odp = (q: RegExp) => CONTENT.faqs.find((f) => q.test(f.q))?.a ?? '';
    expect(odp(/Ile to kosztuje/)).toMatch(/Pomiar jest bezpłatny/);
    expect(odp(/danymi/)).toMatch(/24 godziny/);
    expect(odp(/danymi/)).toMatch(/90 dni/);
    await waitFor(() => expect(headLd().some((b) => b['@type'] === 'FAQPage')).toBe(true));
    const faq = headLd().filter((b) => b['@type'] === 'FAQPage') as (Ld & {
      mainEntity: { name: string }[];
    })[];
    expect(faq).toHaveLength(1);
    expect(faq[0].mainEntity.map((q) => q.name)).toEqual(CONTENT.faqs.map((f) => f.q));
  });

  it('bez nazw i liczb klientów (zgody MIX-1325)', async () => {
    const NAZWY = [/AI\s?Q-?PLAST/i, /PsychON/i, /Bibmot/i, /Niepodzielni/i, /StudentPI/i];
    await renderPage();
    const tekst = (document.body.textContent ?? '') + JSON.stringify(headLd());
    for (const re of NAZWY) expect(tekst).not.toMatch(re);
    expect(tekst).not.toMatch(/\d+\s*(klientów|firm zaufało|realizacji)/i);
  });
});

describe('/zmien-agencje/: audyt z MIX-1315 bez drugiej implementacji (K2, K4, K5)', () => {
  it('strona osadza AuditWizard i nie woła API audytu sama', () => {
    const src = read('components/pages/ZmienAgencje.tsx');
    expect(src).toMatch(/import AuditWizard from '\.\.\/features\/audit\/AuditWizard'/);
    expect(src).toMatch(/<AuditWizard osadzony \/>/);
    expect(src).not.toMatch(/run_audit|capture-lead|auditService|fetch\(/);
    // Jedyny run_audit w kodzie funkcji: ten sam plik co dla /audyt-360/.
    expect(fs.existsSync(path.join(root, 'functions/api/audit/run_audit.ts'))).toBe(true);
  });

  it('formularz z tej strony uruchamia ten sam auditService.runAudit; zdarzenia z allowlisty, bez adresu', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const run = vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
    const { container } = await renderPage();
    const input = container.querySelector('#pomiar input[type="url"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    fireEvent.change(input, { target: { value: SITE } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][0]).toBe(SITE);
    await waitFor(() => expect(track.mock.calls.some((c) => c[0] === 'audit_result')).toBe(true));
    const nazwy = track.mock.calls.map((c) => c[0]);
    expect(nazwy.filter((n) => n === 'audit_start')).toHaveLength(1);
    for (const [, data] of track.mock.calls) {
      const s = JSON.stringify(data ?? {});
      expect(s).not.toContain('sklep-testowy');
    }
  });

  it('błąd limitu (429) pokazuje komunikat serwera i wraca do formularza', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const LIMIT =
      'Dziś zmierzyliśmy już dużo stron. Spróbuj za godzinę albo napisz do nas — zmierzymy ręcznie.';
    vi.spyOn(auditService, 'runAudit').mockRejectedValue(new AuditError(429, LIMIT));
    const { container } = await renderPage();
    const input = container.querySelector('#pomiar input[type="url"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: SITE } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(await screen.findByText(LIMIT)).toBeTruthy();
    expect(container.querySelector('#pomiar input[type="url"]')).toBeTruthy();
  });

  it('osadzony kreator nie startuje audytu z linku ?url= (czyszczenie adresu tylko na /audyt-360/)', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const run = vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
    window.history.pushState({}, '', `${ZMIEN_AGENCJE_PATH}?url=${encodeURIComponent(SITE)}`);
    await renderPage(`${ZMIEN_AGENCJE_PATH}?url=${encodeURIComponent(SITE)}`);
    await new Promise((r) => setTimeout(r, 20));
    expect(run).not.toHaveBeenCalled();
    expect(track.mock.calls.some((c) => c[0] === 'audit_start')).toBe(false);
  });

  it('kreator samodzielnie (/audyt-360/) dalej ma H1 i min-h-screen; osadzony: H2 i bez min-h-screen', async () => {
    const { default: AuditWizard } = await import('../../components/features/audit/AuditWizard');
    const sam = render(<AuditWizard />);
    expect(sam.container.querySelector('h1')?.textContent).toMatch(/Poznaj prawdę o swojej/);
    expect((sam.container.firstElementChild as HTMLElement).className).toMatch(/min-h-screen/);
    sam.unmount();
    const osadzony = render(<AuditWizard osadzony />);
    expect(osadzony.container.querySelector('h1')).toBeNull();
    expect(osadzony.container.querySelector('h2')?.textContent).toMatch(/Poznaj prawdę o swojej/);
    expect((osadzony.container.firstElementChild as HTMLElement).className).not.toMatch(
      /min-h-screen/,
    );
  });

  it('r2: audyt na żywo (E1 AuditStartNaZywo) na tej stronie: dokładnie jeden H1, nagłówek E1 jako H2', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { container } = await renderPage();
    const e1 = container.querySelector('#pomiar [data-testid="ekran-e1"]') as HTMLElement;
    expect(e1).toBeTruthy();
    expect(e1.querySelector('h1')).toBeNull();
    expect(e1.querySelector('h2')?.textContent).toBe(E1.naglowek);
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0].textContent).toBe(CONTENT.hero.title);
  });

  it('r2: /audyt-360/ z audytem na żywo dalej ma H1 w E1 (kreator samodzielny)', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { default: AuditWizard } = await import('../../components/features/audit/AuditWizard');
    const { container } = render(
      <MemoryRouter initialEntries={['/audyt-360/']}>
        <AuditWizard />
      </MemoryRouter>,
    );
    expect(container.querySelector('[data-testid="ekran-e1"] h1')?.textContent).toBe(E1.naglowek);
  });

  it('r2: osadzony kreator nie startuje audytu z adresu w stanie nawigacji (zajawka MIX-2507)', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const run = vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
    await renderPage({ pathname: ZMIEN_AGENCJE_PATH, state: { auditUrl: SITE } });
    await new Promise((r) => setTimeout(r, 20));
    expect(run).not.toHaveBeenCalled();
    expect(track.mock.calls.some((c) => c[0] === 'audit_start')).toBe(false);
  });

  it('r2: ekran E1 audytu na żywo bez propsa poziomu nagłówka zostaje H1', () => {
    const { container } = render(
      <AuditStartNaZywo
        url=""
        setUrl={() => {}}
        companyName=""
        setCompanyName={() => {}}
        onSubmit={() => {}}
        error={null}
      />,
    );
    expect(container.querySelector('h1')?.textContent).toBe(E1.naglowek);
    expect(container.querySelector('h2')).toBeNull();
  });

  it('krok E1 bez propsa poziomu nagłówka zostaje H1 (domyślny jak przed MIX-1335)', () => {
    const props = {
      url: '',
      setUrl: () => {},
      companyName: '',
      setCompanyName: () => {},
      onSubmit: () => {},
      error: null,
    };
    const { container } = render(<AuditInputStep {...props} />);
    expect(container.querySelector('h1')?.textContent).toMatch(/Poznaj prawdę o swojej/);
  });
});
