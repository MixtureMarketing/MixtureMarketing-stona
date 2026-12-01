// MIX-2498 (spec Z14): cron Workera wynik-mm po pomiarze uruchamia retencję danych audytu
// (`wykonajRetencje` z functions/api/audit/_retencja.ts). Kasowanie tylko przy
// AUDIT_RETENCJA_KASUJ = `tak`; brak DB (Worker Preview) = pominięcie; błąd D1/R2 = log z samą
// nazwą błędu; pomiar i retencja nie blokują się nawzajem. Prawdziwy SQLite z łańcuchem migracji.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import worker, { retencjaCyklu, CEL_POMIARU, type Env } from './index';
import { KLUCZ_WYNIKU_MM } from '../../functions/api/audit/_wynikMm';
import { czasD1 } from '../../functions/api/audit/_retencja';
import { createFakeKV } from '../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../tests/helpers/d1Sqlite';

const MIGRACJE = [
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
const TERAZ = Date.parse('2026-12-01T03:17:00.000Z');
const DZIEN = 86_400_000;
const EMAIL = 'anna.nowak@poczta-z14.pl';
const TELEFON = '+48 501 222 333';
const ADRES = 'https://kwiaciarnia-z14.pl/kontakt';
const ZAKAZANE = ['poczta-z14', 'anna.nowak', '@', '501 222 333', 'kwiaciarnia-z14', 'kontakt'];

class HTMLRewriterStub {
  on() {
    return this;
  }
  transform(res: Response) {
    return res;
  }
}
const PSI_OK = {
  lighthouseResult: {
    audits: { 'largest-contentful-paint': { numericValue: 1800 } },
    categories: {
      performance: { score: 0.91 },
      accessibility: { score: 0.8 },
      seo: { score: 1 },
      'best-practices': { score: 0.9 },
    },
  },
};
const NAGLOWKI_OK: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
};

let psi: 'ok' | 'http500';
let logi: unknown[][];
beforeEach(() => {
  psi = 'ok';
  logi = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(TERAZ));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('pagespeedonline')) {
        if (psi === 'http500') return new Response('{}', { status: 500 });
        return new Response(JSON.stringify(PSI_OK));
      }
      if (u.startsWith('http://')) {
        return new Response('', { status: 301, headers: { location: CEL_POMIARU } });
      }
      return new Response('<html><title>MM</title></html>', { headers: NAGLOWKI_OK });
    }),
  );
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  for (const k of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => {
      logi.push([k, ...a]);
    });
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Db = ReturnType<typeof d1Sqlite>['db'];
let licznik = 0;
/** Lead z audytu zapisany `dni` dni temu, termin adresu = zapis + 90 dni (jak capture-lead). */
function lead(db: Db, dni: number) {
  licznik += 1;
  const id = `00000000-0000-4000-a000-${String(licznik).padStart(12, '0')}`;
  const zapis = TERAZ - dni * DZIEN;
  db.prepare(
    `INSERT INTO leads (id, email, name, phone, website, source, source_url, status,
       created_at, updated_at, website_retain_until)
     VALUES (?, ?, 'Lead z audytu', ?, ?, 'audit', ?, 'new', ?, ?, ?)`,
  ).run(
    id,
    EMAIL,
    TELEFON,
    ADRES,
    ADRES,
    czasD1(zapis),
    czasD1(zapis),
    new Date(zapis + 90 * DZIEN).toISOString(),
  );
  return id;
}
const wiersz = (db: Db, id: string) =>
  db.prepare('SELECT website, source_url FROM leads WHERE id = ?').get(id) as
    { website: string | null; source_url: string | null } | undefined;

/** Środowisko Workera: KV w pamięci, SQLite z dwoma leadami (adres 91 dni, lead 13 miesięcy). */
function srodowisko(over: Record<string, unknown> = {}) {
  const kv = createFakeKV();
  const { DB, db } = d1Sqlite(MIGRACJE);
  const adresId = lead(db, 91);
  const staryId = lead(db, 400);
  const env = { CACHE: kv, GOOGLE_BACKEND_KEY: 'klucz-psi', DB, ...over } as unknown as Env;
  return { env, kv, db, adresId, staryId };
}
const tekstLogow = () => JSON.stringify(logi);
const bezDanychOsobowych = () => {
  const t = tekstLogow();
  for (const z of ZAKAZANE) expect(t, z).not.toContain(z);
};

describe('retencjaCyklu: bramka AUDIT_RETENCJA_KASUJ (ta sama co endpoint)', () => {
  it('(−) bez flagi: tryb próbny, liczy, nic nie znika', async () => {
    const { env, db, adresId, staryId } = srodowisko();
    const w = await retencjaCyklu(env, TERAZ);
    expect(w.wykonano).toBe(true);
    if (!w.wykonano) return;
    expect(w.wynik.tryb).toBe('proba');
    // Próba: lead 13-miesięczny nie jest usuwany, więc jego przeterminowany adres też jest liczony.
    expect(w.wynik.adresy).toMatchObject({ do_usuniecia: 2, usuniete: 0 });
    expect(w.wynik.leady).toMatchObject({ do_usuniecia: 1, usuniete: 0 });
    expect(wiersz(db, adresId)).toEqual({ website: ADRES, source_url: ADRES });
    expect(wiersz(db, staryId)).toBeDefined();
  });

  it.each(['TAK', 'nie', '1', 'true', ' tak', ''])(
    '(−) flaga %j (nie dokładnie „tak”): tryb próbny',
    async (flaga) => {
      const { env, db, adresId } = srodowisko({ AUDIT_RETENCJA_KASUJ: flaga });
      const w = await retencjaCyklu(env, TERAZ);
      expect(w.wykonano && w.wynik.tryb).toBe('proba');
      expect(wiersz(db, adresId)).toEqual({ website: ADRES, source_url: ADRES });
    },
  );

  it('(+) flaga „tak”: kasuje lead po 12 miesiącach i czyści adres po terminie', async () => {
    const { env, db, adresId, staryId } = srodowisko({ AUDIT_RETENCJA_KASUJ: 'tak' });
    const w = await retencjaCyklu(env, TERAZ);
    expect(w.wykonano && w.wynik.tryb).toBe('kasowanie');
    expect(wiersz(db, adresId)).toEqual({ website: null, source_url: null });
    expect(wiersz(db, staryId)).toBeUndefined();
    bezDanychOsobowych();
  });

  it('(+) domyślny czas = teraz (Date.now)', async () => {
    const { env } = srodowisko();
    const w = await retencjaCyklu(env);
    expect(w.wykonano && w.wynik.czas).toBe('2026-12-01T03:17:00.000Z');
  });
});

describe('retencjaCyklu: brak DB i błędy', () => {
  it('(−) brak wiązania DB (Worker Preview): pominięta z powodem „brak DB”', async () => {
    const { env } = srodowisko({ DB: undefined, AUDIT_RETENCJA_KASUJ: 'tak' });
    expect(await retencjaCyklu(env, TERAZ)).toEqual({ wykonano: false, powod: 'brak DB' });
    expect(logi).toEqual([['warn', '[audyt:retencja] pominięta: brak DB']]);
  });

  it('(−) błąd D1 z danymi osobowymi w komunikacie: dane zostają, log tylko z nazwą błędu', async () => {
    const { env, db, adresId, staryId } = srodowisko({ AUDIT_RETENCJA_KASUJ: 'tak' });
    const baza = env.DB as unknown as { prepare: (s: string) => unknown; batch: unknown };
    const blad = new Error(`D1_ERROR: ${EMAIL} ${TELEFON} ${ADRES}`);
    (env as { DB: unknown }).DB = {
      prepare: (sql: string) => {
        if (sql.startsWith('DELETE') || sql.startsWith('UPDATE')) throw blad;
        return baza.prepare(sql);
      },
      batch: async () => {
        throw blad;
      },
    };
    const w = await retencjaCyklu(env, TERAZ);
    expect(w).toEqual({ wykonano: false, powod: 'błąd: Error' });
    expect(logi).toEqual([['error', '[audyt:retencja] błąd: Error']]);
    expect(wiersz(db, adresId)).toEqual({ website: ADRES, source_url: ADRES });
    expect(wiersz(db, staryId)).toBeDefined();
    bezDanychOsobowych();
  });

  it('(−) błąd R2 (list rzuca): D1 nietknięte, log tylko z nazwą błędu', async () => {
    const files = {
      list: async () => {
        throw new TypeError(`R2 padło przy ${ADRES}`);
      },
      delete: vi.fn(),
    };
    const { env, db, adresId, staryId } = srodowisko({
      AUDIT_RETENCJA_KASUJ: 'tak',
      FILES: files,
    });
    const w = await retencjaCyklu(env, TERAZ);
    expect(w).toEqual({ wykonano: false, powod: 'błąd: TypeError' });
    expect(files.delete).not.toHaveBeenCalled();
    expect(wiersz(db, adresId)).toEqual({ website: ADRES, source_url: ADRES });
    expect(wiersz(db, staryId)).toBeDefined();
    bezDanychOsobowych();
  });
});

describe('scheduled: pomiar i retencja niezależne', () => {
  it('(+) pomiar zapisany i retencja wykonana (tryb z flagi)', async () => {
    const { env, kv, db, adresId } = srodowisko({ AUDIT_RETENCJA_KASUJ: 'tak' });
    await worker.scheduled({} as never, env);
    expect(kv.store.has(KLUCZ_WYNIKU_MM)).toBe(true);
    expect(wiersz(db, adresId)).toEqual({ website: null, source_url: null });
    expect(tekstLogow()).toContain('[wynik-mm] zapisano');
    expect(tekstLogow()).toContain('\\"tryb\\":\\"kasowanie\\"');
    bezDanychOsobowych();
  });

  it('(−) scheduled bez flagi: retencja w trybie próbnym, nic nie znika', async () => {
    const { env, db, adresId, staryId } = srodowisko();
    await worker.scheduled({} as never, env);
    expect(tekstLogow()).toContain('\\"tryb\\":\\"proba\\"');
    expect(wiersz(db, adresId)).toEqual({ website: ADRES, source_url: ADRES });
    expect(wiersz(db, staryId)).toBeDefined();
  });

  it('(−) pomiar bez zapisu (PSI 500): retencja i tak wykonana', async () => {
    psi = 'http500';
    const { env, kv, db, adresId } = srodowisko({ AUDIT_RETENCJA_KASUJ: 'tak' });
    await worker.scheduled({} as never, env);
    expect(kv.store.has(KLUCZ_WYNIKU_MM)).toBe(false);
    expect(wiersz(db, adresId)).toEqual({ website: null, source_url: null });
  });

  it('(−) pomiar rzuca wyjątek: scheduled nie rzuca, retencja wykonana, log z nazwą błędu', async () => {
    const { env, db, adresId } = srodowisko({ AUDIT_RETENCJA_KASUJ: 'tak' });
    Object.defineProperty(env, 'GOOGLE_BACKEND_KEY', {
      get() {
        throw new RangeError(`klucz niedostępny dla ${EMAIL}`);
      },
    });
    await expect(worker.scheduled({} as never, env)).resolves.toBeUndefined();
    expect(wiersz(db, adresId)).toEqual({ website: null, source_url: null });
    expect(logi).toContainEqual(['error', '[wynik-mm] błąd: RangeError']);
    bezDanychOsobowych();
  });

  it('(−) retencja rzuca (D1): scheduled nie rzuca, pomiar zapisany', async () => {
    const { env, kv } = srodowisko({ AUDIT_RETENCJA_KASUJ: 'tak' });
    (env as { DB: unknown }).DB = {
      prepare: () => {
        throw new Error(`D1 padło: ${EMAIL}`);
      },
    };
    await expect(worker.scheduled({} as never, env)).resolves.toBeUndefined();
    expect(kv.store.has(KLUCZ_WYNIKU_MM)).toBe(true);
    expect(logi).toContainEqual(['error', '[audyt:retencja] błąd: Error']);
    bezDanychOsobowych();
  });

  it('(−) Worker Preview bez DB: pomiar zapisany, retencja pominięta z powodem', async () => {
    const { env, kv } = srodowisko({ DB: undefined });
    await worker.scheduled({} as never, env);
    expect(kv.store.has(KLUCZ_WYNIKU_MM)).toBe(true);
    expect(logi).toContainEqual(['warn', '[audyt:retencja] pominięta: brak DB']);
  });
});
