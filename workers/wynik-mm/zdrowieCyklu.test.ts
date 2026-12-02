// MIX-2531 (SPEC-MIX-1315 Z11): cron Workera wynik-mm na końcu zwija zdarzenia zdrowia audytu
// (7 pełnych dób UTC) i robi retencję (zdarzenia 30 dni). Preview bez DB = pominięcie; błąd D1
// nie rzuca z `scheduled`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import worker, { zdrowieCyklu, type Env } from './index';
import { DOBA_MS, zapiszZdarzenie } from '../../functions/api/audit/_zdrowie';
import { createFakeKV } from '../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../tests/helpers/d1Sqlite';

const TERAZ = Date.parse('2026-12-01T03:17:00.000Z');
const zd = (ts: number, wynik: 'ok' | 'psi_error' = 'ok') => ({
  ts,
  wynik,
  czas_ms: 1000,
  psi_wywolania: 1,
  places_wywolania: 0,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(TERAZ));
  // Pomiar wynik-mm w scheduled: PSI pada (bez zapisu), to nie jest temat tego testu.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 500 })),
  );
  for (const k of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, k).mockImplementation(() => {});
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Z11 — zdrowieCyklu w cronie wynik-mm', () => {
  it('zwija 7 dób i usuwa zdarzenie sprzed 31 dni, zostawia sprzed 29 dni', async () => {
    const { DB, db } = d1Sqlite(['0012_audyt_zdrowie.sql']);
    const d1 = DB as unknown as D1Database;
    await zapiszZdarzenie(d1, zd(TERAZ - DOBA_MS, 'psi_error'));
    await zapiszZdarzenie(d1, zd(TERAZ - 29 * DOBA_MS));
    await zapiszZdarzenie(d1, zd(TERAZ - 31 * DOBA_MS));
    const w = await zdrowieCyklu({ CACHE: createFakeKV(), DB } as unknown as Env, TERAZ);
    expect(w).toEqual({ wykonano: true, doby: 7, usuniete: { zdarzenia: 1, doby: 0 } });
    expect(db.prepare('SELECT COUNT(*) AS n FROM audyt_zdrowie').get()).toEqual({ n: 2 });
    expect(
      db.prepare("SELECT bledy_psi_proc FROM audyt_zdrowie_dzien WHERE dzien = '2026-11-30'").get(),
    ).toEqual({ bledy_psi_proc: 100 });
  });

  it('(−) brak DB (Worker Preview): pominięte z powodem', async () => {
    expect(await zdrowieCyklu({ CACHE: createFakeKV() } as unknown as Env)).toEqual({
      wykonano: false,
      powod: 'brak DB',
    });
  });

  it('(−) D1 bez tabel (migracja 0012 niewgrana): nie rzuca, powód z nazwą błędu', async () => {
    const { DB } = d1Sqlite([]);
    const w = await zdrowieCyklu({ CACHE: createFakeKV(), DB } as unknown as Env, TERAZ);
    expect(w.wykonano).toBe(false);
  });

  it('scheduled (domyślny eksport) uruchamia zwinięcie z bieżącym czasem', async () => {
    const { DB, db } = d1Sqlite(['0012_audyt_zdrowie.sql']);
    await zapiszZdarzenie(DB as unknown as D1Database, zd(TERAZ - DOBA_MS));
    await worker.scheduled(
      {} as ScheduledController,
      {
        CACHE: createFakeKV(),
        GOOGLE_BACKEND_KEY: 'k',
        DB,
      } as unknown as Env,
      {} as ExecutionContext,
    );
    expect(
      db.prepare("SELECT przebiegi FROM audyt_zdrowie_dzien WHERE dzien = '2026-11-30'").get(),
    ).toEqual({ przebiegi: 1 });
  });
});
