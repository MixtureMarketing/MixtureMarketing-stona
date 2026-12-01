import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';
import { wykonajRetencje, czasD1, MAKS_ADRESOW, DNI_ADRESU } from './_retencja';
import { RETENCJA_ADRESU_DNI } from './capture-lead';

// MIX-2498 (spec Z14): adres strony leada z audytu zapisany z e-mailem (capture-lead Z2, kolumna
// `website_retain_until` = zapis + 90 dni, migracja 0011) znika po terminie; lead zostaje.
// Prawdziwy SQLite z pełnym łańcuchem migracji strony (0001–0011). Czas: 01.12.2026 03:17 UTC (cron).
const TERAZ = Date.parse('2026-12-01T03:17:00.000Z');
const DZIEN = 86_400_000;
const MIGRACJE_PELNE = [
  '0001_init.sql',
  '0002_leads_add_source_company.sql',
  '0003_estimation_core.sql',
  '0004_est_modules_goals.sql',
  '0005_est_snapshot_offer_fields.sql',
  '0006_est_quote_lifecycle.sql',
  '0007_est_client_content.sql',
  '0008_est_quote_closed.sql',
  '0009_leads_updated_at.sql',
  '0010_linear_leady.sql',
  '0010_rate_counters.sql',
  '0011_leads_audyt_zgoda.sql',
];
// Dane osobowe z testu: żadna z tych wartości nie może trafić do logu ani wyniku.
const EMAIL = 'jan.kowalski@firma-z14.pl';
const TELEFON = '+48 600 100 200';
const ADRES = 'https://sklep-z14.pl/oferta';
const DETAILS = JSON.stringify({
  score: 61,
  pdf_key: 'audit/1764558000000_00000000-0000-4000-8000-000000000999.pdf',
  audyt: { wyniki: { wydajnosc: 55, seo: 90 }, ssl: true, problemy: ['NO_PIXEL'] },
});

let logi: string[] = [];
beforeEach(() => {
  logi = [];
  for (const k of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => {
      logi.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Db = ReturnType<typeof d1Sqlite>['db'];
let licznik = 0;
interface Lead {
  zapis: number; // ms: moment zapisu leada (created_at)
  retain?: string | null; // undefined = zapis + RETENCJA_ADRESU_DNI (jak capture-lead)
  source?: string;
  website?: string | null;
  sourceUrl?: string | null;
}
function lead(db: Db, o: Lead) {
  licznik += 1;
  const id = `00000000-0000-4000-9000-${String(licznik).padStart(12, '0')}`;
  const retain =
    o.retain === undefined
      ? new Date(o.zapis + RETENCJA_ADRESU_DNI * DZIEN).toISOString()
      : o.retain;
  db.prepare(
    `INSERT INTO leads (id, email, name, phone, company, website, source, source_url, details, status,
       created_at, updated_at, website_retain_until)
     VALUES (?, ?, 'Lead z audytu', ?, 'Firma Z14', ?, ?, ?, ?, 'new', ?, ?, ?)`,
  ).run(
    id,
    EMAIL,
    TELEFON,
    o.website === undefined ? ADRES : o.website,
    o.source ?? 'audit',
    o.sourceUrl === undefined ? ADRES : o.sourceUrl,
    DETAILS,
    czasD1(o.zapis),
    czasD1(o.zapis),
    retain,
  );
  return id;
}
type Wiersz = Record<string, unknown> & {
  website: string | null;
  source_url: string | null;
  updated_at: string;
};
const wiersz = (db: Db, id: string) =>
  db.prepare('SELECT * FROM leads WHERE id = ?').get(id) as Wiersz | undefined;
const adres = (db: Db, id: string) => {
  const w = wiersz(db, id);
  return w ? [w.website, w.source_url] : 'brak wiersza';
};
const dniTemu = (n: number, plusMs = 0) => TERAZ - n * DZIEN + plusMs;

/** Wszystkie tabele oprócz `leads` (zawartość), do sprawdzenia, że reguła adresu ich nie rusza. */
function inneTabele(db: Db) {
  const tabele = (
    db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all() as { name: string }[]
  )
    .map((t) => t.name)
    .filter((n) => n !== 'leads');
  return Object.fromEntries(
    tabele.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()]),
  );
}

describe('retencja adresu strony: granica 89/90/91 dni (website_retain_until)', () => {
  it('(+) zapis 91 dni temu: adres i adres źródłowy wyczyszczone, lead zostaje z resztą danych', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(91) });
    const przed = wiersz(db, id)!;
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ do_usuniecia: 1, usuniete: 1, id: [id] });
    expect(w.adresy.prog).toBe('2026-12-01T03:17:00.000Z');
    const po = wiersz(db, id)!;
    expect([po.website, po.source_url]).toEqual([null, null]);
    // Lead zostaje: e-mail, telefon, nazwa, firma, details, termin i czas zapisu bez zmian.
    for (const k of [
      'email',
      'phone',
      'name',
      'company',
      'details',
      'source',
      'status',
      'created_at',
      'website_retain_until',
      'marketing_consent',
    ]) {
      expect(po[k], k).toEqual(przed[k]);
    }
    expect(w.leady.do_usuniecia).toBe(0);
  });

  it('(−) zapis 89 dni temu (termin za 1 dzień): adres zostaje', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(89) });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ do_usuniecia: 0, usuniete: 0, id: [] });
    expect(adres(db, id)).toEqual([ADRES, ADRES]);
  });

  it('(−) granica: termin równy „teraz” (zapis dokładnie 90 dni temu) zostaje; 1 ms po terminie znika', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const rowny = lead(db, { zapis: dniTemu(90) });
    const minuty = lead(db, { zapis: dniTemu(90, -1) });
    expect(wiersz(db, rowny)!.website_retain_until).toBe(new Date(TERAZ).toISOString());
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.id).toEqual([minuty]);
    expect(adres(db, rowny)).toEqual([ADRES, ADRES]);
    expect(adres(db, minuty)).toEqual([null, null]);
  });

  it('(+) termin dosłownie teraz−1 dzień i teraz+1 dzień (format ISO z capture-lead)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const stary = lead(db, {
      zapis: dniTemu(91),
      retain: new Date(TERAZ - DZIEN).toISOString(),
    });
    const nowy = lead(db, { zapis: dniTemu(89), retain: new Date(TERAZ + DZIEN).toISOString() });
    await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect([adres(db, stary), adres(db, nowy)]).toEqual([
      [null, null],
      [ADRES, ADRES],
    ]);
  });

  it('(+) tylko jeden z adresów ustawiony: też czyszczony; oba już NULL = brak kandydata', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const tylkoWebsite = lead(db, { zapis: dniTemu(100), sourceUrl: null });
    const tylkoZrodlo = lead(db, { zapis: dniTemu(100), website: null });
    const pusty = lead(db, { zapis: dniTemu(100), website: null, sourceUrl: null });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.id.sort()).toEqual([tylkoWebsite, tylkoZrodlo].sort());
    expect(w.adresy.id).not.toContain(pusty);
    for (const id of [tylkoWebsite, tylkoZrodlo, pusty])
      expect(adres(db, id)).toEqual([null, null]);
    // Drugi przebieg nie ma już nic do zrobienia.
    const w2 = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w2.adresy.do_usuniecia).toBe(0);
  });
});

describe('retencja adresu: stary przepływ bez terminu (MIX-2501, U1): zapis + 90 dni', () => {
  it('(+) stała DNI_ADRESU równa RETENCJA_ADRESU_DNI z capture-lead (90, decyzja P2)', () => {
    expect(DNI_ADRESU).toBe(RETENCJA_ADRESU_DNI);
    expect(DNI_ADRESU).toBe(90);
  });

  it('(+) zapis 91 dni temu, website_retain_until NULL: adres wyczyszczony, lead zostaje z resztą danych', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(91), retain: null });
    const przed = wiersz(db, id)!;
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ do_usuniecia: 1, usuniete: 1, id: [id] });
    const po = wiersz(db, id)!;
    expect([po.website, po.source_url]).toEqual([null, null]);
    for (const k of [
      'email',
      'phone',
      'name',
      'company',
      'details',
      'source',
      'status',
      'created_at',
    ]) {
      expect(po[k], k).toEqual(przed[k]);
    }
    expect(po.website_retain_until).toBeNull();
    expect(w.leady.do_usuniecia).toBe(0);
  });

  it('(−) zapis 89 dni temu, website_retain_until NULL: adres zostaje', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(89), retain: null });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ do_usuniecia: 0, usuniete: 0, id: [] });
    expect(adres(db, id)).toEqual([ADRES, ADRES]);
  });

  it('(−) granica: zapis dokładnie 90 dni temu zostaje; 1 s wcześniej znika (rozdzielczość czasu D1)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const rowny = lead(db, { zapis: dniTemu(90), retain: null });
    const sekunda = lead(db, { zapis: dniTemu(90, -1000), retain: null });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.id).toEqual([sekunda]);
    expect(adres(db, rowny)).toEqual([ADRES, ADRES]);
    expect(adres(db, sekunda)).toEqual([null, null]);
  });

  it('(+) created_at NULL: liczy się updated_at (jak w regule 12 miesięcy)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    // Zapis 200 dni temu, potem created_at NULL i inny updated_at w jednym UPDATE (inna wartość niż stara,
    // więc wyzwalacz 0009 nie nadpisuje updated_at czasem „teraz”).
    const stary = lead(db, { zapis: dniTemu(200), retain: null });
    const nowy = lead(db, { zapis: dniTemu(200), retain: null });
    const zeruj = db.prepare('UPDATE leads SET created_at = NULL, updated_at = ? WHERE id = ?');
    zeruj.run(czasD1(dniTemu(91)), stary);
    zeruj.run(czasD1(dniTemu(89)), nowy);
    expect(wiersz(db, nowy)!.updated_at).toBe(czasD1(dniTemu(89)));
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.id).toEqual([stary]);
    expect([adres(db, stary), adres(db, nowy)]).toEqual([
      [null, null],
      [ADRES, ADRES],
    ]);
  });

  it('(−) nowy przepływ: termin w przyszłości wygrywa ze starym created_at (zapasowy termin tylko przy NULL)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(200), retain: new Date(TERAZ + DZIEN).toISOString() });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.do_usuniecia).toBe(0);
    expect(adres(db, id)).toEqual([ADRES, ADRES]);
  });

  it('(+) lead starego przepływu po 13 miesiącach dalej usuwany regułą 12 miesięcy; 200 dni: lead zostaje bez adresu', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const trzynascie = lead(db, { zapis: dniTemu(400), retain: null });
    const dwiescie = lead(db, { zapis: dniTemu(200), retain: null });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.leady.id).toEqual([trzynascie]);
    expect(wiersz(db, trzynascie)).toBeUndefined();
    expect(w.adresy.id).toEqual([dwiescie]);
    expect(adres(db, dwiescie)).toEqual([null, null]);
  });

  it('(−) wyścig: wiersz bez terminu, który między SELECT a UPDATE przestał być po terminie, zachowuje adres', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const a = lead(db, { zapis: dniTemu(120), retain: null });
    const b = lead(db, { zapis: dniTemu(120), retain: null });
    let zmieniony = false;
    const baza = {
      prepare: (sql: string) => {
        if (!zmieniony && sql.startsWith('UPDATE leads SET website')) {
          zmieniony = true;
          // Czas zapisu 10 dni temu: UPDATE musi sprawdzić próg starego przepływu (teraz − 90 dni), nie „teraz”.
          db.prepare('UPDATE leads SET created_at = ? WHERE id = ?').run(czasD1(dniTemu(10)), a);
        }
        return DB.prepare(sql);
      },
      batch: DB.batch,
    };
    const w = await wykonajRetencje({ DB: baza } as never, { proba: false, teraz: TERAZ });
    expect(zmieniony).toBe(true);
    expect(w.adresy).toMatchObject({ do_usuniecia: 2, usuniete: 1 });
    expect([adres(db, a), adres(db, b)]).toEqual([
      [ADRES, ADRES],
      [null, null],
    ]);
  });

  it('(+) proba: stary przepływ liczony, nic nie zmienione', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(91), retain: null });
    const przed = wiersz(db, id);
    const w = await wykonajRetencje({ DB } as never, { proba: true, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ do_usuniecia: 1, usuniete: 0, id: [id] });
    expect(wiersz(db, id)).toEqual(przed);
  });
});

describe('retencja adresu: czego reguła nie rusza', () => {
  it('(−) leady z innych źródeł (website, calculator, form, wielkie litery) z terminem i bez, stary created_at: nic (ani adres, ani wiersz)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const zapis = dniTemu(600); // ok. 20 miesięcy
    // `form` i `AUDIT` nie są używane w produkcji: przypinają listę źródeł (MIX-2501, U4), więc mutant
    // `source IN ('audit', 'form')` albo porównanie bez wielkości liter ginie w tym zestawie.
    const inne = ['website', 'calculator', 'form', 'AUDIT'].flatMap((source) => [
      lead(db, { zapis, source }),
      lead(db, { zapis, source, retain: null }),
    ]);
    const przed = inne.map((id) => wiersz(db, id));
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.do_usuniecia).toBe(0);
    expect(w.leady.do_usuniecia).toBe(0);
    expect(inne.map((id) => wiersz(db, id))).toEqual(przed);
  });

  it('(−) inne tabele nietknięte (kolejka Lineara, konta, liczniki), wiersz kolejki leada z wyczyszczonym adresem zostaje', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(120) });
    db.prepare(`INSERT INTO linear_leady (lead_id, stan) VALUES (?, 'wyslany')`).run(id);
    db.prepare(
      `INSERT INTO users (email, name, role) VALUES ('konto@inna-firma.pl', 'K', 'client')`,
    ).run();
    db.prepare(`INSERT INTO rate_counters (k, n, win, exp) VALUES ('gate:x', 1, 1, 2)`).run();
    const przed = inneTabele(db);
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.usuniete).toBe(1);
    expect(inneTabele(db)).toEqual(przed);
  });

  it('(+) UPDATE uruchamia wyzwalacz updated_at z 0009 (CRM widzi zmianę leada)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(120) });
    const przed = wiersz(db, id)!.updated_at;
    await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(wiersz(db, id)!.updated_at).not.toBe(przed);
  });

  it('(−) wyścig: termin przedłużony między SELECT a UPDATE = adres zostaje (ten sam warunek w UPDATE)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const a = lead(db, { zapis: dniTemu(120) });
    const b = lead(db, { zapis: dniTemu(120) });
    let zmieniony = false;
    const baza = {
      prepare: (sql: string) => {
        if (!zmieniony && sql.startsWith('UPDATE leads SET website')) {
          zmieniony = true;
          db.prepare('UPDATE leads SET website_retain_until = ? WHERE id = ?').run(
            new Date(TERAZ + 30 * DZIEN).toISOString(),
            a,
          );
        }
        return DB.prepare(sql);
      },
      batch: DB.batch,
    };
    const w = await wykonajRetencje({ DB: baza } as never, { proba: false, teraz: TERAZ });
    expect(zmieniony).toBe(true);
    expect(w.adresy).toMatchObject({ do_usuniecia: 2, usuniete: 1 });
    expect([adres(db, a), adres(db, b)]).toEqual([
      [ADRES, ADRES],
      [null, null],
    ]);
  });
});

describe('retencja adresu: tryb próbny, paczki, limit, log', () => {
  it('(+) proba: liczy i wypisuje id, niczego nie zmienia', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const id = lead(db, { zapis: dniTemu(91) });
    const przed = wiersz(db, id);
    const w = await wykonajRetencje({ DB } as never, { proba: true, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ do_usuniecia: 1, usuniete: 0, id: [id] });
    expect(wiersz(db, id)).toEqual(przed);
  });

  it('(+) ponad 50 adresów: UPDATE w paczkach (limit parametrów D1), wszystkie wyczyszczone', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    for (let i = 0; i < 120; i++) lead(db, { zapis: dniTemu(100) });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.usuniete).toBe(120);
    const n = db
      .prepare(
        'SELECT count(*) AS n FROM leads WHERE website IS NOT NULL OR source_url IS NOT NULL',
      )
      .get() as { n: number };
    expect(n.n).toBe(0);
    expect((db.prepare('SELECT count(*) AS n FROM leads').get() as { n: number }).n).toBe(120);
  });

  it('(+) najwyżej MAKS_ADRESOW na przebieg, reszta w następnym', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    for (let i = 0; i < MAKS_ADRESOW + 2; i++) lead(db, { zapis: dniTemu(100) });
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(MAKS_ADRESOW).toBe(500);
    expect(w.adresy.usuniete).toBe(MAKS_ADRESOW);
    const w2 = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w2.adresy.usuniete).toBe(2);
  });

  it('(−) log i wynik całej retencji bez e-maila, telefonu i adresu strony: tylko liczby i id', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    lead(db, { zapis: dniTemu(91) });
    lead(db, { zapis: dniTemu(400) }); // lead 13 miesięcy: reguła 12 miesięcy
    const proba = await wykonajRetencje({ DB } as never, { proba: true, teraz: TERAZ });
    const kas = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    // W próbie lead 13-miesięczny jeszcze jest, więc jego przeterminowany adres też jest kandydatem.
    expect(proba.adresy.do_usuniecia).toBe(2);
    expect(kas.leady.usuniete).toBe(1);
    const wszystko = [JSON.stringify(proba), JSON.stringify(kas), ...logi].join('\n');
    for (const zakazane of [
      'firma-z14',
      'jan.kowalski',
      '@',
      '600 100 200',
      'sklep-z14',
      'oferta',
    ]) {
      expect(wszystko).not.toContain(zakazane);
    }
    expect(logi.filter((l) => l.startsWith('[audyt:retencja] {')).length).toBe(2);
    expect(logi.some((l) => l.includes('"adresy":{'))).toBe(true);
  });

  it('(+) baza bez migracji 0011: reguła adresu pominięta z powodem, leady dalej usuwane', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE.filter((m) => !m.startsWith('0011')));
    licznik += 1;
    const id = `00000000-0000-4000-9000-${String(licznik).padStart(12, '0')}`;
    db.prepare(
      `INSERT INTO leads (id, email, source, created_at, updated_at) VALUES (?, ?, 'audit', ?, ?)`,
    ).run(id, EMAIL, czasD1(dniTemu(400)), czasD1(dniTemu(400)));
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ pominiete: 'brak kolumny website_retain_until', usuniete: 0 });
    expect(w.leady.usuniete).toBe(1);
  });

  it('(−) inny błąd D1 przy regule adresu leci dalej (nie jest połykany jako „brak kolumny”)', async () => {
    const { DB } = d1Sqlite(MIGRACJE_PELNE);
    const baza = {
      prepare: (sql: string) => {
        if (sql.includes('website_retain_until')) throw new Error('D1_ERROR: database locked');
        return DB.prepare(sql);
      },
      batch: DB.batch,
    };
    await expect(
      wykonajRetencje({ DB: baza } as never, { proba: false, teraz: TERAZ }),
    ).rejects.toThrow('database locked');
  });
});

// MIX-2513: decyzja Jakuba MIX-2509 10A (klienci zachowują adres z audytu) i uwaga U1 z MIX-2501 (90 dni od
// zapisu leada, nie od ostatniej zmiany). Klient = ten sam warunek co reguła 12 miesięcy (`NIE_KLIENT`).
describe('retencja adresu: klienci zachowują adres (MIX-2513, decyzja 10A) i 90 dni od audytu (U1)', () => {
  /** Lead staje się klientem jednym z trzech sposobów reguły 12 miesięcy. */
  function zrobKlientem(db: Db, id: string, sposob: 'converted' | 'user_id' | 'konto') {
    if (sposob === 'converted') {
      db.prepare(`UPDATE leads SET status = 'converted' WHERE id = ?`).run(id);
    } else {
      const konto = db
        .prepare(`INSERT INTO users (email, name, role) VALUES (?, 'K', 'client')`)
        .run(sposob === 'konto' ? EMAIL.toUpperCase() : `konto-${id.slice(-4)}@z14-klient.pl`);
      if (sposob === 'user_id') {
        db.prepare('UPDATE leads SET user_id = ? WHERE id = ?').run(konto.lastInsertRowid, id);
      }
    }
  }

  it('(+) U1: zapis 91 dni temu, kontakt 5 dni temu (updated_at): adres nie-klienta znika (liczy się zapis)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const stary = lead(db, { zapis: dniTemu(91), retain: null });
    const swiezy = lead(db, { zapis: dniTemu(89), retain: null });
    // Kontakt po audycie (np. reply_lead): updated_at 5 dni temu, created_at bez zmian.
    db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(czasD1(dniTemu(5)), stary);
    db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(czasD1(dniTemu(5)), swiezy);
    expect(wiersz(db, stary)!.updated_at).toBe(czasD1(dniTemu(5)));
    expect(wiersz(db, stary)!.created_at).toBe(czasD1(dniTemu(91)));
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.id).toEqual([stary]);
    expect([adres(db, stary), adres(db, swiezy)]).toEqual([
      [null, null],
      [ADRES, ADRES],
    ]);
  });

  it('(−) stary przepływ: klient `converted` po 91 i 200 dniach zachowuje adres; nie-klient 91 dni traci, 89 dni zachowuje', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const k91 = lead(db, { zapis: dniTemu(91), retain: null });
    const k200 = lead(db, { zapis: dniTemu(200), retain: null });
    const n91 = lead(db, { zapis: dniTemu(91), retain: null });
    const n89 = lead(db, { zapis: dniTemu(89), retain: null });
    zrobKlientem(db, k91, 'converted');
    zrobKlientem(db, k200, 'converted');
    const przedK = [wiersz(db, k91), wiersz(db, k200)];
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy).toMatchObject({ do_usuniecia: 1, usuniete: 1, id: [n91] });
    expect([adres(db, k91), adres(db, k200), adres(db, n91), adres(db, n89)]).toEqual([
      [ADRES, ADRES],
      [ADRES, ADRES],
      [null, null],
      [ADRES, ADRES],
    ]);
    // Wiersze klientów całkiem nietknięte (także updated_at: UPDATE ich nie dotknął).
    expect([wiersz(db, k91), wiersz(db, k200)]).toEqual(przedK);
  });

  it('(−) nowy przepływ (website_retain_until po terminie): klient `converted` 91 i 200 dni zachowuje adres, nie-klient traci', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const k91 = lead(db, { zapis: dniTemu(91) });
    const k200 = lead(db, { zapis: dniTemu(200) });
    const n91 = lead(db, { zapis: dniTemu(91) });
    const n89 = lead(db, { zapis: dniTemu(89) });
    zrobKlientem(db, k91, 'converted');
    zrobKlientem(db, k200, 'converted');
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.id).toEqual([n91]);
    expect([adres(db, k91), adres(db, k200), adres(db, n91), adres(db, n89)]).toEqual([
      [ADRES, ADRES],
      [ADRES, ADRES],
      [null, null],
      [ADRES, ADRES],
    ]);
  });

  it('(−) klient przez user_id albo konto w users (e-mail innej wielkości liter): adres zostaje w obu przepływach', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const uStary = lead(db, { zapis: dniTemu(200), retain: null });
    const uNowy = lead(db, { zapis: dniTemu(200) });
    zrobKlientem(db, uStary, 'user_id');
    zrobKlientem(db, uNowy, 'user_id');
    const w1 = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w1.adresy.id).toEqual([]);
    expect([adres(db, uStary), adres(db, uNowy)]).toEqual([
      [ADRES, ADRES],
      [ADRES, ADRES],
    ]);
    // Osobna baza: konto w users z tym samym e-mailem (EMAIL wielkimi literami) chroni każdy lead z tym adresem.
    const b = d1Sqlite(MIGRACJE_PELNE);
    const kStary = lead(b.db, { zapis: dniTemu(200), retain: null });
    const kNowy = lead(b.db, { zapis: dniTemu(200) });
    zrobKlientem(b.db, kStary, 'konto');
    const w2 = await wykonajRetencje({ DB: b.DB } as never, { proba: false, teraz: TERAZ });
    expect(w2.adresy.id).toEqual([]);
    expect([adres(b.db, kStary), adres(b.db, kNowy)]).toEqual([
      [ADRES, ADRES],
      [ADRES, ADRES],
    ]);
  });

  it('(−) inne źródła nietknięte także dla klienta i nie-klienta po 200 dniach', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const form = lead(db, { zapis: dniTemu(200), retain: null, source: 'form' });
    const kalk = lead(db, { zapis: dniTemu(200), retain: null, source: 'calculator' });
    zrobKlientem(db, kalk, 'converted');
    const przed = [wiersz(db, form), wiersz(db, kalk)];
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.adresy.id).toEqual([]);
    expect([wiersz(db, form), wiersz(db, kalk)]).toEqual(przed);
  });

  it('(−) wyścig: lead skonwertowany między SELECT a UPDATE zachowuje adres (ten sam warunek w UPDATE)', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const a = lead(db, { zapis: dniTemu(120), retain: null });
    const b = lead(db, { zapis: dniTemu(120) });
    let zmieniony = false;
    const baza = {
      prepare: (sql: string) => {
        if (!zmieniony && sql.startsWith('UPDATE leads SET website')) {
          zmieniony = true;
          zrobKlientem(db, a, 'converted');
        }
        return DB.prepare(sql);
      },
      batch: DB.batch,
    };
    const w = await wykonajRetencje({ DB: baza } as never, { proba: false, teraz: TERAZ });
    expect(zmieniony).toBe(true);
    expect(w.adresy).toMatchObject({ do_usuniecia: 2, usuniete: 1 });
    expect([adres(db, a), adres(db, b)]).toEqual([
      [ADRES, ADRES],
      [null, null],
    ]);
  });

  it('(+) reguła 12 miesięcy bez zmian: klient 400 dni zostaje z adresem, nie-klient 400 dni usunięty', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE_PELNE);
    const klient = lead(db, { zapis: dniTemu(400), retain: null });
    const nie = lead(db, { zapis: dniTemu(400), retain: null });
    zrobKlientem(db, klient, 'converted');
    const w = await wykonajRetencje({ DB } as never, { proba: false, teraz: TERAZ });
    expect(w.leady).toMatchObject({ usuniete: 1, id: [nie], klienci_chronieni: 1 });
    expect([adres(db, klient), adres(db, nie)]).toEqual([[ADRES, ADRES], 'brak wiersza']);
  });
});
