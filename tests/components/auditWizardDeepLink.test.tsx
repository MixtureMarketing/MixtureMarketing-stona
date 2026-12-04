// MIX-2502 (uwagi U1–U3 do MIX-2499): wejście z deep-linka `/audyt-360/?url=<adres>`.
// K1: adres badanej strony znika z paska (replaceState) ZANIM cokolwiek z analityki odczyta
//     page_location; zostają tylko utm_* z allowlisty, ścieżka i fragment.
// K2: start z linku wysyła audit_start dokładnie raz, z `entry: deep_link`.
// K3: pełny przebieg z linku: w żadnym ładunku GA4/Zaraz ani w adresie strony w chwili wysyłki
//     nie ma adresu gościa; audit_start raz, audit_result raz.
// MIX-2507 (U3): ścieżka bez względu na wielkość liter, adres w wartości utm_*, fragment z adresem;
//     skrypt z <head> i moduł dają identyczny wynik (te same wejścia).
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
  type MockInstance,
} from 'vitest';
import { configure, render, screen, waitFor } from '@testing-library/react';
import { auditService, type AuditOgolny } from '@/services/auditService';
import { CONSENT_STORAGE_KEY } from '@/utils/consentValue';
import { REFUSED, sanitizeGa4Event } from '@/utils/ga4Events';
import { trackAuditEvent } from '@/utils/auditEvents';
import {
  historyEntryKey,
  isAuditPath,
  releaseAuditDeepLink,
  scrubbedHash,
  SUSPICIOUS_HASH,
  scrubbedSearch,
  takeAuditDeepLinkSearch,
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

// --- skrypt z <head> index.html ------------------------------------------------------------
const html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
const headScriptMatch = scripts.find((m) => m[1].includes('__mmAuditDeepLink'));
if (!headScriptMatch) throw new Error('index.html: brak skryptu czyszczącego deep-link');
const headScript = headScriptMatch[1];
const runHeadScript = () => new Function(headScript)();

const HOST = 'sklep-testowy';
const SITE = `https://${HOST}.pl/oferta?x=1`;
const DEEP = `/audyt-360/?url=${encodeURIComponent(SITE)}&utm_source=newsletter&utm_campaign=z12`;
const ID = 'ab'.repeat(32);
const OGOLNY: AuditOgolny = { client: { url: SITE, total_score: 72 }, audit_id: ID };

type Hit = { event: string; data?: Record<string, unknown>; href: string };
let hits: Hit[];
let track: Mock<(event: string, data?: Record<string, unknown>) => void>;
let runAudit: MockInstance<typeof auditService.runAudit>;
const named = (name: string) => hits.filter((h) => h.event === name);

const setConsent = (analytics: boolean) =>
  window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics, marketing: false }));

// MIX-2733: pod obciążeniem pełnej kontroli domyślne 1 s czekania RTL (findBy/waitFor) to za
// mało (bieg m2733-s3 3a: render kreatora 1,4 s już na spokojnej maszynie). Dłuższe czekanie
// nie zmienia żadnej asercji; test i tak kończy się, gdy warunek jest spełniony.
configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 20000 });
// Koszt pierwszego importu kreatora poza czasem testu (wcześniej liczył się w pierwszym renderze).
beforeAll(async () => {
  await import('@/components/features/audit/AuditWizard');
});

const origUrl = window.location.href;
beforeEach(() => {
  hits = [];
  // Zaraz zapisuje ładunek ORAZ adres strony w chwili wysyłki (to, co GA4 weźmie jako page_location).
  track = vi.fn((event: string, data?: Record<string, unknown>) => {
    hits.push({ event, data, href: window.location.href });
  });
  window.zaraz = { track, consent: { set: vi.fn() } };
  window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  delete window.__mmAuditDeepLink;
  delete window.__mmAuditDeepLinkKey;
  runAudit = vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete window.zaraz;
  delete window.__mmAuditDeepLink;
  delete window.__mmAuditDeepLinkKey;
  window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  window.history.pushState({}, '', origUrl);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function renderWizard(strict = true) {
  vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
  const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
  return render(
    strict ? (
      <React.StrictMode>
        <AuditWizard />
      </React.StrictMode>
    ) : (
      <AuditWizard />
    ),
  );
}

const leaks = (text: string) =>
  [HOST, encodeURIComponent(SITE), 'url='].filter((s) => text.includes(s));

// MIX-2733 (uwaga 2 weryfikatora MIX-2585): `wynik-ogolny` jest w DOM po commicie Reacta, a
// audit_result wysyła useEffect (efekt pasywny) chwilę później. findByTestId rozstrzyga się na
// samej zmianie DOM, więc pod obciążeniem test widział tylko audit_start (hits.length 1).
// Czekamy na zdarzenie, które sprawdzamy; asercje (≥ 2 zdarzenia, zero adresu) bez zmian.
async function wynikIZdarzenie() {
  await screen.findByTestId('wynik-ogolny');
  await waitFor(() => expect(named('audit_result')).toHaveLength(1));
}

describe('K1: skrypt w <head> czyści pasek przed analityką', () => {
  it('jest pierwszym skryptem dokumentu (przed Consent Mode i Zaraz)', () => {
    expect(scripts[0]?.[1]).toBe(headScript);
    expect(html.indexOf(headScriptMatch[0])).toBeLessThan(html.indexOf('</title>'));
  });

  it('usuwa url=, zostawia ścieżkę, utm_* i fragment; oryginał tylko w pamięci strony', () => {
    window.history.pushState({}, '', `${DEEP}&gclid=abc&email=jan%40firma.pl#wynik`);
    const before = window.location.search;
    runHeadScript();
    expect(window.location.pathname).toBe('/audyt-360/');
    expect(window.location.search).toBe('?utm_source=newsletter&utm_campaign=z12');
    expect(window.location.hash).toBe('#wynik');
    expect(leaks(window.location.href)).toEqual([]);
    expect(window.__mmAuditDeepLink).toBe(before);
  });

  it('(−) inna ścieżka niż /audyt-360/ → nic nie zmienia', () => {
    window.history.pushState({}, '', '/kontakt/?url=https%3A%2F%2Fsklep.pl&utm_source=a');
    runHeadScript();
    expect(window.location.search).toBe('?url=https%3A%2F%2Fsklep.pl&utm_source=a');
    expect(window.__mmAuditDeepLink).toBeUndefined();
  });

  it('(−) /audyt-360/ bez zapytania albo z samymi utm_* → bez odkładania', () => {
    window.history.pushState({}, '', '/audyt-360/');
    runHeadScript();
    expect(window.__mmAuditDeepLink).toBeUndefined();
    window.history.pushState({}, '', '/audyt-360/?utm_source=a&utm_medium=b');
    runHeadScript();
    expect(window.location.search).toBe('?utm_source=a&utm_medium=b');
    expect(window.__mmAuditDeepLink).toBeUndefined();
  });

  it('allowlista skryptu = allowlista modułu (te same wejścia, ten sam wynik)', () => {
    const cases = [
      '?url=https%3A%2F%2Fa.pl',
      '?url=a.pl&utm_source=x',
      '?utm_term=k&url=a.pl&utm_content=c&utm_medium=m',
      '?UTM_SOURCE=x&url=a.pl',
      '?utm_sourcex=1&utm_=2&xutm_source=3&url=a',
      '?site=a.pl&domain=b.pl&q=c&adres=d',
      '?url=a.pl&url=b.pl&utm_source=x&utm_source=y',
      '?utm_source=a%20b&url=x',
      '?url',
      '?&&url=&utm_campaign=',
      '?__proto__=1&constructor=2&url=a',
      '?utm_source=https%3A%2F%2Fsklep.pl&utm_medium=cpc&url=a',
      '?utm_source=a;url=https://x.pl&utm_term=k',
      '?utm_campaign=sklep.pl&utm_content=c',
      '?utm_term=a%2Fb&utm_source=z12',
      '?utm_source=jesie%C5%84&utm_medium=a%20b',
      '?utm_source=1.2.3.4&utm_medium=%2541',
      '?utm_content=a@b&utm_term=a=b&utm_medium=a:b&utm_source=a%5Cb',
    ];
    for (const q of cases) {
      window.history.pushState({}, '', `/audyt-360/${q}`);
      runHeadScript();
      expect(window.location.search, q).toBe(scrubbedSearch(q));
      delete window.__mmAuditDeepLink;
      delete window.__mmAuditDeepLinkKey;
    }
  });
});

describe('K1: moduł kreatora (druga linia obrony, np. wejście z nawigacji SPA)', () => {
  it('bez skryptu w <head>: oddaje oryginalne zapytanie i od razu czyści pasek', () => {
    window.history.pushState({}, '', `${DEEP}#x`);
    const before = window.location.search;
    expect(takeAuditDeepLinkSearch()).toBe(before);
    expect(window.location.search).toBe('?utm_source=newsletter&utm_campaign=z12');
    expect(window.location.hash).toBe('#x');
  });

  it('po skrypcie w <head>: drugi odczyt daje ten sam adres, po montażu schowek pusty', () => {
    window.history.pushState({}, '', DEEP);
    const before = window.location.search;
    runHeadScript();
    expect(takeAuditDeepLinkSearch()).toBe(before);
    expect(takeAuditDeepLinkSearch()).toBe(before);
    releaseAuditDeepLink();
    expect(window.__mmAuditDeepLink).toBeUndefined();
    expect(takeAuditDeepLinkSearch()).toBe('?utm_source=newsletter&utm_campaign=z12');
  });

  it('bez skryptu w <head>: drugi odczyt po wyczyszczeniu paska też daje oryginał', () => {
    window.history.pushState({}, '', DEEP);
    const before = window.location.search;
    expect(takeAuditDeepLinkSearch()).toBe(before);
    expect(takeAuditDeepLinkSearch()).toBe(before);
    expect(leaks(window.location.href)).toEqual([]);
  });

  it('(−) zwykły render kreatora usuwa schowek z pamięci strony', async () => {
    window.history.pushState({}, '', DEEP);
    runHeadScript();
    await renderWizard(false);
    await waitFor(() => expect(runAudit).toHaveBeenCalled());
    expect(window.__mmAuditDeepLink).toBeUndefined();
  });
});

describe('K2/K3: pełny przebieg z deep-linka (StrictMode, flaga, zgoda)', () => {
  it('adres gościa nigdzie w GA4/Zaraz; audit_start raz z entry=deep_link, audit_result raz', async () => {
    setConsent(true);
    window.history.pushState({}, '', DEEP);
    runHeadScript(); // jak w przeglądarce: <head> przed modułem aplikacji
    await renderWizard();
    // Audyt idzie z adresem z linku (odłożonym w pamięci), nie z paska.
    await waitFor(() => expect(runAudit).toHaveBeenCalled());
    expect(runAudit.mock.calls.every((c) => c[0] === SITE)).toBe(true);
    await screen.findByTestId('wynik-ogolny');
    await waitFor(() => expect(named('audit_result')).toHaveLength(1));

    expect(named('audit_start')).toHaveLength(1);
    const startOwn = Object.fromEntries(
      Object.entries(named('audit_start')[0].data ?? {}).filter(([k]) => !k.startsWith('page_')),
    );
    expect(startOwn).toEqual({ entry: 'deep_link' });
    expect(named('audit_start')[0].data?.page_location ?? '').not.toContain('url=');

    // Żaden ładunek ani adres strony w chwili wysyłki nie niesie adresu gościa.
    expect(hits.length).toBeGreaterThanOrEqual(2);
    for (const h of hits) {
      expect(leaks(JSON.stringify(h.data ?? {})), h.event).toEqual([]);
      expect(leaks(h.href), h.event).toEqual([]);
    }
    expect(leaks(window.location.href)).toEqual([]);
    expect(window.location.search).toBe('?utm_source=newsletter&utm_campaign=z12');
  });

  it('bez skryptu w <head> (SPA): pasek czysty już po pierwszym renderze, start raz', async () => {
    setConsent(true);
    window.history.pushState({}, '', DEEP);
    await renderWizard();
    expect(leaks(window.location.href)).toEqual([]);
    await screen.findByTestId('wynik-ogolny');
    await waitFor(() => expect(named('audit_result')).toHaveLength(1));
    expect(named('audit_start')).toHaveLength(1);
    expect(runAudit.mock.calls.every((c) => c[0] === SITE)).toBe(true);
    for (const h of hits) expect(leaks(JSON.stringify(h) + h.href)).toEqual([]);
  });

  it('(−) bez zgody: zero zdarzeń audytu, a pasek i tak czysty', async () => {
    window.history.pushState({}, '', DEEP);
    runHeadScript();
    await renderWizard();
    await screen.findByTestId('wynik-ogolny');
    expect(hits.filter((h) => h.event.startsWith('audit_'))).toEqual([]);
    expect(leaks(window.location.href)).toEqual([]);
  });

  it('(−) zwykłe wejście bez linku: brak startu z entry (start dopiero z formularza E1)', async () => {
    setConsent(true);
    window.history.pushState({}, '', '/audyt-360/');
    runHeadScript();
    await renderWizard();
    expect(screen.queryByTestId('wynik-ogolny')).toBeNull();
    expect(named('audit_start')).toHaveLength(0);
    expect(runAudit).not.toHaveBeenCalled();
  });
});

describe('K2: allowlista parametru entry', () => {
  it('audit_start: entry tylko deep_link; inne wartości i klucze odpadają', () => {
    expect(sanitizeGa4Event('audit_start', { entry: 'deep_link' })).toEqual({
      ok: true,
      params: { entry: 'deep_link' },
      refused: [],
    });
    for (const bad of ['form', 'DEEP_LINK', SITE, '', 1]) {
      const out = sanitizeGa4Event('audit_start', { entry: bad });
      const entry = out.ok ? out.params.entry : undefined;
      expect(entry === undefined || entry === REFUSED, String(bad)).toBe(true);
      expect(JSON.stringify(out)).not.toContain(HOST);
    }
    const extra = sanitizeGa4Event('audit_start', { entry: 'deep_link', url: SITE });
    expect(extra.ok && extra.params).toEqual({ entry: 'deep_link' });
    expect(JSON.stringify(extra)).not.toContain(HOST);
  });

  it('nadawca: entry tylko dla deep_link, inaczej start bez parametrów', () => {
    setConsent(true);
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    trackAuditEvent('audit_start', { entry: 'deep_link' });
    trackAuditEvent('audit_start', { entry: 'inne' as 'deep_link' });
    trackAuditEvent('audit_start');
    const own = named('audit_start').map((h) =>
      Object.fromEntries(Object.entries(h.data ?? {}).filter(([k]) => !k.startsWith('page_'))),
    );
    expect(own).toEqual([{ entry: 'deep_link' }, {}, {}]);
  });
});

describe('MIX-2507 K2 (U3): ścieżka bez względu na wielkość liter', () => {
  const PATHS = ['/AUDYT-360/', '/Audyt-360/', '/audyt-360', '/AUDYT-360', '/aUdYt-360/'];
  for (const p of PATHS) {
    it(`skrypt w <head>: ${p}?url= czyszczony`, () => {
      window.history.pushState({}, '', `${p}?url=${encodeURIComponent(SITE)}&utm_source=a`);
      runHeadScript();
      expect(leaks(window.location.href), p).toEqual([]);
      expect(window.location.pathname).toBe(p);
      expect(window.location.search).toBe('?utm_source=a');
      expect(window.__mmAuditDeepLink).toContain(encodeURIComponent(SITE));
    });
    it(`moduł kreatora: ${p}?url= czyszczony, oryginał oddany`, () => {
      window.history.pushState({}, '', `${p}?url=${encodeURIComponent(SITE)}&utm_source=a`);
      const before = window.location.search;
      expect(takeAuditDeepLinkSearch()).toBe(before);
      expect(leaks(window.location.href), p).toEqual([]);
      expect(window.location.search).toBe('?utm_source=a');
    });
  }

  it('(−) inne ścieżki niż audyt (sąsiednie nazwy, zagnieżdżone) nietknięte przez skrypt i moduł', () => {
    for (const p of ['/audyt-3600/', '/x/audyt-360/', '/audyt-36/', '/audyt/', '/AUDYT-360x/']) {
      const url = `${p}?url=${encodeURIComponent(SITE)}`;
      window.history.pushState({}, '', url);
      runHeadScript();
      expect(window.location.pathname + window.location.search, p).toBe(url);
      expect(window.__mmAuditDeepLink, p).toBeUndefined();
      takeAuditDeepLinkSearch();
      expect(window.location.pathname + window.location.search, p).toBe(url);
    }
  });

  it('kreator zamontowany na /AUDYT-360/?url=: pasek czysty po pierwszym renderze, audyt na adres', async () => {
    setConsent(true);
    window.history.pushState({}, '', `/AUDYT-360/?url=${encodeURIComponent(SITE)}`);
    runHeadScript();
    expect(leaks(window.location.href)).toEqual([]);
    await renderWizard();
    await wynikIZdarzenie();
    expect(runAudit.mock.calls.every((c) => c[0] === SITE)).toBe(true);
    for (const h of hits) expect(leaks(JSON.stringify(h) + h.href), h.event).toEqual([]);
  });
});

describe('MIX-2507 K2 (U3): adres w wartości utm_*', () => {
  const DIRTY_UTM = [
    'https%3A%2F%2Fsklep.pl',
    'https://sklep.pl',
    'sklep.pl',
    'www.sklep.pl%2Foferta',
    'a;url=https://sklep.pl',
    'a%3Burl%3Dhttps%3A%2F%2Fsklep.pl',
    'a%2Fb',
    '1.2.3.4',
    'url=sklep',
    'a%2520b',
    'a@b',
    'a%5Cb',
  ];
  const CLEAN_UTM = ['newsletter', 'z12', 'black_friday', 'spring-2026', 'jesie%C5%84'];

  for (const v of DIRTY_UTM) {
    it(`(−) utm_source=${v} odpada (skrypt i moduł), sąsiedni czysty utm zostaje`, () => {
      const q = `?url=${encodeURIComponent(SITE)}&utm_source=${v}&utm_medium=cpc`;
      window.history.pushState({}, '', `/audyt-360/${q}`);
      runHeadScript();
      expect(window.location.search, v).toBe('?utm_medium=cpc');
      expect(window.location.search, v).toBe(scrubbedSearch(q));
      expect(leaks(window.location.href)).toEqual([]);
      delete window.__mmAuditDeepLink;
      delete window.__mmAuditDeepLinkKey;
      window.history.pushState({}, '', `/audyt-360/${q}`);
      takeAuditDeepLinkSearch();
      expect(window.location.search, v).toBe('?utm_medium=cpc');
    });
  }

  it('utm_source z samym adresem (bez url=) też odpada i pasek jest czysty', () => {
    window.history.pushState({}, '', `/audyt-360/?utm_source=${encodeURIComponent(SITE)}`);
    runHeadScript();
    expect(window.location.search).toBe('');
    expect(leaks(window.location.href)).toEqual([]);
  });

  for (const v of CLEAN_UTM) {
    it(`utm_source=${v} (bez adresu) zostaje, bez ruszania paska`, () => {
      window.history.pushState({}, '', `/audyt-360/?utm_source=${v}`);
      const before = window.location.search;
      runHeadScript();
      expect(window.location.search).toBe(before);
      expect(window.__mmAuditDeepLink).toBeUndefined();
      takeAuditDeepLinkSearch();
      expect(window.location.search).toBe(before);
    });
  }
});

describe('MIX-2507 K2 (U3): fragment z adresem', () => {
  const ENC = encodeURIComponent(SITE);
  const DIRTY_HASH = [
    `#url=${ENC}`,
    `#URL=${SITE}`,
    `#a=1&url=${ENC}`,
    `#${ENC}`,
    `#${SITE}`,
    `#${HOST}.pl`,
    '#%2575rl%3Dx',
    // Raw NIE pasuje do SUSPICIOUS_HASH, dopiero zdekodowany (gałąź decodeURIComponent).
    '#u%72l%3Dx',
    '#%68ttps%3A%2F%2Fsklep%2Epl',
    '#sklep%2Epl',
  ];
  const CLEAN_HASH = ['#wynik', '#faq-2', '#cz%C4%99%C5%9B%C4%87', '#krok_3', '#'];

  for (const h of DIRTY_HASH) {
    it(`(−) ${h} usuwany z paska (skrypt i moduł), search bez zmian`, () => {
      window.history.pushState({}, '', `/audyt-360/?utm_source=a${h}`);
      runHeadScript();
      expect(window.location.hash, h).toBe('');
      expect(window.location.search).toBe('?utm_source=a');
      expect(leaks(window.location.href)).toEqual([]);
      expect(window.__mmAuditDeepLink).toBeUndefined();
      window.history.pushState({}, '', `/audyt-360/?utm_source=a${h}`);
      takeAuditDeepLinkSearch();
      expect(window.location.hash, h).toBe('');
      expect(window.location.search).toBe('?utm_source=a');
    });
  }

  it('fragment z adresem bez żadnego zapytania też czyszczony', () => {
    window.history.pushState({}, '', `/audyt-360/#url=${ENC}`);
    runHeadScript();
    expect(window.location.href.endsWith('/audyt-360/')).toBe(true);
    window.history.pushState({}, '', `/audyt-360/#url=${ENC}`);
    takeAuditDeepLinkSearch();
    expect(window.location.href.endsWith('/audyt-360/')).toBe(true);
  });

  it('?url= razem z #url=: oba znikają, w schowku tylko oryginalne zapytanie', () => {
    window.history.pushState({}, '', `/audyt-360/?url=${ENC}#url=${ENC}`);
    const before = window.location.search;
    runHeadScript();
    expect(leaks(window.location.href)).toEqual([]);
    expect(window.__mmAuditDeepLink).toBe(before);
  });

  for (const h of CLEAN_HASH) {
    it(`fragment bez adresu ${h} zostaje`, () => {
      window.history.pushState({}, '', `/audyt-360/?url=${ENC}${h}`);
      runHeadScript();
      expect(window.location.hash).toBe(h === '#' ? '' : h);
      expect(window.location.search).toBe('');
      window.history.pushState({}, '', `/audyt-360/${h}`);
      takeAuditDeepLinkSearch();
      expect(window.location.hash).toBe(h === '#' ? '' : h);
    });
  }

  it('(−) inna ścieżka: fragment z adresem nietknięty', () => {
    window.history.pushState({}, '', `/kontakt/#url=${ENC}`);
    runHeadScript();
    expect(window.location.hash).toBe(`#url=${ENC}`);
  });

  it('scrubbedHash: ten sam wynik co skrypt dla wejść granicznych', () => {
    for (const h of [...DIRTY_HASH, ...CLEAN_HASH, '#%E0%A4%A', '#a.b', '#v2.0']) {
      window.history.pushState({}, '', `/audyt-360/${h}`);
      runHeadScript();
      const expected = scrubbedHash(h);
      expect(window.location.hash, h).toBe(expected === '#' ? '' : expected);
    }
  });

  it('kreator z #url=<adres> (bez zapytania): audyt nie startuje, pasek czysty', async () => {
    setConsent(true);
    window.history.pushState({}, '', `/audyt-360/#url=${ENC}`);
    await renderWizard();
    expect(leaks(window.location.href)).toEqual([]);
    expect(runAudit).not.toHaveBeenCalled();
    expect(named('audit_start')).toHaveLength(0);
  });
});

describe('MIX-2507 r2: fragment widoczny dopiero po zdekodowaniu', () => {
  for (const h of ['#u%72l%3Dx', '#%68ttps%3A%2F%2Fsklep%2Epl', '#sklep%2Epl']) {
    it(`${h}: surowy nie pasuje do reguły, zdekodowany tak; czyszczą skrypt i moduł`, () => {
      expect(SUSPICIOUS_HASH.test(h)).toBe(false);
      expect(SUSPICIOUS_HASH.test(decodeURIComponent(h))).toBe(true);
      expect(scrubbedHash(h)).toBe('');
      window.history.pushState({}, '', `/audyt-360/${h}`);
      runHeadScript();
      expect(window.location.hash).toBe('');
      window.history.pushState({}, '', `/audyt-360/${h}`);
      takeAuditDeepLinkSearch();
      expect(window.location.hash).toBe('');
    });
  }
});

describe('MIX-2507 r2: ścieżka z kodowaniem procentowym (router dekoduje i renderuje kreator)', () => {
  const ENC_PATHS = ['/%61udyt-360/', '/audyt%2D360/', '/%41UDYT-360/', '/%61udyt%2D360'];

  it('isAuditPath: zdekodowana ścieżka z /i; błędne kodowanie → surowa', () => {
    for (const p of [...ENC_PATHS, '/audyt-360/', '/AUDYT-360/x', '/audyt-360/%E0%A4%A']) {
      expect(isAuditPath(p), p).toBe(true);
    }
    for (const p of ['/%61udyt-3600/', '/x/%61udyt-360/', '/%E0%A4%A', '/', '/kontakt/']) {
      expect(isAuditPath(p), p).toBe(false);
    }
  });

  for (const p of ENC_PATHS) {
    it(`skrypt w <head>: ${p}?url= czyszczony, ścieżka zachowana`, () => {
      window.history.pushState({}, '', `${p}?url=${encodeURIComponent(SITE)}&utm_source=a`);
      runHeadScript();
      expect(leaks(window.location.href), p).toEqual([]);
      expect(window.location.pathname).toBe(p);
      expect(window.location.search).toBe('?utm_source=a');
      expect(window.__mmAuditDeepLink).toContain(encodeURIComponent(SITE));
    });
    it(`moduł: ${p}?url= czyszczony, oryginał oddany`, () => {
      window.history.pushState({}, '', `${p}?url=${encodeURIComponent(SITE)}&utm_source=a`);
      const before = window.location.search;
      expect(takeAuditDeepLinkSearch()).toBe(before);
      expect(leaks(window.location.href), p).toEqual([]);
      expect(window.location.pathname).toBe(p);
    });
    it(`kreator na ${p}?url= (head, potem render): pasek czysty, zero adresu w href zdarzeń`, async () => {
      setConsent(true);
      window.history.pushState({}, '', `${p}?url=${encodeURIComponent(SITE)}`);
      runHeadScript();
      await renderWizard();
      await wynikIZdarzenie();
      expect(runAudit.mock.calls.every((c) => c[0] === SITE)).toBe(true);
      expect(leaks(window.location.href)).toEqual([]);
      expect(hits.length).toBeGreaterThanOrEqual(2);
      for (const h of hits) expect(leaks(JSON.stringify(h) + h.href), h.event).toEqual([]);
    });
    it(`kreator na ${p}?url= bez skryptu w <head> (SPA): pasek czysty po pierwszym renderze`, async () => {
      setConsent(true);
      window.history.pushState({}, '', `${p}?url=${encodeURIComponent(SITE)}`);
      await renderWizard();
      expect(leaks(window.location.href)).toEqual([]);
      await wynikIZdarzenie();
      for (const h of hits) expect(leaks(JSON.stringify(h) + h.href), h.event).toEqual([]);
    });
  }

  it('(−) ścieżki sąsiednie po zdekodowaniu nietknięte przez skrypt i moduł', () => {
    for (const p of ['/%61udyt-3600/', '/x/%61udyt-360/']) {
      const url = `${p}?url=${encodeURIComponent(SITE)}`;
      window.history.pushState({}, '', url);
      runHeadScript();
      expect(window.location.pathname + window.location.search, p).toBe(url);
      takeAuditDeepLinkSearch();
      expect(window.location.pathname + window.location.search, p).toBe(url);
    }
  });

  it('błędne kodowanie w ścieżce (/audyt-360/%E0%A4%A): skrypt i moduł nie rzucają i czyszczą', () => {
    const url = `/audyt-360/%E0%A4%A?url=${encodeURIComponent(SITE)}`;
    window.history.pushState({}, '', url);
    expect(() => runHeadScript()).not.toThrow();
    expect(leaks(window.location.href)).toEqual([]);
    window.history.pushState({}, '', url);
    expect(() => takeAuditDeepLinkSearch()).not.toThrow();
    expect(leaks(window.location.href)).toEqual([]);
  });
});

describe('MIX-2507 r2: zgodność skrypt <head> = moduł na nowych wejściach (ścieżka, utm, fragment, klucz)', () => {
  const A = encodeURIComponent(SITE);
  const PATHS = [
    '/audyt-360/',
    '/AUDYT-360/',
    '/%61udyt-360/',
    '/audyt%2D360/',
    '/%41UDYT-360/',
    '/audyt-360',
    '/kontakt/',
    '/audyt-3600/',
    '/%61udyt-3600/',
    '/audyt-360/%E0%A4%A',
  ];
  const TAILS = [
    '',
    `?url=${A}`,
    `?url=${A}&utm_source=sklep.pl&utm_medium=cpc`,
    '?utm_source=a',
    '?utm_source=https%3A%2F%2Fsklep.pl',
    '?utm_term=a;url=x&utm_content=ok',
    `#url=${A}`,
    `?url=${A}#wynik`,
    '?utm_term=x#u%72l%3Dx',
    '#%68ttps%3A%2F%2Fsklep%2Epl',
    '#%E0%A4%A',
    '?gclid=abc#faq',
  ];
  it('ten sam pasek, schowek i klucz po skrypcie i po module', () => {
    for (const p of PATHS) {
      for (const t of TAILS) {
        const url = `${p}${t}`;
        const entry = { key: 'k-parytet', idx: 3 };
        window.history.pushState(entry, '', url);
        runHeadScript();
        const head = {
          href: window.location.href,
          stash: window.__mmAuditDeepLink,
          key: window.__mmAuditDeepLinkKey,
        };
        releaseAuditDeepLink();
        window.history.pushState(entry, '', url);
        takeAuditDeepLinkSearch();
        const mod = {
          href: window.location.href,
          stash: window.__mmAuditDeepLink,
          key: window.__mmAuditDeepLinkKey,
        };
        releaseAuditDeepLink();
        expect(mod, url).toEqual(head);
      }
    }
    expect(historyEntryKey()).toBe('k-parytet');
  });
});
