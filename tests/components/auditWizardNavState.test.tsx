// MIX-2507 (uwagi U1, U3, U4 z MIX-2502): adres badanej strony z zajawki nie trafia do paska.
// K1: AuditTeaser przekazuje adres w stanie nawigacji react-routera; zero wywołań history
//     (pushState/replaceState) z adresem w URL; kreator zdejmuje adres ze stanu wpisu historii,
//     więc odświeżenie/powrót nie startuje audytu ponownie; audit_start raz (entry deep_link).
// K3: kolejność źródeł: świeży pasek > stan nawigacji > schowek (W13: stary schowek przegrywa).
import React from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
  type MockInstance,
} from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { auditService, type AuditOgolny } from '@/services/auditService';
import { CONSENT_STORAGE_KEY } from '@/utils/consentValue';
import {
  releaseAuditDeepLink,
  takeAuditDeepLinkSearch,
  takeAuditDeepLinkSource,
} from '@/components/features/audit/deepLinkScrub';

vi.mock('@/components/features/audit/steps/AuditProgress', async () => {
  const R = await import('react');
  const Stub = ({ onComplete, isDataReady }: { onComplete: () => void; isDataReady: boolean }) => {
    R.useEffect(() => {
      if (isDataReady) onComplete();
    }, [isDataReady, onComplete]);
    return null;
  };
  return { default: Stub };
});
vi.mock('@/components/features/audit/steps/AuditDashboard', () => ({
  default: () => <div data-testid="szczegoly" />,
}));
vi.mock('@/services/auditPdfService', () => ({
  generateAuditPdf: () => Promise.resolve(new Blob(['%PDF'])),
}));
vi.mock('@/components/features/contact/TurnstileWidget', async () => {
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

const HOST = 'sklep-testowy';
const SITE = `https://${HOST}.pl/x`;
const ENC = encodeURIComponent(SITE);
const OLD = 'https://stary-adres.pl';
const BAR = 'https://pasek-adres.pl';
const ID = 'ef'.repeat(32);
const OGOLNY: AuditOgolny = { client: { url: SITE, total_score: 64 }, audit_id: ID };

type Hit = { event: string; data?: Record<string, unknown>; href: string };
let hits: Hit[];
let runAudit: MockInstance<typeof auditService.runAudit>;
let track: Mock<(event: string, data?: Record<string, unknown>) => void>;
let historyUrls: string[];
const named = (name: string) => hits.filter((h) => h.event === name);
const leaks = (text: string) => [HOST, ENC, 'url='].filter((s) => text.includes(s));
const audited = () => runAudit.mock.calls.map((c) => c[0]);

const origUrl = window.location.href;
beforeEach(() => {
  hits = [];
  historyUrls = [];
  track = vi.fn((event: string, data?: Record<string, unknown>) => {
    hits.push({ event, data, href: window.location.href });
  });
  window.zaraz = { track, consent: { set: vi.fn() } };
  window.localStorage.setItem(
    CONSENT_STORAGE_KEY,
    JSON.stringify({ analytics: true, marketing: false }),
  );
  delete window.__mmAuditDeepLink;
  delete window.__mmAuditDeepLinkKey;
  runAudit = vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
  // Każde wywołanie history z adresem w URL zapisujemy (tak widzi je Zaraz z włączonym SPA page_view).
  for (const m of ['pushState', 'replaceState'] as const) {
    const orig = window.history[m].bind(window.history);
    vi.spyOn(window.history, m).mockImplementation((state, title, url) => {
      historyUrls.push(String(url ?? ''));
      orig(state, title, url);
    });
  }
});
afterEach(() => {
  delete window.zaraz;
  delete window.__mmAuditDeepLink;
  delete window.__mmAuditDeepLinkKey;
  window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  vi.restoreAllMocks();
  window.history.replaceState(null, '', origUrl);
  vi.unstubAllEnvs();
});

async function load() {
  const { default: Teaser } = await import('@/components/features/audit/AuditTeaser');
  const { default: Wizard } = await import('@/components/features/audit/AuditWizard');
  return { Teaser, Wizard };
}

function App({ Teaser, Wizard }: { Teaser: React.FC; Wizard: React.FC }) {
  return (
    <Routes>
      <Route path="/" element={<Teaser />} />
      <Route path="/audyt-360" element={<Wizard />} />
    </Routes>
  );
}

function submitTeaser() {
  const input = document.querySelector('input') as HTMLInputElement;
  fireEvent.change(input, { target: { value: `${HOST}.pl/x` } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
}

const ownStart = () =>
  Object.fromEntries(
    Object.entries(named('audit_start')[0]?.data ?? {}).filter(([k]) => !k.startsWith('page_')),
  );

describe('K1 (U1): zajawka przekazuje adres w stanie nawigacji, nie w URL', () => {
  for (const strict of [false, true]) {
    it(`zero wywołań history z adresem w URL; audyt na adres; start raz (StrictMode=${strict})`, async () => {
      window.history.pushState({}, '', '/');
      const { Teaser, Wizard } = await load();
      const tree = (
        <BrowserRouter>
          <App Teaser={Teaser} Wizard={Wizard} />
        </BrowserRouter>
      );
      render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
      submitTeaser();
      await waitFor(() => expect(runAudit).toHaveBeenCalled());
      await screen.findByTestId('wynik-ogolny');
      await waitFor(() => expect(named('audit_result')).toHaveLength(1));

      // Spy działa (było wejście na /audyt-360/), a żaden adres historii nie niesie adresu gościa.
      expect(historyUrls.some((u) => u.includes('/audyt-360/'))).toBe(true);
      expect(historyUrls.filter((u) => leaks(u).length > 0)).toHaveLength(0);
      expect(window.location.pathname).toBe('/audyt-360/');
      expect(window.location.search).toBe('');
      expect(audited().every((u) => u === SITE)).toBe(true);
      // Start liczony raz, z entry=deep_link (z allowlisty GA4), bez adresu.
      expect(named('audit_start')).toHaveLength(1);
      expect(ownStart()).toEqual({ entry: 'deep_link' });
      for (const h of hits) expect(leaks(JSON.stringify(h) + h.href), h.event).toEqual([]);
    });
  }

  it('po odczycie adres znika ze stanu wpisu historii (odświeżenie nie startuje ponownie)', async () => {
    window.history.pushState({}, '', '/');
    const { Teaser, Wizard } = await load();
    const view = render(
      <BrowserRouter>
        <App Teaser={Teaser} Wizard={Wizard} />
      </BrowserRouter>,
    );
    submitTeaser();
    await screen.findByTestId('wynik-ogolny');
    expect(JSON.stringify(window.history.state)).not.toContain(HOST);
    expect(window.history.state?.usr ?? null).toBeNull();

    // „Odświeżenie": ten sam wpis historii (state po zdjęciu), świeży montaż aplikacji.
    view.unmount();
    hits = [];
    render(
      <BrowserRouter>
        <App Teaser={Teaser} Wizard={Wizard} />
      </BrowserRouter>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(runAudit).toHaveBeenCalledTimes(1);
    expect(named('audit_start')).toHaveLength(0);
    expect(screen.queryByTestId('wynik-ogolny')).toBeNull();
  });

  it('(−) wejście na /audyt-360/ bez stanu (np. link z CTA): audyt nie startuje', async () => {
    window.history.pushState({}, '', '/audyt-360/');
    const { Teaser, Wizard } = await load();
    render(
      <BrowserRouter>
        <App Teaser={Teaser} Wizard={Wizard} />
      </BrowserRouter>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(runAudit).not.toHaveBeenCalled();
    expect(named('audit_start')).toHaveLength(0);
  });

  it('(−) stan z nie-tekstem albo bez auditUrl jest ignorowany', async () => {
    const { Wizard } = await load();
    window.history.pushState({}, '', '/audyt-360/');
    for (const state of [
      { auditUrl: 123 },
      { auditUrl: { a: 1 } },
      { inne: SITE },
      'tekst',
      null,
      { auditUrl: '  ' },
    ]) {
      const view = render(
        <MemoryRouter initialEntries={[{ pathname: '/audyt-360/', state }]}>
          <Wizard />
        </MemoryRouter>,
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
      view.unmount();
    }
    expect(runAudit).not.toHaveBeenCalled();
    expect(named('audit_start')).toHaveLength(0);
  });
});

describe('K3 (U4): kolejność źródeł świeży pasek > stan nawigacji > schowek', () => {
  const stashOf = (u: string) => `?url=${encodeURIComponent(u)}`;
  const withState = (Wizard: React.FC, state: unknown, strict = false) => {
    const tree = (
      <MemoryRouter initialEntries={[{ pathname: '/audyt-360/', state }]}>
        <Wizard />
      </MemoryRouter>
    );
    return render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
  };

  for (const strict of [false, true]) {
    it(`W13: stary schowek + świeży link w pasku → audyt na NOWY adres (StrictMode=${strict})`, async () => {
      window.__mmAuditDeepLink = stashOf(OLD);
      window.history.pushState({}, '', `/audyt-360/?url=${ENC}`);
      const { Wizard } = await load();
      const tree = <Wizard />;
      render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
      await waitFor(() => expect(runAudit).toHaveBeenCalled());
      await screen.findByTestId('wynik-ogolny');
      expect(audited().every((u) => u === SITE)).toBe(true);
      expect(audited().some((u) => String(u).includes('stary-adres'))).toBe(false);
      expect(leaks(window.location.href)).toEqual([]);
    });
  }

  it('moduł: świeży pasek nadpisuje stary schowek; drugi odczyt (pasek czysty) → ten sam nowy adres', () => {
    window.__mmAuditDeepLink = stashOf(OLD);
    window.history.pushState({}, '', `/audyt-360/?url=${ENC}`);
    const fresh = window.location.search;
    expect(takeAuditDeepLinkSource()).toEqual({ search: fresh, fresh: true });
    expect(window.__mmAuditDeepLink).toBe(fresh);
    // Drugi odczyt (StrictMode/Suspense): pasek już czysty → schowek, czyli nowy adres; schowek
    // powstał w tym samym wpisie historii, więc nadal jest świeży (wygrywa ze stanem nawigacji).
    expect(takeAuditDeepLinkSource()).toEqual({ search: fresh, fresh: true });
    expect(takeAuditDeepLinkSearch()).toBe(fresh);
  });

  it('moduł: czysty pasek + schowek ze skryptu <head> → schowek (nie fresh)', () => {
    window.__mmAuditDeepLink = stashOf(OLD);
    window.history.pushState({}, '', '/audyt-360/');
    expect(takeAuditDeepLinkSource()).toEqual({ search: stashOf(OLD), fresh: false });
  });

  it('stan nawigacji wygrywa ze starym schowkiem (czysty pasek)', async () => {
    window.__mmAuditDeepLink = stashOf(OLD);
    window.history.pushState({}, '', '/audyt-360/');
    const { Wizard } = await load();
    withState(Wizard, { auditUrl: SITE });
    await screen.findByTestId('wynik-ogolny');
    expect(audited().every((u) => u === SITE)).toBe(true);
    expect(audited().some((u) => String(u).includes('stary-adres'))).toBe(false);
  });

  it('świeży pasek wygrywa ze stanem nawigacji', async () => {
    window.history.pushState({}, '', `/audyt-360/?url=${encodeURIComponent(BAR)}`);
    const { Wizard } = await load();
    withState(Wizard, { auditUrl: SITE }, true);
    await screen.findByTestId('wynik-ogolny');
    expect(audited().every((u) => u === BAR)).toBe(true);
    expect(leaks(window.location.href)).toEqual([]);
  });

  it('(−) świeży pasek bez adresu (same obce parametry) nie przesłania stanu nawigacji', async () => {
    window.history.pushState({}, '', '/audyt-360/?gclid=abc');
    const { Wizard } = await load();
    withState(Wizard, { auditUrl: SITE });
    await screen.findByTestId('wynik-ogolny');
    expect(audited().every((u) => u === SITE)).toBe(true);
    expect(window.location.search).toBe('');
  });

  it('po montażu schowek jest pusty, także gdy adres przyszedł ze stanu', async () => {
    window.__mmAuditDeepLink = stashOf(OLD);
    window.history.pushState({}, '', '/audyt-360/');
    const { Wizard } = await load();
    withState(Wizard, { auditUrl: SITE });
    await waitFor(() => expect(runAudit).toHaveBeenCalled());
    expect(window.__mmAuditDeepLink).toBeUndefined();
  });
});

// --- runda 2 -------------------------------------------------------------------------------------
function Go({ to, state }: { to: string; state?: unknown }) {
  const nav = useNavigate();
  return (
    <button type="button" onClick={() => nav(to, { state })}>
      idz
    </button>
  );
}

describe('MIX-2507 r2: SPA ze świeżym paskiem i stanem (consumeNavState czyta pasek, nie router)', () => {
  it('navigate("/audyt-360/?url=<adres>", { state: inny adres }) → pasek czysty, audyt na adres z paska', async () => {
    window.history.pushState({}, '', '/');
    const { Wizard } = await load();
    render(
      <BrowserRouter>
        <Routes>
          <Route
            path="/"
            element={<Go to={`/audyt-360/?url=${ENC}`} state={{ auditUrl: 'https://inny.pl' }} />}
          />
          <Route path="/audyt-360" element={<Wizard />} />
        </Routes>
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByText('idz'));
    await screen.findByTestId('wynik-ogolny');
    expect(audited().every((u) => u === SITE)).toBe(true);
    expect(audited().some((u) => String(u).includes('inny.pl'))).toBe(false);
    expect(leaks(window.location.href)).toEqual([]);
    expect(window.location.search).toBe('');
    expect(window.history.state?.usr ?? null).toBeNull();
    for (const h of hits) expect(leaks(JSON.stringify(h) + h.href), h.event).toEqual([]);
  });
});

describe('MIX-2507 r2 (U3): odrzucony pierwszy render, klucz wpisu historii przy schowku', () => {
  const stashOf = (u: string) => `?url=${encodeURIComponent(u)}`;

  it('dwa odczyty (pasek + stan): oba świeże i z tym samym adresem; release zwalnia klucz', () => {
    window.history.pushState(
      { usr: { auditUrl: SITE }, key: 'k1', idx: 1 },
      '',
      `/audyt-360/?url=${encodeURIComponent(BAR)}`,
    );
    const first = takeAuditDeepLinkSource();
    const second = takeAuditDeepLinkSource();
    expect(first.fresh).toBe(true);
    expect(second.fresh).toBe(true);
    expect(second.search).toBe(first.search);
    expect(window.__mmAuditDeepLinkKey).toBe('k1');
    releaseAuditDeepLink();
    expect(window.__mmAuditDeepLink).toBeUndefined();
    expect(window.__mmAuditDeepLinkKey).toBeUndefined();
  });

  it('(−) schowek z innego wpisu historii jest stary: nie świeży', () => {
    window.__mmAuditDeepLink = stashOf(OLD);
    window.__mmAuditDeepLinkKey = 'k0';
    window.history.pushState({ usr: { auditUrl: SITE }, key: 'k1', idx: 1 }, '', '/audyt-360/');
    expect(takeAuditDeepLinkSource()).toEqual({ search: stashOf(OLD), fresh: false });
    // Ten sam klucz: schowek jest świeży.
    window.__mmAuditDeepLinkKey = 'k1';
    expect(takeAuditDeepLinkSource().fresh).toBe(true);
  });

  it('Suspense odrzuca pierwszy render: świeży pasek wygrywa ze stanem (adres z paska)', async () => {
    window.history.pushState({}, '', '/');
    const { Wizard } = await load();
    let ready = false;
    const gate = new Promise<void>((resolve) =>
      setTimeout(() => {
        ready = true;
        resolve();
      }, 20),
    );
    const Gate = () => {
      if (!ready) throw gate;
      return null;
    };
    render(
      <BrowserRouter>
        <Routes>
          <Route
            path="/"
            element={
              <Go to={`/audyt-360/?url=${encodeURIComponent(BAR)}`} state={{ auditUrl: SITE }} />
            }
          />
          <Route
            path="/audyt-360"
            element={
              <React.Suspense fallback={null}>
                <Wizard />
                <Gate />
              </React.Suspense>
            }
          />
        </Routes>
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByText('idz'));
    await screen.findByTestId('wynik-ogolny');
    expect(ready).toBe(true);
    expect(audited().length).toBeGreaterThan(0);
    expect(audited().every((u) => u === BAR)).toBe(true);
    expect(audited().some((u) => String(u).includes(HOST))).toBe(false);
    expect(window.location.search).toBe('');
  });

  it('(−) stary schowek z innego klucza + stan (SPA): audyt na adres ze stanu', async () => {
    window.history.pushState({}, '', '/');
    window.__mmAuditDeepLink = stashOf(OLD);
    window.__mmAuditDeepLinkKey = 'dawny-wpis';
    const { Wizard } = await load();
    render(
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Go to="/audyt-360/" state={{ auditUrl: SITE }} />} />
          <Route path="/audyt-360" element={<Wizard />} />
        </Routes>
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByText('idz'));
    await screen.findByTestId('wynik-ogolny');
    expect(audited().every((u) => u === SITE)).toBe(true);
    expect(audited().some((u) => String(u).includes('stary-adres'))).toBe(false);
  });
});
