// MIX-2531 (SPEC-MIX-1315 Z11): pomiar zdrowia audytu na żywo — czyste funkcje (p95, % błędów,
// próg 5 %, koszt) i D1 na prawdziwym SQLite (zwinięcie dobowe, retencja 29/31 dni, raport 7 dób).
import { describe, it, expect } from 'vitest';
import {
  CENA_PLACES_USD,
  zapiszZapytaniaPlaces,
  DOBA_MS,
  KLUCZE_ZDARZENIA,
  cyklZdrowia,
  dzienUtc,
  kosztUsd,
  nowyStanZdrowia,
  p95,
  policzDzien,
  powyzejProgu,
  procentBledow,
  raportTygodniowy,
  retencjaZdrowia,
  zapiszZdarzenie,
  zdarzenieZdrowia,
  zwinDzien,
  type ZdarzenieZdrowia,
} from './_zdrowie';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';

const TERAZ = Date.parse('2026-12-01T03:17:00.000Z');
const baza = () => d1Sqlite(['0012_audyt_zdrowie.sql']);
type Baza = ReturnType<typeof baza>;
const D1 = (b: Baza) => b.DB as unknown as D1Database;

const zd = (over: Partial<ZdarzenieZdrowia> = {}): ZdarzenieZdrowia => ({
  ts: TERAZ,
  wynik: 'ok',
  czas_ms: 1000,
  psi_wywolania: 1,
  places_wywolania: 0,
  ...over,
});

describe('Z11 — p95 (najbliższa ranga)', () => {
  it('20 czasów 100..2000 w losowej kolejności → 1900 (element nr 19)', () => {
    const lista = [
      700, 1500, 100, 2000, 1200, 300, 1800, 900, 400, 1100, 1900, 200, 1600, 500, 1300, 800, 1700,
      600, 1400, 1000,
    ];
    expect(lista).toHaveLength(20);
    expect(p95(lista)).toBe(1900);
  });
  it('21 czasów 1..21 → 20 (ceil(19,95) = 20); 1 czas → ten czas; pusto → null', () => {
    expect(p95(Array.from({ length: 21 }, (_, i) => i + 1))).toBe(20);
    expect(p95([42])).toBe(42);
    expect(p95([])).toBeNull();
  });
  it('nie zmienia listy wejściowej', () => {
    const l = [3, 1, 2];
    p95(l);
    expect(l).toEqual([3, 1, 2]);
  });
});

describe('Z11 — odsetek błędów i próg 5 %', () => {
  it('zaokrąglenie do 2 miejsc: 1/3 → 33.33, 2/3 → 66.67, 1/8 → 12.5', () => {
    expect(procentBledow(1, 3)).toBe(33.33);
    expect(procentBledow(2, 3)).toBe(66.67);
    expect(procentBledow(1, 8)).toBe(12.5);
  });
  it('0 przebiegów z PSI → null (nie 0 %), próg nie zapala się', () => {
    expect(procentBledow(0, 0)).toBeNull();
    expect(powyzejProgu(null)).toBe(false);
  });
  it('granica 4.99 / 5.00 / 5.01 → false / false / true', () => {
    expect(procentBledow(499, 10_000)).toBe(4.99);
    expect(procentBledow(500, 10_000)).toBe(5);
    expect(procentBledow(501, 10_000)).toBe(5.01);
    expect(powyzejProgu(4.99)).toBe(false);
    expect(powyzejProgu(5.0)).toBe(false);
    expect(powyzejProgu(5.01)).toBe(true);
  });
});

describe('Z11 — zdarzenie bez danych osobowych', () => {
  it('obiekt zdarzenia ma DOKŁADNIE klucze z allowlisty', () => {
    const s = { ...nowyStanZdrowia(), licz: true, wynik: 'ok' as const, psi: 2, places: 1 };
    const z = zdarzenieZdrowia(s, TERAZ - 1234, TERAZ);
    expect(Object.keys(z).sort()).toEqual([...KLUCZE_ZDARZENIA].sort());
    expect(z).toEqual({
      ts: TERAZ,
      wynik: 'ok',
      czas_ms: 1234,
      psi_wywolania: 2,
      places_wywolania: 1,
    });
  });
  it('zapisany wiersz D1 ma tylko id + klucze allowlisty', async () => {
    const b = baza();
    expect(await zapiszZdarzenie(D1(b), zd())).toBe(true);
    const wiersz = b.db.prepare('SELECT * FROM audyt_zdrowie').get() as Record<string, unknown>;
    expect(Object.keys(wiersz).sort()).toEqual(['id', ...KLUCZE_ZDARZENIA].sort());
  });
  it('brak DB albo błąd D1 → false, bez wyjątku (fail-open)', async () => {
    expect(await zapiszZdarzenie(undefined, zd())).toBe(false);
    expect(await zapiszZdarzenie({} as D1Database, zd())).toBe(false);
  });
  it('D1 odrzuca wynik spoza listy (CHECK)', () => {
    const b = baza();
    expect(() =>
      b.db
        .prepare(
          'INSERT INTO audyt_zdrowie (ts, wynik, czas_ms, psi_wywolania, places_wywolania) VALUES (1, ?, 1, 0, 0)',
        )
        .run('https://firma.pl'),
    ).toThrow();
  });
});

describe('Z11 — zwinięcie doby', () => {
  it('% błędów liczy tylko przebiegi z PSI; timeout to błąd; koszt z Places', () => {
    const z = policzDzien('2026-11-30', [
      zd({ wynik: 'ok', czas_ms: 100 }),
      zd({ wynik: 'psi_error', czas_ms: 200, psi_wywolania: 2 }),
      zd({ wynik: 'timeout', czas_ms: 300 }),
      zd({ wynik: 'ok', czas_ms: 50, psi_wywolania: 0 }), // cache
      zd({ wynik: 'refused', czas_ms: 10, psi_wywolania: 0, places_wywolania: 0 }),
      zd({ wynik: 'ok', czas_ms: 400, places_wywolania: 3 }),
    ]);
    expect(z).toMatchObject({
      przebiegi: 6,
      z_psi: 4,
      bledy_psi: 2,
      bledy_psi_proc: 50,
      p95_ms: 400,
      psi_wywolania: 5,
      places_wywolania: 3,
    });
    expect(z.koszt_usd).toBe(kosztUsd(5, 3));
    expect(z.koszt_usd).toBeCloseTo(3 * CENA_PLACES_USD, 10);
  });
  it('zwinDzien bierze tylko zdarzenia z tej doby UTC i nadpisuje przy powtórce', async () => {
    const b = baza();
    const db = D1(b);
    const dzien = '2026-11-30';
    const od = Date.parse(`${dzien}T00:00:00.000Z`);
    await zapiszZdarzenie(db, zd({ ts: od - 1, wynik: 'psi_error' })); // doba wcześniej
    await zapiszZdarzenie(db, zd({ ts: od, czas_ms: 100 }));
    await zapiszZdarzenie(db, zd({ ts: od + DOBA_MS - 1, wynik: 'timeout', czas_ms: 900 }));
    await zapiszZdarzenie(db, zd({ ts: od + DOBA_MS, wynik: 'psi_error' })); // doba później
    const z = await zwinDzien(db, dzien, TERAZ);
    expect(z).toMatchObject({
      przebiegi: 2,
      z_psi: 2,
      bledy_psi: 1,
      bledy_psi_proc: 50,
      p95_ms: 900,
    });
    await zapiszZdarzenie(db, zd({ ts: od + 5, czas_ms: 50 }));
    await zwinDzien(db, dzien, TERAZ);
    const wiersze = b.db.prepare('SELECT * FROM audyt_zdrowie_dzien').all() as {
      przebiegi: number;
    }[];
    expect(wiersze).toHaveLength(1);
    expect(wiersze[0].przebiegi).toBe(3);
  });
});

describe('Z11 — retencja', () => {
  it('zdarzenie sprzed 29 dni zostaje, sprzed 31 dni znika', async () => {
    const b = baza();
    const db = D1(b);
    await zapiszZdarzenie(db, zd({ ts: TERAZ - 29 * DOBA_MS, czas_ms: 29 }));
    await zapiszZdarzenie(db, zd({ ts: TERAZ - 31 * DOBA_MS, czas_ms: 31 }));
    const w = await retencjaZdrowia(db, TERAZ);
    expect(w.zdarzenia).toBe(1);
    const zostaly = b.db.prepare('SELECT czas_ms FROM audyt_zdrowie').all() as {
      czas_ms: number;
    }[];
    expect(zostaly.map((r) => r.czas_ms)).toEqual([29]);
  });
  it('zwinięcie sprzed 11 miesięcy zostaje, sprzed 13 miesięcy znika', async () => {
    const b = baza();
    const db = D1(b);
    const wstaw = b.db.prepare(
      `INSERT INTO audyt_zdrowie_dzien (dzien, przebiegi, z_psi, bledy_psi, psi_wywolania,
        places_wywolania, koszt_usd, policzono) VALUES (?, 1, 1, 0, 1, 0, 0, 'x')`,
    );
    const d11 = dzienUtc(TERAZ - 335 * DOBA_MS);
    const d13 = dzienUtc(TERAZ - 396 * DOBA_MS);
    wstaw.run(d11);
    wstaw.run(d13);
    const w = await retencjaZdrowia(db, TERAZ);
    expect(w.doby).toBe(1);
    const zostaly = b.db.prepare('SELECT dzien FROM audyt_zdrowie_dzien').all() as {
      dzien: string;
    }[];
    expect(zostaly.map((r) => r.dzien)).toEqual([d11]);
  });
});

describe('MIX-2586 K2 — koszt zapytań Z13 (audyt_zdrowie_places)', () => {
  const bazaZ13 = () => d1Sqlite(['0012_audyt_zdrowie.sql', '0013_audyt_zdrowie_places.sql']);

  it('zwinięcie doby: Z13 dodaje się do places_wywolania i kosztu, bez zmiany przebiegów i p95', async () => {
    const b = bazaZ13();
    const db = D1(b);
    const dzien = dzienUtc(TERAZ - DOBA_MS);
    const od = Date.parse(`${dzien}T00:00:00.000Z`);
    await zapiszZdarzenie(
      db,
      zd({ ts: od + 10, czas_ms: 900, psi_wywolania: 1, places_wywolania: 1 }),
    );
    expect(await zapiszZapytaniaPlaces(db, od + 20, 3)).toBe(true);
    expect(await zapiszZapytaniaPlaces(db, od + DOBA_MS + 5, 2)).toBe(true); // następna doba
    expect(await zapiszZapytaniaPlaces(db, od + 30, 0)).toBe(false); // 0 zapytań = brak wiersza
    const z = await zwinDzien(db, dzien, TERAZ);
    expect(z.places_wywolania).toBe(4);
    expect(z.koszt_usd).toBeCloseTo(4 * CENA_PLACES_USD, 6);
    expect(z.przebiegi).toBe(1);
    expect(z.p95_ms).toBe(900);
  });

  it('retencja: wiersz Z13 sprzed 31 dni znika, sprzed 29 zostaje', async () => {
    const b = bazaZ13();
    const db = D1(b);
    await zapiszZapytaniaPlaces(db, TERAZ - 29 * DOBA_MS, 1);
    await zapiszZapytaniaPlaces(db, TERAZ - 31 * DOBA_MS, 2);
    await retencjaZdrowia(db, TERAZ);
    const zostaly = b.db.prepare('SELECT zapytania FROM audyt_zdrowie_places').all();
    expect(zostaly).toEqual([{ zapytania: 1 }]);
  });

  it('bez migracji 0013: zwinięcie i retencja działają (Z13 = 0), zapis zwraca false', async () => {
    const b = baza();
    const db = D1(b);
    expect(await zapiszZapytaniaPlaces(db, TERAZ, 3)).toBe(false);
    const z = await zwinDzien(db, dzienUtc(TERAZ - DOBA_MS), TERAZ);
    expect(z.places_wywolania).toBe(0);
    await expect(retencjaZdrowia(db, TERAZ)).resolves.toBeTruthy();
  });
});

describe('Z11 — cykl crona i raport tygodniowy', () => {
  it('cykl zwija 7 pełnych dób (bez bieżącej) i robi retencję', async () => {
    const b = baza();
    const db = D1(b);
    await zapiszZdarzenie(db, zd({ ts: TERAZ - DOBA_MS }));
    await zapiszZdarzenie(db, zd({ ts: TERAZ - 60_000 })); // bieżąca doba: nie zwijana
    await zapiszZdarzenie(db, zd({ ts: TERAZ - 40 * DOBA_MS }));
    const w = await cyklZdrowia(db, TERAZ);
    expect(w.doby).toEqual([
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
    ]);
    expect(w.usuniete.zdarzenia).toBe(1);
    const r = await raportTygodniowy(db);
    expect(r.rollups.map((x) => x.dzien)[0]).toBe('2026-11-30');
    expect(r.rollups).toHaveLength(7);
    expect(r.rollups[0].przebiegi).toBe(1);
  });

  const raportZ = async (bledy: number, wszystkie: number) => {
    const b = baza();
    b.db
      .prepare(
        `INSERT INTO audyt_zdrowie_dzien (dzien, przebiegi, z_psi, bledy_psi, psi_wywolania,
          places_wywolania, koszt_usd, policzono) VALUES ('2026-11-30', ?, ?, ?, ?, 0, 0, 'x')`,
      )
      .run(wszystkie, wszystkie, bledy, wszystkie);
    return raportTygodniowy(D1(b));
  };
  it('psiErrorAbove5pct na granicy 4.99 / 5.00 / 5.01 → false / false / true', async () => {
    const a = await raportZ(499, 10_000);
    const b = await raportZ(500, 10_000);
    const c = await raportZ(501, 10_000);
    expect([a.psiErrorPct7d, b.psiErrorPct7d, c.psiErrorPct7d]).toEqual([4.99, 5, 5.01]);
    expect([a.psiErrorAbove5pct, b.psiErrorAbove5pct, c.psiErrorAbove5pct]).toEqual([
      false,
      false,
      true,
    ]);
  });
  it('najwyżej 7 ostatnich dób, najnowsza pierwsza; % z sumy 7 dób', async () => {
    const b = baza();
    const wstaw = b.db.prepare(
      `INSERT INTO audyt_zdrowie_dzien (dzien, przebiegi, z_psi, bledy_psi, psi_wywolania,
        places_wywolania, koszt_usd, policzono) VALUES (?, 10, 10, ?, 10, 1, ?, 'x')`,
    );
    for (let i = 1; i <= 9; i++) wstaw.run(dzienUtc(TERAZ - i * DOBA_MS), i === 9 ? 10 : 1, 0.035);
    const r = await raportTygodniowy(D1(b));
    expect(r.rollups).toHaveLength(7);
    expect(r.rollups[0].dzien).toBe('2026-11-30');
    expect(r.rollups[6].dzien).toBe('2026-11-24');
    expect(r.psiErrorPct7d).toBe(10); // 7/70; doba z 10 błędami jest 9. wstecz, poza oknem
    expect(r.psiErrorAbove5pct).toBe(true);
    expect(r.kosztUsd7d).toBe(0.245);
  });
  it('pusta tabela → brak dób, null %, sygnał false', async () => {
    const r = await raportTygodniowy(D1(baza()));
    expect(r).toMatchObject({ rollups: [], psiErrorPct7d: null, psiErrorAbove5pct: false });
  });
});
