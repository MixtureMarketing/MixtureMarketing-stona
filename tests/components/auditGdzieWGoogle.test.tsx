import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { auditService, type AuditOgolny } from '@/services/auditService';
import { auditGdzieService, type GdzieWGoogleWynik } from '@/services/auditGdzieService';
import { zapytanieGdzie, pustePolaGdzie } from '@/components/features/audit/AuditGdzieWGoogle';
import { E1 } from '@/components/features/audit/audytTeksty';

/**
 * MIX-2532 (Z13, spec MIX-1315 sekcja 7): „Gdzie jesteś w Google” za VITE_MM_AUDYT_PLACES.
 * Wyłączony: brak pól na E1, brak zapytania i bloku. Włączony (z atrapą serwera): blok w E3a.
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
vi.mock('@/components/features/audit/steps/AuditDashboard', () => ({ default: () => null }));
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
const OGOLNY: AuditOgolny = { client: { url: 'https://sklep.pl/', total_score: 72 }, audit_id: ID };
const WYNIK: GdzieWGoogleWynik = {
  zrodlo: 'dane: Google Maps',
  miasto: 'Rzeszów',
  hasla: [
    {
      haslo: 'hydraulik',
      pozycja: 7,
      konkurenci: [
        { nazwa: 'Firma X', ocena: 4.8, opinie: 120 },
        { nazwa: 'Firma Y', ocena: 4.6, opinie: 85 },
        { nazwa: 'Firma Z', ocena: null, opinie: null },
      ],
    },
    { haslo: 'kanalizacja', pozycja: null, konkurenci: [] },
    { haslo: 'ogrzewanie', pozycja: null, konkurenci: [], niedostepne: true },
  ],
};

const origUrl = window.location.href;
let runAudit: ReturnType<typeof vi.spyOn>;
let gdzie: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  window.zaraz = { track: vi.fn(), consent: { set: vi.fn() } };
  window.history.pushState({}, '', '/audyt-360/');
  runAudit = vi.spyOn(auditService, 'runAudit').mockResolvedValue(OGOLNY);
  gdzie = vi.spyOn(auditGdzieService, 'gdzieWGoogle').mockResolvedValue(WYNIK);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete window.zaraz;
  window.history.pushState({}, '', origUrl);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function kreator(places: string) {
  vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
  vi.stubEnv('VITE_MM_AUDYT_PLACES', places);
  const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
  return render(<AuditWizard />);
}

/** MIX-2532 r3: E1 audytu na żywo to ekran Z9 (`AuditStartNaZywo`, treści z audytTeksty E1). */
function wypelnij(z: { miasto?: string; hasla?: string[] } = {}) {
  expect(screen.getByTestId('ekran-e1')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(E1.etykietaAdresu), {
    target: { value: 'https://sklep.pl' },
  });
  fireEvent.change(screen.getByLabelText(E1.etykietaFirmy), {
    target: { value: 'Hydro Rzeszów' },
  });
  if (z.miasto !== undefined)
    fireEvent.change(screen.getByLabelText('Miasto'), { target: { value: z.miasto } });
  (z.hasla ?? []).forEach((h, i) =>
    fireEvent.change(screen.getByLabelText(`Hasło ${i + 1}`), { target: { value: h } }),
  );
  fireEvent.click(screen.getByRole('button', { name: E1.przycisk }));
}

describe('K5: VITE_MM_AUDYT_PLACES wyłączony', () => {
  it.each(['', '0', 'true'])(
    'wartość %j: brak pól na E1, brak zapytania, brak bloku w E3a',
    async (v) => {
      await kreator(v);
      expect(screen.queryByTestId('gdzie-pola')).toBeNull();
      expect(screen.queryByLabelText('Miasto')).toBeNull();
      wypelnij();
      await screen.findByTestId('wynik-ogolny');
      expect(runAudit).toHaveBeenCalledTimes(1);
      expect(gdzie).not.toHaveBeenCalled();
      expect(screen.queryByTestId('gdzie-wynik')).toBeNull();
    },
  );

  it('flaga Places bez audytu na żywo: brak pól i zapytania', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '');
    vi.stubEnv('VITE_MM_AUDYT_PLACES', '1');
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    render(<AuditWizard />);
    expect(screen.queryByTestId('gdzie-pola')).toBeNull();
  });
});

describe('K5: VITE_MM_AUDYT_PLACES = 1 (atrapa serwera)', () => {
  it('E1 ma pola; E3a pokazuje blok: miejsce, 3 konkurentów, „dane: Google Maps”', async () => {
    await kreator('1');
    expect(screen.getByTestId('gdzie-pola')).toBeTruthy();
    wypelnij({ miasto: ' Rzeszów ', hasla: ['hydraulik', '', 'kanalizacja'] });
    await screen.findByTestId('gdzie-wynik');
    expect(gdzie).toHaveBeenCalledWith({
      auditId: ID,
      firma: 'Hydro Rzeszów',
      miasto: 'Rzeszów',
      hasla: ['hydraulik', 'kanalizacja'],
    });
    expect(screen.getByTestId('wynik-ogolny')).toBeTruthy();
    const blok = screen.getByTestId('gdzie-wynik');
    expect(blok.textContent).toContain('Lista firm w Mapach Google dla hasła');
    expect(blok.textContent).not.toMatch(/pozycja w Google/i);
    expect(screen.getByTestId('gdzie-zrodlo').textContent).toBe('dane: Google Maps');
    const pozycje = screen.getAllByTestId('gdzie-pozycja').map((p) => p.textContent);
    expect(pozycje[0]).toContain('7. miejscu');
    expect(pozycje[1]).toContain('Nie ma Cię w pierwszych 20');
    const konk = screen.getAllByTestId('gdzie-konkurent').map((k) => k.textContent);
    expect(konk).toEqual([
      'Firma X (4,8, 120 opinii)',
      'Firma Y (4,6, 85 opinii)',
      'Firma Z (—, — opinii)',
    ]);
    expect(blok.textContent).toContain('Nie udało się sprawdzić tego hasła.');
  });

  it('bez miasta albo bez haseł: brak zapytania i bloku', async () => {
    await kreator('1');
    wypelnij({ miasto: '', hasla: ['hydraulik'] });
    await screen.findByTestId('wynik-ogolny');
    expect(gdzie).not.toHaveBeenCalled();
    expect(screen.queryByTestId('gdzie-wynik')).toBeNull();
  });

  it('serwer odmówił (null): E3a bez bloku, bez błędu', async () => {
    gdzie.mockResolvedValue(null);
    await kreator('1');
    wypelnij({ miasto: 'Rzeszów', hasla: ['hydraulik'] });
    await screen.findByTestId('wynik-ogolny');
    await waitFor(() => expect(gdzie).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('gdzie-wynik')).toBeNull();
  });
});

describe('zapytanieGdzie', () => {
  it('przycina, pomija puste hasła, najwyżej 3', () => {
    expect(zapytanieGdzie(' F ', { miasto: ' M ', hasla: [' a ', '', 'b', 'c', 'd'] })).toEqual({
      firma: 'F',
      miasto: 'M',
      hasla: ['a', 'b', 'c'],
    });
    expect(zapytanieGdzie('', { miasto: 'M', hasla: ['a'] })).toBeNull();
    expect(zapytanieGdzie('F', pustePolaGdzie())).toBeNull();
  });
});

describe('auditGdzieService.gdzieWGoogle', () => {
  it('404 (wyłączony serwer) → null; sukces → wynik; adres = /api/audit/gdzie_w_google', async () => {
    gdzie.mockRestore();
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'success', ...WYNIK }), { status: 200 }),
      );
    vi.stubGlobal('fetch', f);
    const p = { auditId: ID, firma: 'F', miasto: 'Rzeszów', hasla: ['a'] };
    expect(await auditGdzieService.gdzieWGoogle(p)).toBeNull();
    expect(await auditGdzieService.gdzieWGoogle(p)).toEqual(WYNIK);
    expect(f.mock.calls[0][0]).toBe('/api/audit/gdzie_w_google');
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({
      audit_id: ID,
      firma: 'F',
      miasto: 'Rzeszów',
      hasla: ['a'],
    });
    vi.unstubAllGlobals();
  });
});

describe('MIX-2532 r2 (R1): droga strumienia Z7 w kreatorze', () => {
  it('włączony: runAudit ze strumieniem (onKrok), zapytanie Z13 dopiero po linii końcowej', async () => {
    const kolejnosc: string[] = [];
    runAudit.mockImplementation(async (...args: unknown[]) => {
      const onKrok = args[3] as ((k: unknown) => void) | undefined;
      expect(typeof onKrok).toBe('function');
      onKrok!({ step: 'maps', status: 'ok', elapsed_ms: 10 });
      kolejnosc.push('wynik');
      return OGOLNY;
    });
    gdzie.mockImplementation(async () => {
      kolejnosc.push('gdzie');
      return WYNIK;
    });
    await kreator('1');
    wypelnij({ miasto: 'Rzeszów', hasla: ['hydraulik'] });
    await screen.findByTestId('gdzie-wynik');
    expect(kolejnosc).toEqual(['wynik', 'gdzie']);
    expect(gdzie).toHaveBeenCalledTimes(1);
  });

  it('wyłączony: strumień biegnie (onKrok), 0 zapytań Z13 i brak bloku', async () => {
    runAudit.mockImplementation(async (...args: unknown[]) => {
      expect(typeof args[3]).toBe('function');
      return OGOLNY;
    });
    await kreator('');
    wypelnij();
    await screen.findByTestId('wynik-ogolny');
    expect(runAudit).toHaveBeenCalledTimes(1);
    expect(gdzie).not.toHaveBeenCalled();
    expect(screen.queryByTestId('gdzie-wynik')).toBeNull();
  });
});
