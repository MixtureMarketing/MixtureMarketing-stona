import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import {
  AuditError,
  auditService,
  czytajStrumienAudytu,
  type AuditOgolny,
  type KrokAudytu,
} from '@/services/auditService';
import { ETYKIETY_KROKOW } from '@/components/features/audit/audytTeksty';

/**
 * MIX-2449 (Z7, spec MIX-1315 E2) za flagą VITE_MM_AUDYT_NA_ZYWO: kreator czyta strumień postępu
 * NDJSON z run_audit i zapala kroki w kolejności UKOŃCZENIA; bez animacji na czas (dawny
 * AuditProgress tylko przy fladze wyłączonej).
 */

vi.mock('@/components/features/audit/steps/AuditProgress', () => ({
  default: () => <div data-testid="animacja-na-czas" />,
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

const ID = 'cd'.repeat(32);
const OGOLNY: AuditOgolny = { client: { url: 'https://sklep.pl/', total_score: 72 }, audit_id: ID };

/** Strumień z kawałków tekstu (granice kawałków celowo w środku linii). */
function strumien(kawalki: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const k of kawalki) c.enqueue(enc.encode(k));
      c.close();
    },
  });
}
const L = (o: object) => `${JSON.stringify(o)}\n`;
const krok = (step: string, status = 'ok', elapsed_ms = 100) =>
  L({ type: 'step', step, status, elapsed_ms });

describe('czytajStrumienAudytu', () => {
  it('kroki podaje w kolejności nadejścia, wynik z linii result (także przy liniach dzielonych)', async () => {
    const tekst =
      krok('pre_psi', 'ok', 900) +
      krok('maps', 'skipped', 1200) +
      krok('html', 'error', 2000) +
      krok('psi', 'ok', 21000) +
      krok('score', 'ok', 21010) +
      L({ type: 'result', status: 'success', audit_id: ID, data: OGOLNY, elapsed_ms: 21011 });
    const kawalki = [tekst.slice(0, 7), tekst.slice(7, 70), tekst.slice(70, 71), tekst.slice(71)];
    const kroki: KrokAudytu[] = [];
    const wynik = await czytajStrumienAudytu(strumien(kawalki), (k) => kroki.push(k));
    expect(kroki.map((k) => `${k.step}:${k.status}`)).toEqual([
      'pre_psi:ok',
      'maps:skipped',
      'html:error',
      'psi:ok',
      'score:ok',
    ]);
    expect(kroki[3].elapsed_ms).toBe(21000);
    expect(wynik.audit_id).toBe(ID);
    expect(wynik.client.total_score).toBe(72);
  });

  it('linia error → AuditError z kodem i komunikatem serwera', async () => {
    const s = strumien([
      krok('pre_psi'),
      krok('psi', 'error'),
      L({ type: 'error', status: 'error', code: 503, message: 'PSI niedostępny' }),
    ]);
    const e = await czytajStrumienAudytu(s, () => {}).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AuditError);
    expect((e as AuditError).status).toBe(503);
    expect((e as AuditError).message).toBe('PSI niedostępny');
  });

  it('strumień urwany bez linii końcowej → AuditError(0), bez zgadywania wyniku', async () => {
    const e = await czytajStrumienAudytu(strumien([krok('pre_psi'), krok('psi')]), () => {}).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(AuditError);
    expect((e as AuditError).status).toBe(0);
  });

  it('nieznany krok albo status i uszkodzona linia są pomijane', async () => {
    const kroki: KrokAudytu[] = [];
    await czytajStrumienAudytu(
      strumien([
        krok('<img>'),
        krok('psi', 'zrobione'),
        '{to nie json\n',
        krok('html'),
        L({ type: 'result', status: 'success', data: OGOLNY }),
      ]),
      (k) => kroki.push(k),
    );
    expect(kroki.map((k) => k.step)).toEqual(['html']);
  });
});

describe('auditService.runAudit z onKrok', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('wysyła Accept NDJSON i czyta strumień', async () => {
    const f = vi.fn(
      async () =>
        new Response(
          strumien([krok('psi'), L({ type: 'result', status: 'success', data: OGOLNY })]),
          { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } },
        ),
    );
    vi.stubGlobal('fetch', f);
    const kroki: KrokAudytu[] = [];
    const w = await auditService.runAudit('https://sklep.pl', '', 'tok', (k) => kroki.push(k));
    const init = (f.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>).Accept).toContain('application/x-ndjson');
    expect(kroki.map((k) => k.step)).toEqual(['psi']);
    expect(w.client.total_score).toBe(72);
  });

  it('serwer bez strumienia (JSON) → zwykły wynik; bez onKrok brak Accept NDJSON', async () => {
    const f = vi.fn(
      async () =>
        new Response(JSON.stringify({ status: 'success', audit_id: ID, data: OGOLNY }), {
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', f);
    const w1 = await auditService.runAudit('https://sklep.pl', '', 'tok', () => {});
    expect(w1.audit_id).toBe(ID);
    await auditService.runAudit('https://sklep.pl', '', 'tok');
    const init = (f.mock.calls[1] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>).Accept).toBeUndefined();
  });
});

describe('AuditWizard E2 za flagą — kroki ze strumienia w kolejności ukończenia', () => {
  const origUrl = window.location.href;
  let podajKrok: (k: KrokAudytu) => void = () => {};
  let zakoncz: (w: AuditOgolny) => void = () => {};

  beforeEach(() => {
    window.zaraz = { track: vi.fn(), consent: { set: vi.fn() } };
    window.history.pushState({}, '', '/audyt-360/?url=https://sklep.pl');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(auditService, 'runAudit').mockImplementation(
      (_u, _c, _t, onKrok) =>
        new Promise<AuditOgolny>((res) => {
          podajKrok = (k) => onKrok?.(k);
          zakoncz = res;
        }),
    );
  });
  afterEach(() => {
    delete window.zaraz;
    window.history.pushState({}, '', origUrl);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const kolejnoscNaEkranie = () =>
    within(screen.getByTestId('kroki-ukonczone'))
      .getAllByRole('listitem')
      .map((li) => li.getAttribute('data-krok'));

  it('kroki zapalają się w kolejności nadejścia (Mapy przed PSI), potem E3a', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    render(<AuditWizard />);
    await screen.findByTestId('postep-na-zywo');
    expect(screen.queryByTestId('animacja-na-czas')).toBeNull();
    const wywolanie = vi.mocked(auditService.runAudit).mock.calls[0] as unknown[];
    expect(wywolanie[0]).toBe('https://sklep.pl');
    expect(typeof wywolanie[3]).toBe('function');

    act(() => podajKrok({ step: 'pre_psi', status: 'ok', elapsed_ms: 800 }));
    act(() => podajKrok({ step: 'maps', status: 'ok', elapsed_ms: 1500 }));
    expect(kolejnoscNaEkranie()).toEqual(['pre_psi', 'maps']);
    // Bez nowej linii nic nie przybywa (brak zegara „na czas”).
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
    act(() => podajKrok({ step: 'psi', status: 'error', elapsed_ms: 20_000 }));
    act(() => podajKrok({ step: 'html', status: 'ok', elapsed_ms: 20_100 }));
    expect(kolejnoscNaEkranie()).toEqual(['pre_psi', 'maps', 'psi', 'html']);
    expect(screen.getByText(/nie udało się · 20,0 s/)).toBeTruthy();
    expect(
      within(screen.getByTestId('kroki-w-toku'))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining(ETYKIETY_KROKOW.score)]);

    await act(async () => zakoncz(OGOLNY));
    await screen.findByTestId('wynik-ogolny');
    expect(screen.queryByTestId('postep-na-zywo')).toBeNull();
  });

  it('flaga wyłączona → dawny kreator z animacją, bez strumienia (runAudit bez onKrok)', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '');
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    render(<AuditWizard />);
    await screen.findByTestId('animacja-na-czas');
    expect(screen.queryByTestId('postep-na-zywo')).toBeNull();
    await waitFor(() => expect(auditService.runAudit).toHaveBeenCalledTimes(1));
    expect((vi.mocked(auditService.runAudit).mock.calls[0] as unknown[]).length).toBe(3);
  });
});

describe('E2 bez animacji na czas (dowód grep)', () => {
  const zrodlo = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

  // MIX-2553 (Z9): spec E2 wymaga licznika sekund i T6 po 25 s — jedyny zegar to licznik
  // w useSekundyOdStartu; kroki i pasek dalej wyłącznie ze strumienia (test kolejności wyżej:
  // bez nowej linii nic nie przybywa).
  it('AuditPostep: jeden zegar (licznik sekund), bez animacji postępu na czas', () => {
    const kod = zrodlo('components/features/audit/steps/AuditPostep.tsx');
    expect(kod).not.toMatch(/setTimeout|requestAnimationFrame/);
    expect(kod.match(/setInterval\(/g) ?? []).toHaveLength(1);
    expect(kod.match(/useState\(/g) ?? []).toHaveLength(1);
    // licznik nie wpływa na pasek ani listę kroków
    expect(kod).toMatch(/const procent = Math\.round\(\(ukonczone\.length \/ kolejnosc\.length\)/);
  });

  it('AuditWizard: dawna animacja AuditProgress renderowana tylko przy fladze wyłączonej', () => {
    const kod = zrodlo('components/features/audit/AuditWizard.tsx');
    const uzycia = kod.match(/<AuditProgress\b[^]*?\/>/g) ?? [];
    expect(uzycia).toHaveLength(1);
    expect(kod).toMatch(/step === 'SCANNING' && !naZywo && \(\s*<AuditProgress\b/);
    expect(kod).toMatch(/step === 'SCANNING' && naZywo && \(\s*<Suspense[^>]*>\s*<AuditPostep\b/);
  });
});

describe('MIX-2586 (K1): krok „maps” na liście E2 tylko przy włączonym Places', () => {
  it('Places wyłączony i brak linii maps → 4 kroki (pasek nie czeka na Mapy)', async () => {
    const { krokiDoPokazania } = await import('@/components/features/audit/steps/AuditPostep');
    expect(krokiDoPokazania(false, new Set())).toEqual(['pre_psi', 'html', 'psi', 'score']);
  });
  it('Places włączony → 5 kroków; wyłączony, ale linia maps przyszła → 5 kroków', async () => {
    const { krokiDoPokazania } = await import('@/components/features/audit/steps/AuditPostep');
    const pelna = ['pre_psi', 'html', 'psi', 'score', 'maps'];
    expect(krokiDoPokazania(true, new Set())).toEqual(pelna);
    expect(krokiDoPokazania(false, new Set(['maps'] as const))).toEqual(pelna);
  });
});
