import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { auditService, type AuditOgolny, type AuditResult } from '@/services/auditService';
import { TRESC_ZGODY_MARKETINGOWEJ } from '@/lib/audit/zgodaMarketingowa';
import { kolorWyniku } from '@/components/features/audit/AuditWynikOgolny';

/**
 * MIX-2447 (Z2, spec MIX-1315 E3a/E3b/E4) za flagą VITE_MM_AUDYT_NA_ZYWO: wynik ogólny bez
 * e-maila, szczegóły (dashboard) dopiero po capture-lead; zgoda domyślnie pusta, telefon opcjonalny.
 */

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
  default: ({ data }: { data: { client: { metrics?: { speed_score?: number } } } }) => (
    <div data-testid="szczegoly">szybkość {data.client.metrics?.speed_score}</div>
  ),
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

const ID = 'ab'.repeat(32);
const OGOLNY: AuditOgolny = {
  client: { url: 'https://sklep.pl/', total_score: 72 },
  audit_id: ID,
};
const PELNY = {
  client: { url: 'https://sklep.pl/', total_score: 72, metrics: { speed_score: 41 } },
} as unknown as AuditResult;

const origUrl = window.location.href;
beforeEach(() => {
  window.zaraz = { track: vi.fn(), consent: { set: vi.fn() } };
  window.history.pushState({}, '', '/audyt-360/?url=https://sklep.pl');
  vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete window.zaraz;
  window.history.pushState({}, '', origUrl);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function wynikOgolny() {
  vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
  const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
  const utils = render(<AuditWizard />);
  await screen.findByTestId('wynik-ogolny');
  return utils;
}

const zgoda = () => screen.getByRole('checkbox', { name: TRESC_ZGODY_MARKETINGOWEJ });
const wyslij = () => screen.getByRole('button', { name: /Pokaż szczegóły i wyślij raport/ });

describe('AuditWizard Z2 (flaga włączona) — E3a bez e-maila, E3b po E4', () => {
  it('E3a: wynik ogólny widać od razu, bez e-maila; szczegółów (dashboard) brak', async () => {
    const capture = vi.spyOn(auditService, 'captureLead');
    await wynikOgolny();
    expect(screen.getByTestId('wynik-ogolny').textContent).toBe('72');
    expect(screen.getByTestId('wynik-ogolny').getAttribute('data-kolor')).toBe('zolty');
    expect(screen.queryByTestId('szczegoly')).toBeNull();
    expect(capture).not.toHaveBeenCalled();
  });

  it('(m2, −) zgoda marketingowa domyślnie NIEzaznaczona; telefon opcjonalny (bez required)', async () => {
    await wynikOgolny();
    expect((zgoda() as HTMLInputElement).checked).toBe(false);
    const tel = screen.getByLabelText(/Telefon \(opcjonalnie\)/) as HTMLInputElement;
    expect(tel.type).toBe('tel');
    expect(tel.required).toBe(false);
    expect(tel.maxLength).toBe(40);
    const email = screen.getByLabelText(/E-mail/) as HTMLInputElement;
    expect(email.required).toBe(true);
  });

  it('E4 bez ruszania zgody → capture-lead z audit_id, marketingConsent=false, telefon; potem E3b', async () => {
    const capture = vi
      .spyOn(auditService, 'captureLead')
      .mockResolvedValue({ ok: true, status: 200, data: PELNY });
    await wynikOgolny();
    fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'jan@firma.pl' } });
    fireEvent.change(screen.getByLabelText(/Telefon/), { target: { value: '600100200' } });
    fireEvent.click(wyslij());
    await screen.findByTestId('szczegoly');
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0][0]).toMatchObject({
      auditId: ID,
      email: 'jan@firma.pl',
      phone: '600100200',
      marketingConsent: false,
    });
    expect(capture.mock.calls[0][0].pdf).toBeUndefined();
    expect(screen.getByTestId('szczegoly').textContent).toContain('41');
    expect(
      screen.getByText('Dziękujemy. Pełny raport przygotujemy ręcznie i wyślemy na jan@firma.pl.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('wynik-ogolny')).toBeNull();
  });

  it('zaznaczona zgoda → marketingConsent=true', async () => {
    const capture = vi
      .spyOn(auditService, 'captureLead')
      .mockResolvedValue({ ok: true, status: 200, data: PELNY });
    await wynikOgolny();
    fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'jan@firma.pl' } });
    fireEvent.click(zgoda());
    fireEvent.click(wyslij());
    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(capture.mock.calls[0][0].marketingConsent).toBe(true);
  });

  it('(−) capture-lead 404 (wynik wygasł) → komunikat, bez szczegółów, zostaje E3a', async () => {
    vi.spyOn(auditService, 'captureLead').mockResolvedValue({ ok: false, status: 404 });
    await wynikOgolny();
    fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'jan@firma.pl' } });
    fireEvent.click(wyslij());
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Wynik audytu wygasł albo nie istnieje. Sprawdź stronę jeszcze raz.',
    );
    expect(screen.queryByTestId('szczegoly')).toBeNull();
    expect(screen.getByTestId('wynik-ogolny')).toBeTruthy();
  });

  it('(−) capture-lead 200 bez `data` → bez szczegółów (nic nie zmyślamy)', async () => {
    vi.spyOn(auditService, 'captureLead').mockResolvedValue({ ok: true, status: 200 });
    await wynikOgolny();
    fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'jan@firma.pl' } });
    fireEvent.click(wyslij());
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Szczegóły są chwilowo niedostępne. Spróbuj ponownie za chwilę.',
    );
    expect(screen.queryByTestId('szczegoly')).toBeNull();
  });

  it('flaga wyłączona → dawna bramka e-mail, bez ekranu wyniku ogólnego', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '');
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    const { container } = render(<AuditWizard />);
    await waitFor(() => {
      if (!container.querySelector('input[type="email"]')) throw new Error('brak bramki');
    });
    expect(screen.queryByTestId('wynik-ogolny')).toBeNull();
    expect(screen.getByRole('button', { name: /Pokaż raport/ })).toBeTruthy();
  });

  it('flaga wyłączona + odpowiedź z audit_id → szczegóły z capture-lead po bramce e-mail', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '');
    const capture = vi
      .spyOn(auditService, 'captureLead')
      .mockResolvedValue({ ok: true, status: 200, data: PELNY });
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    const { container } = render(<AuditWizard />);
    const input = await waitFor(() => {
      const el = container.querySelector('input[type="email"]');
      if (!el) throw new Error('brak bramki');
      return el as HTMLInputElement;
    });
    expect(screen.queryByTestId('szczegoly')).toBeNull();
    fireEvent.change(input, { target: { value: 'jan@firma.pl' } });
    fireEvent.click(screen.getByRole('button', { name: /Pokaż raport/ }));
    await screen.findByTestId('szczegoly');
    expect(capture.mock.calls[0][0]).toMatchObject({ auditId: ID });
    expect(capture.mock.calls[0][0].marketingConsent).toBeUndefined();
  });

  it('kolor wyniku: ≥ 90 zielony, 50–89 żółty, < 50 czerwony, brak liczby = brak', () => {
    expect(kolorWyniku(90)).toBe('zielony');
    expect(kolorWyniku(89)).toBe('zolty');
    expect(kolorWyniku(50)).toBe('zolty');
    expect(kolorWyniku(49)).toBe('czerwony');
    expect(kolorWyniku(null)).toBe('brak');
  });
});

describe('auditService Z2 — pola formularza capture-lead', () => {
  let wyslane: FormData | null;
  beforeEach(() => {
    wyslane = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init?: RequestInit) => {
        wyslane = init?.body as FormData;
        return new Response(JSON.stringify({ status: 'success', id: 'x', data: PELNY }), {
          status: 200,
        });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('(m2, −) bez zgody: pole marketing_consent NIE idzie; z audit_id wraca `data`', async () => {
    const r = await auditService.captureLead({ email: 'a@b.pl', url: 'https://a.pl', auditId: ID });
    expect(wyslane!.has('marketing_consent')).toBe(false);
    expect(wyslane!.get('audit_id')).toBe(ID);
    expect(r).toEqual({ ok: true, status: 200, data: PELNY });
  });

  it('marketingConsent=true → marketing_consent=1; telefon przycięty; pusty telefon nie idzie', async () => {
    await auditService.captureLead({
      email: 'a@b.pl',
      url: 'https://a.pl',
      auditId: ID,
      phone: ' 600 ',
      marketingConsent: true,
    });
    expect(wyslane!.get('marketing_consent')).toBe('1');
    expect(wyslane!.get('phone')).toBe('600');
    await auditService.captureLead({ email: 'a@b.pl', url: 'https://a.pl', phone: '   ' });
    expect(wyslane!.has('phone')).toBe(false);
  });

  it('runAudit: przekazuje audit_id i wynik ogólny', async () => {
    vi.mocked(auditService.runAudit).mockRestore(); // atrapa z beforeEach pliku
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              status: 'success',
              audit_id: ID,
              data: { client: { total_score: 72 } },
            }),
            { status: 200 },
          ),
      ),
    );
    expect(await auditService.runAudit('https://a.pl')).toEqual({
      client: { total_score: 72 },
      audit_id: ID,
    });
  });
});
