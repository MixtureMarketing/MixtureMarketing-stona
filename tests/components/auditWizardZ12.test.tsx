import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { auditService, type AuditOgolny, type AuditResult } from '@/services/auditService';
import { CONSENT_STORAGE_KEY } from '@/utils/consentValue';
import { REFUSED, sanitizeGa4Event } from '@/utils/ga4Events';
import { scoreBucket, trackAuditEvent } from '@/utils/auditEvents';

/**
 * MIX-2499 (Z12, spec MIX-1315 sekcja 8): audit_start (E1), audit_result (E3a, przedział wyniku),
 * audit_report_request (E4 przyjęte przez serwer). Ta sama droga co MIX-1300:
 * trackEvent -> sendGa4 (allowlista) -> zaraz.track. Bez zgody na analitykę i przy wyłączonej
 * fladze żadne z tych zdarzeń nie wychodzi.
 */

// Szpieg na trackEvent (prawdziwa implementacja pod spodem): co nadawca podaje PRZED bramą
// allowlisty. Nadawca nie dokłada niczego poza przedziałem wyniku (obrona w głąb).
const sender = vi.hoisted(() => ({
  spy: null as unknown as Mock<(event: string, data?: Record<string, unknown>) => void>,
  real: null as unknown as (event: string, data?: Record<string, unknown>) => void,
}));
vi.mock('@/utils/analytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/analytics')>();
  sender.real = actual.trackEvent;
  sender.spy = vi.fn<(event: string, data?: Record<string, unknown>) => void>();
  return {
    ...actual,
    trackEvent: (...a: Parameters<typeof actual.trackEvent>) => sender.spy(...a),
  };
});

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

const SITE = 'https://sklep-testowy.pl/';
const MAIL = 'jan@firma.pl';
const PHONE = '600100200';
const FIRMA = 'Firma Testowa';
const ID = 'ab'.repeat(32);
const OGOLNY: AuditOgolny = { client: { url: SITE, total_score: 72 }, audit_id: ID };
const PELNY = { client: { url: SITE, total_score: 72 } } as unknown as AuditResult;
const NEW_EVENTS = ['audit_start', 'audit_result', 'audit_report_request'];

let track: Mock<(event: string, data?: Record<string, unknown>) => void>;
const calls = (name: string) => track.mock.calls.filter((c) => c[0] === name);
const newEvents = () => track.mock.calls.filter((c) => NEW_EVENTS.includes(c[0]));
/** Parametry zdarzenia bez kontekstu strony (page_*), który sendGa4 dokłada każdemu zdarzeniu. */
const own = (data?: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(data ?? {}).filter(([k]) => !k.startsWith('page_')));

const setConsent = (analytics: boolean) =>
  window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics, marketing: false }));

const origUrl = window.location.href;
beforeEach(() => {
  track = vi.fn<(event: string, data?: Record<string, unknown>) => void>();
  window.zaraz = { track, consent: { set: vi.fn() } };
  sender.spy.mockReset();
  sender.spy.mockImplementation((event, data) => sender.real(event, data));
  window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  window.history.pushState({}, '', '/audyt-360/');
  vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete window.zaraz;
  window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  window.history.pushState({}, '', origUrl);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** E1: adres i nazwa firmy, wysłanie formularza; flaga włączona -> E3a. */
async function e1Submit(flag: '1' | '') {
  vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', flag);
  const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
  const utils = render(<AuditWizard />);
  const inputUrl = utils.container.querySelector('input[type="url"]') as HTMLInputElement;
  const inputFirma = utils.container.querySelector('input[type="text"]') as HTMLInputElement;
  fireEvent.change(inputUrl, { target: { value: SITE } });
  fireEvent.change(inputFirma, { target: { value: FIRMA } });
  fireEvent.submit(inputUrl.closest('form') as HTMLFormElement);
  return utils;
}

async function e4Submit() {
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: MAIL } });
  fireEvent.change(screen.getByLabelText(/Telefon/), { target: { value: PHONE } });
  fireEvent.click(screen.getByRole('button', { name: /Pokaż szczegóły i wyślij raport/ }));
}

describe('MIX-2499 Z12: zdarzenia audytu na żywo (flaga włączona, zgoda na analitykę)', () => {
  it('pełny przebieg: każde zdarzenie dokładnie raz, z dokładnym zestawem parametrów', async () => {
    setConsent(true);
    vi.spyOn(auditService, 'captureLead').mockResolvedValue({ ok: true, status: 200, data: PELNY });
    await e1Submit('1');
    expect(calls('audit_start')).toHaveLength(1);
    expect(own(calls('audit_start')[0][1])).toEqual({});

    await screen.findByTestId('wynik-ogolny');
    await waitFor(() => expect(calls('audit_result')).toHaveLength(1));
    expect(own(calls('audit_result')[0][1])).toEqual({ score_bucket: '50-89' });
    expect(calls('audit_report_request')).toHaveLength(0);

    await e4Submit();
    await screen.findByTestId('szczegoly');
    expect(calls('audit_report_request')).toHaveLength(1);
    expect(own(calls('audit_report_request')[0][1])).toEqual({});

    // Nadawca (przed allowlistą): start i raport bez parametrów, wynik tylko z przedziałem.
    const fromSender = sender.spy.mock.calls.filter((c) => NEW_EVENTS.includes(c[0]));
    expect(fromSender).toEqual([
      ['audit_start'],
      ['audit_result', { score_bucket: '50-89' }],
      ['audit_report_request'],
    ]);
    // Kolejność zdarzeń i brak powtórzeń po kolejnych renderach.
    expect(newEvents().map((c) => c[0])).toEqual(NEW_EVENTS);
    // Żaden parametr nowych zdarzeń (łącznie z kontekstem strony) nie niesie danych gościa.
    const sent = JSON.stringify(newEvents());
    for (const secret of ['sklep-testowy', MAIL, PHONE, FIRMA, '?']) {
      expect(sent).not.toContain(secret);
    }
  });

  it('(−) E4 odrzucone przez serwer (404) → brak audit_report_request', async () => {
    setConsent(true);
    vi.spyOn(auditService, 'captureLead').mockResolvedValue({ ok: false, status: 404 });
    await e1Submit('1');
    await screen.findByTestId('wynik-ogolny');
    await e4Submit();
    await screen.findByText(/Wynik audytu wygasł/);
    expect(calls('audit_report_request')).toHaveLength(0);
    expect(calls('audit_result')).toHaveLength(1);
  });

  it('(−) capture-lead 200 bez szczegółów → brak audit_report_request', async () => {
    setConsent(true);
    vi.spyOn(auditService, 'captureLead').mockResolvedValue({ ok: true, status: 200 });
    await e1Submit('1');
    await screen.findByTestId('wynik-ogolny');
    await e4Submit();
    await screen.findByText(/chwilowo niedostępne/);
    expect(calls('audit_report_request')).toHaveLength(0);
  });
});

describe('MIX-2499 Z12: nic przed zgodą, nic przy wyłączonej fladze', () => {
  it('(−) brak zapisanej zgody → zero nowych zdarzeń w całym przebiegu', async () => {
    vi.spyOn(auditService, 'captureLead').mockResolvedValue({ ok: true, status: 200, data: PELNY });
    await e1Submit('1');
    await screen.findByTestId('wynik-ogolny');
    await e4Submit();
    await screen.findByTestId('szczegoly');
    expect(newEvents()).toEqual([]);
  });

  it('(−) zgoda tylko na marketing (analytics=false) → zero nowych zdarzeń', async () => {
    setConsent(false);
    await e1Submit('1');
    await screen.findByTestId('wynik-ogolny');
    expect(newEvents()).toEqual([]);
  });

  it('(−) uszkodzony wpis zgody → zero nowych zdarzeń', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, '{"analytics":true}');
    await e1Submit('1');
    await screen.findByTestId('wynik-ogolny');
    expect(newEvents()).toEqual([]);
  });

  it('(−) flaga wyłączona, zgoda jest → zero nowych zdarzeń (dawny kreator)', async () => {
    setConsent(true);
    vi.spyOn(auditService, 'captureLead').mockResolvedValue({ ok: true, status: 200, data: PELNY });
    const { container } = await e1Submit('');
    const mail = await waitFor(() => {
      const el = container.querySelector('input[type="email"]');
      if (!el) throw new Error('brak bramki e-mail');
      return el as HTMLInputElement;
    });
    fireEvent.change(mail, { target: { value: MAIL } });
    fireEvent.click(screen.getByRole('button', { name: /Pokaż raport/ }));
    await screen.findByTestId('szczegoly');
    expect(newEvents()).toEqual([]);
    // Dawne zdarzenie MIX-1300 dalej idzie.
    expect(calls('audit_request')).toHaveLength(1);
  });

  it('(−) trackAuditEvent bezpośrednio: bez zgody albo bez flagi nic nie idzie', () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    trackAuditEvent('audit_start');
    expect(track).not.toHaveBeenCalled();
    setConsent(true);
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '');
    trackAuditEvent('audit_start');
    expect(track).not.toHaveBeenCalled();
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    trackAuditEvent('audit_start');
    expect(track).toHaveBeenCalledTimes(1);
  });
});

describe('MIX-2499 Z12: allowlista parametrów', () => {
  it('(−) parametr spoza allowlisty (adres, e-mail, telefon, firma, zapytanie) odpada', () => {
    const extra = {
      url: SITE,
      email: MAIL,
      phone: PHONE,
      company: FIRMA,
      query: '?url=https://sklep-testowy.pl',
      score: 72,
    };
    for (const name of ['audit_start', 'audit_report_request']) {
      expect(sanitizeGa4Event(name, extra)).toEqual({ ok: true, params: {}, refused: [] });
    }
    expect(sanitizeGa4Event('audit_result', { ...extra, score_bucket: '90-100' })).toEqual({
      ok: true,
      params: { score_bucket: '90-100' },
      refused: [],
    });
  });

  it('(−) score_bucket z adresem albo liczbą zamiast przedziału → "(odrzucone)"', () => {
    for (const bad of [SITE, MAIL, 72, '72', '50-100']) {
      const out = sanitizeGa4Event('audit_result', { score_bucket: bad });
      expect(out).toMatchObject({ ok: true, params: { score_bucket: REFUSED } });
    }
  });

  it('przedział wyniku: granice 49/50, 89/90; brak liczby albo poza 0-100 = brak parametru', () => {
    expect(scoreBucket(0)).toBe('0-49');
    expect(scoreBucket(49)).toBe('0-49');
    expect(scoreBucket(49.9)).toBe('0-49');
    expect(scoreBucket(50)).toBe('50-89');
    expect(scoreBucket(89)).toBe('50-89');
    expect(scoreBucket(90)).toBe('90-100');
    expect(scoreBucket(100)).toBe('90-100');
    for (const bad of [-1, 101, Number.NaN, null, undefined, '72']) {
      expect(scoreBucket(bad)).toBeUndefined();
    }
  });

  it('wynik bez liczby → audit_result idzie bez parametru score_bucket', () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    setConsent(true);
    trackAuditEvent('audit_result', { score: null });
    expect(calls('audit_result')).toHaveLength(1);
    expect(own(calls('audit_result')[0][1])).toEqual({});
  });
});
