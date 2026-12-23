// MIX-3274: licznik czatu na prawdziwym SQLite (node:sqlite, migracja 0010, ten sam SQL co w D1).
import { describe, it, expect, vi } from 'vitest';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';
import { hmacHex, PURGE_SQL, purgeCounters, type CounterDb } from '../_shared/gateCounter';
import { sha256Hex } from '../_shared/security';
import { MAX_DLUGOSC_KLUCZA, MAX_TTL_S, utworzLicznikD1, type LicznikAtomowy } from './licznikD1';

// Niska entropia celowo: to nie jest prawdziwy sekret. Dokładnie 32 znaki = najkrótszy przyjmowany.
const SEKRET = 's'.repeat(32);
const T0 = Date.UTC(2026, 11, 22, 10, 0, 0);
const S0 = T0 / 1000;

/** D1 na SQLite; każde zapytanie rusza po oddaniu sterowania, więc wywołania się przeplatają. */
function baza() {
  const { db } = d1Sqlite(['0010_rate_counters.sql']);
  const zapytania: string[] = [];
  const d1: CounterDb = {
    prepare(sql) {
      zapytania.push(sql);
      return {
        bind: (...v: unknown[]) => ({
          first: async <T>() => {
            await new Promise((r) => setTimeout(r, 0));
            return (db.prepare(sql).get(...(v as never[])) ?? null) as T | null;
          },
          run: async () => db.prepare(sql).run(...(v as never[])),
        }),
      };
    },
  };
  const wiersze = () =>
    db.prepare('SELECT k, n, win, exp FROM rate_counters ORDER BY k').all() as Array<{
      k: string;
      n: unknown;
      win: number;
      exp: unknown;
    }>;
  return { db, d1, zapytania, wiersze };
}

function licznik(d1: CounterDb) {
  const zegar = { ms: T0 };
  return { l: utworzLicznikD1({ db: d1, sekret: SEKRET, teraz: () => zegar.ms }), zegar };
}

const zwraca = (wynik: unknown): CounterDb => ({
  prepare: () => ({
    bind: () => ({ first: async <T>() => wynik as T, run: async () => ({}) }),
  }),
});

/** Kopia licznikWPamieci z rdzenia (src/limity/licznik.ts, 047d720): wzorzec zachowania. */
function licznikWPamieci(zegar: () => number): LicznikAtomowy {
  const mapa = new Map<string, { n: number; wygasa: number }>();
  const biezacy = (klucz: string): number => {
    const w = mapa.get(klucz);
    if (w === undefined) return 0;
    if (zegar() >= w.wygasa) {
      mapa.delete(klucz);
      return 0;
    }
    return w.n;
  };
  return {
    async zwieksz(klucz, ttlS) {
      const n = biezacy(klucz) + 1;
      const stary = mapa.get(klucz);
      mapa.set(klucz, { n, wygasa: stary?.wygasa ?? zegar() + ttlS * 1000 });
      return n;
    },
    async odczytaj(klucz) {
      return biezacy(klucz);
    },
  };
}

// [milisekundy od T0, operacja, klucz, ttlS, oczekiwany wynik]
type Krok = [number, 'z' | 'o', string, number, number];
const SCENARIUSZ: Krok[] = [
  [0, 'o', 'a', 0, 0],
  [0, 'z', 'a', 10, 1],
  [1000, 'z', 'a', 10, 2],
  [1000, 'z', 'b', 600, 1],
  [9000, 'z', 'a', 10, 3], // nie przedłuża TTL
  [9999, 'o', 'a', 0, 3],
  [10000, 'o', 'a', 0, 0], // granica: teraz = wygasa
  [10000, 'z', 'a', 10, 1],
  [19999, 'z', 'a', 10, 2], // nowy TTL liczony od ponownego startu
  [20000, 'z', 'a', 86400, 1],
  [20000, 'o', 'b', 0, 1],
  [600999, 'z', 'b', 600, 2],
  [601000, 'z', 'b', 600, 1],
  [86419999, 'o', 'a', 0, 1],
  [86420000, 'o', 'a', 0, 0],
  [86420000, 'z', 'c', MAX_TTL_S, 1],
  [86420000 + MAX_TTL_S * 1000 - 1, 'z', 'c', MAX_TTL_S, 2],
  [86420000 + MAX_TTL_S * 1000, 'z', 'c', MAX_TTL_S, 1],
];

describe('K1: znaczenie jak licznikWPamieci', () => {
  it.each([
    ['pamięć', (z: () => number) => licznikWPamieci(z)],
    ['D1', (z: () => number) => utworzLicznikD1({ db: baza().d1, sekret: SEKRET, teraz: z })],
  ])('wspólna tabela scenariuszy: %s', async (_, utworz) => {
    let ms = T0;
    const l = utworz(() => ms);
    const wyniki: number[] = [];
    for (const [po, op, k, ttl] of SCENARIUSZ) {
      ms = T0 + po;
      wyniki.push(op === 'z' ? await l.zwieksz(k, ttl) : await l.odczytaj(k));
    }
    expect(wyniki).toEqual(SCENARIUSZ.map((s) => s[4]));
  });

  it('start w środku sekundy: klucz nie żyje krócej niż ttlS, najwyżej o < 1 s dłużej', async () => {
    const { l, zegar } = licznik(baza().d1);
    zegar.ms = T0 + 500;
    await l.zwieksz('a', 10);
    zegar.ms = T0 + 10499;
    expect(await l.odczytaj('a')).toBe(1);
    zegar.ms = T0 + 11000;
    expect(await l.odczytaj('a')).toBe(0);
  });

  it('bez `teraz` liczy czasem systemowym', async () => {
    const { d1, wiersze } = baza();
    const przed = Math.floor(Date.now() / 1000);
    expect(await utworzLicznikD1({ db: d1, sekret: SEKRET }).zwieksz('a', 60)).toBe(1);
    const po = Math.ceil(Date.now() / 1000);
    expect(wiersze()[0].win).toBeGreaterThanOrEqual(przed);
    expect(wiersze()[0].win).toBeLessThanOrEqual(po);
  });
});

describe('K2: jedna atomowa instrukcja', () => {
  const od1do50 = Array.from({ length: 50 }, (_, i) => i + 1);
  const rownolegle = async (a: LicznikAtomowy, b: LicznikAtomowy) =>
    (await Promise.all(od1do50.map((i) => (i % 2 ? a : b).zwieksz('x', 600)))).sort(
      (p, q) => p - q,
    );

  it('50 równoległych zwiększeń z dwóch izolatów daje 1..50 bez dziur i powtórek', async () => {
    const { d1, zapytania } = baza();
    expect(await rownolegle(licznik(d1).l, licznik(d1).l)).toEqual(od1do50);
    expect(zapytania).toHaveLength(50);
    for (const sql of zapytania) {
      expect(sql).toMatch(
        /^INSERT INTO rate_counters[\s\S]*ON CONFLICT\(k\)[\s\S]*RETURNING n, exp$/,
      );
      expect(sql).not.toContain(';');
    }
  });

  it('50 równoległych na wygasłym wierszu: też 1..50', async () => {
    const { d1 } = baza();
    const stary = licznik(d1);
    for (let i = 0; i < 7; i++) await stary.l.zwieksz('x', 600);
    const a = licznik(d1);
    const b = licznik(d1);
    a.zegar.ms = b.zegar.ms = T0 + 600_000;
    expect(await rownolegle(a.l, b.l)).toEqual(od1do50);
  });
});

describe('K3: fail-closed', () => {
  const operacje: Array<[string, (l: LicznikAtomowy) => Promise<number>]> = [
    ['zwieksz', (l) => l.zwieksz('a', 60)],
    ['odczytaj', (l) => l.odczytaj('a')],
  ];

  describe.each(operacje)('%s', (_, wywolaj) => {
    it('wyjątek prepare, odrzucone zapytanie i brak bazy → „błąd”', async () => {
      const bazy: unknown[] = [
        {
          prepare: () => {
            throw new Error('D1_ERROR');
          },
        },
        {
          prepare: () => ({
            bind: () => ({ first: () => Promise.reject(new Error('D1_ERROR')) }),
          }),
        },
        undefined,
      ];
      for (const db of bazy) {
        await expect(wywolaj(licznik(db as CounterDb).l)).rejects.toMatchObject({
          name: 'CounterError',
          message: 'błąd',
        });
      }
    });

    it('milczenie bazy: 1499 ms czeka, 1500 ms → „timeout”', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const { l } = licznik({
          prepare: () => ({
            bind: () => ({ first: () => new Promise<never>(() => {}), run: async () => ({}) }),
          }),
        });
        let blad = '';
        let zapytano = false;
        const p = wywolaj(l).catch((e: Error) => {
          blad = e.message;
          zapytano = true;
        });
        // skrót klucza liczy się poza kolejką zegara
        for (let i = 0; i < 1000 && vi.getTimerCount() === 0; i++) {
          await new Promise((r) => setImmediate(r));
        }
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(1499);
        expect(zapytano).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await p;
        expect(blad).toBe('timeout');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  const wPrzyszlosci = S0 + 60;
  const zle: unknown[] = [
    undefined,
    {},
    { n: '1', exp: wPrzyszlosci },
    { n: 0, exp: wPrzyszlosci },
    { n: -1, exp: wPrzyszlosci },
    { n: 1.5, exp: wPrzyszlosci },
    { n: Number.MAX_SAFE_INTEGER + 1, exp: wPrzyszlosci },
    { n: 1 },
    { n: 1, exp: String(wPrzyszlosci) },
    { n: 1, exp: wPrzyszlosci + 0.5 },
  ];

  it.each([...zle, null, { n: 1, exp: S0 }])('zwieksz: wynik %j → „uszkodzony”', async (w) => {
    await expect(licznik(zwraca(w)).l.zwieksz('a', 60)).rejects.toMatchObject({
      name: 'CounterError',
      message: 'uszkodzony',
    });
  });

  it.each(zle)('odczytaj: wynik %j → „uszkodzony”', async (w) => {
    await expect(licznik(zwraca(w)).l.odczytaj('a')).rejects.toMatchObject({
      name: 'CounterError',
      message: 'uszkodzony',
    });
  });

  it('bliźniaki: poprawny wiersz przechodzi, brak i wygasły to 0', async () => {
    const dobry = licznik(zwraca({ n: 3, exp: wPrzyszlosci })).l;
    expect(await dobry.zwieksz('a', 60)).toBe(3);
    expect(await dobry.odczytaj('a')).toBe(3);
    expect(await licznik(zwraca(null)).l.odczytaj('a')).toBe(0);
    expect(await licznik(zwraca({ n: 3, exp: S0 })).l.odczytaj('a')).toBe(0);
  });

  it.each([-1, 0, 1.5, 'abc'])(
    'zepsute n = %j w tabeli: odmowa za każdym razem, wiersz bez zmian',
    async (n) => {
      const { db, d1, wiersze } = baza();
      const { l } = licznik(d1);
      await l.zwieksz('a', 60);
      db.prepare('UPDATE rate_counters SET n = ?').run(n);
      const przed = wiersze()[0].n;
      for (let i = 0; i < 3; i++) {
        await expect(l.zwieksz('a', 60)).rejects.toThrow('uszkodzony');
      }
      expect(wiersze()[0].n).toBe(przed);
      await expect(l.odczytaj('a')).rejects.toThrow();
      await expect(l.zwieksz('a', 60)).rejects.toThrow();
    },
  );

  it('zepsute exp (tekst) w tabeli: odmowa; wygasły zepsuty wiersz liczy od 1', async () => {
    const { db, d1 } = baza();
    const { l, zegar } = licznik(d1);
    await l.zwieksz('a', 60);
    db.exec("UPDATE rate_counters SET exp = 'abc'");
    await expect(l.zwieksz('a', 60)).rejects.toThrow('uszkodzony');
    await expect(l.odczytaj('a')).rejects.toThrow('uszkodzony');
    db.exec(`UPDATE rate_counters SET exp = ${S0 + 60}, n = 'abc'`);
    zegar.ms = T0 + 60_000;
    expect(await l.odczytaj('a')).toBe(0);
    expect(await l.zwieksz('a', 60)).toBe(1);
  });
});

describe('K4: prefiks, granice i retencja', () => {
  it('w tabeli tylko czat:<HMAC>; licznik strony o tej samej nazwie nietknięty', async () => {
    const { db, d1, wiersze } = baza();
    db.prepare('INSERT INTO rate_counters VALUES (?,?,?,?)').run('q:day', 7, S0, S0 + 100);
    const { l } = licznik(d1);
    expect(await l.odczytaj('q:day')).toBe(0);
    expect(await l.zwieksz('q:day', 60)).toBe(1);
    await l.zwieksz('limity:ip:203.0.113.7:1', 60);
    const k = wiersze().map((w) => w.k);
    expect(k).toContain(`czat:${await hmacHex(SEKRET, 'czat-licznik', 'q:day')}`);
    expect(k.filter((x) => /^czat:[0-9a-f]{64}$/.test(x))).toHaveLength(2);
    expect(wiersze().find((w) => w.k === 'q:day')?.n).toBe(7);
    expect(JSON.stringify(wiersze())).not.toContain('203.0.113.7');
  });

  it('klucz w tabeli to nie zwykły skrót, nie adres i nie zakres strony', async () => {
    const { d1, wiersze } = baza();
    const klucz = 'limity:ip:203.0.113.7:1';
    await licznik(d1).l.zwieksz(klucz, 60);
    const k = wiersze()[0].k;
    expect(k).toBe(`czat:${await hmacHex(SEKRET, 'czat-licznik', klucz)}`);
    for (const zly of [
      klucz,
      '203.0.113.7',
      await sha256Hex(klucz),
      await sha256Hex('203.0.113.7'),
      await hmacHex(SEKRET, 'ip', klucz),
    ]) {
      expect(k).not.toContain(zly);
    }
  });

  it('inny sekret daje inny klucz i osobny licznik', async () => {
    const { d1, wiersze } = baza();
    const inny = utworzLicznikD1({ db: d1, sekret: 't'.repeat(32), teraz: () => T0 });
    const { l } = licznik(d1);
    await l.zwieksz('a', 60);
    expect(await inny.odczytaj('a')).toBe(0);
    expect(await inny.zwieksz('a', 60)).toBe(1);
    expect(new Set(wiersze().map((w) => w.k)).size).toBe(2);
  });

  it.each([
    ['brak', undefined],
    ['pusty', ''],
    ['31 znaków', 's'.repeat(31)],
    ['nie-tekst', 12345 as unknown as string],
    ['tablica 32 elementów', Array(32).fill('s') as unknown as string],
  ])('sekret %s → wyjątek przy tworzeniu, bez zapytania', (_, sekret) => {
    const { d1, zapytania } = baza();
    expect(() => utworzLicznikD1({ db: d1, sekret })).toThrow(
      /^licznik: brak albo za krótki sekret$/,
    );
    expect(zapytania).toHaveLength(0);
  });

  it.each([
    ['pusty', ''],
    ['o 1 za długi', 'k'.repeat(MAX_DLUGOSC_KLUCZA + 1)],
    ['nie-tekst', 5 as unknown as string],
    ['tablica', ['a'] as unknown as string],
  ])('klucz %s → odmowa bez zapytania', async (_, k) => {
    const { d1, zapytania } = baza();
    const { l } = licznik(d1);
    await expect(l.zwieksz(k, 60)).rejects.toThrow('licznik: klucz niedozwolony');
    await expect(l.odczytaj(k)).rejects.toThrow('licznik: klucz niedozwolony');
    expect(zapytania).toHaveLength(0);
  });

  it('klucz o maksymalnej długości przechodzi', async () => {
    const { l } = licznik(baza().d1);
    expect(await l.zwieksz('k'.repeat(MAX_DLUGOSC_KLUCZA), 60)).toBe(1);
  });

  it.each([0, -1, 1.5, NaN, Infinity, MAX_TTL_S + 1, '60' as unknown as number])(
    'ttlS = %s → odmowa bez zapytania',
    async (ttl) => {
      const { d1, zapytania } = baza();
      await expect(licznik(d1).l.zwieksz('a', ttl)).rejects.toThrow('licznik: ttlS niedozwolone');
      expect(zapytania).toHaveLength(0);
    },
  );

  it('MAX_TTL_S = 172800 (najdłuższy TTL rdzenia: 2 doby); 1 s też przechodzi', async () => {
    expect(MAX_TTL_S).toBe(172800);
    const { l } = licznik(baza().d1);
    expect(await l.zwieksz('a', 172800)).toBe(1);
    expect(await l.zwieksz('b', 1)).toBe(1);
  });

  it.each([600, 3600 * 2, 86400, 172800])(
    'purge strony nie usuwa żywego klucza (ttlS = %i), usuwa po terminie',
    async (ttl) => {
      const { db, d1, wiersze } = baza();
      const { l, zegar } = licznik(d1);
      await l.zwieksz('a', ttl);
      for (const po of [0, ttl - 1, ttl]) {
        zegar.ms = T0 + po * 1000;
        await purgeCounters(d1, zegar.ms);
        expect(wiersze()).toHaveLength(1);
      }
      zegar.ms = T0 + (ttl - 1) * 1000;
      expect(await l.odczytaj('a')).toBe(1);
      // ten sam tekst SQL i parametry co w purgeCounters
      db.prepare(PURGE_SQL).run(S0 + ttl + 1, S0 + ttl + 1 + 2 * 86400);
      expect(wiersze()).toHaveLength(0);
    },
  );
});

describe('K5: bez klucza i wartości w błędach i logach', () => {
  it('błąd bazy z parametrami w treści nie przecieka; konsola pusta', async () => {
    const spy = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const klucz = 'limity:ip:203.0.113.7:42';
    const db: CounterDb = {
      prepare: () => ({
        bind: (...v: unknown[]) => ({
          first: () => Promise.reject(new Error(`D1_ERROR ${klucz} ${v.join(' ')}`)),
          run: async () => ({}),
        }),
      }),
    };
    const { l } = licznik(db);
    const bledy = await Promise.all(
      [
        l.zwieksz(klucz, 60),
        l.odczytaj(klucz),
        licznik(zwraca({ n: klucz, exp: klucz })).l.zwieksz(klucz, 60),
        licznik(zwraca({ n: 987654321, exp: 'x' })).l.odczytaj(klucz),
        l.zwieksz(klucz.repeat(20), 60),
        l.zwieksz(klucz, 987654321),
      ].map((p) => p.then(() => null).catch((e: Error) => e)),
    );
    for (const e of bledy) {
      expect(e).toBeInstanceOf(Error);
      const tekst = `${String(e)} ${e?.stack} ${JSON.stringify(e)} ${String((e as Error).cause)}`;
      expect(tekst).not.toMatch(/203\.0\.113|limity:|czat:|987654321/);
    }
    for (const s of spy) {
      expect(s).not.toHaveBeenCalled();
      s.mockRestore();
    }
  });
});

describe('MIX-4145: wiele kluczy jednym batchem', () => {
  function zBatchem(wynik?: unknown) {
    const b = baza();
    const paczki: number[] = [];
    const d1 = {
      prepare: (sql: string) => b.d1.prepare(sql),
      batch: async (ss: { first(): Promise<unknown> }[]) => {
        paczki.push(ss.length);
        if (wynik !== undefined) return wynik;
        const wyniki = [];
        for (const s of ss) {
          const w = await s.first();
          wyniki.push({ results: w ? [w] : [] });
        }
        return wyniki;
      },
    } as unknown as CounterDb;
    return { ...b, d1, paczki };
  }

  it('zapis i odczyt dają to samo co pojedyncze, w kolejności kluczy', async () => {
    const { d1, paczki } = zBatchem();
    const { l } = licznik(d1);
    await l.zwieksz('a', 60);
    await l.zwiekszWiele(['a', 'b'], 60);
    expect(await l.odczytajWiele(['b', 'brak', 'a'])).toEqual([1, 0, 2]);
    expect(await l.odczytaj('a')).toBe(2);
    expect(paczki).toEqual([2, 3]);
  });

  it('wygasły klucz to 0', async () => {
    const { d1 } = zBatchem();
    const { l, zegar } = licznik(d1);
    await l.zwiekszWiele(['a'], 60);
    zegar.ms += 61_000;
    expect(await l.odczytajWiele(['a'])).toEqual([0]);
  });

  it.each([
    ['nie lista', {}],
    ['za krótka', []],
    ['bez results', [{}]],
    ['dwa wiersze', [{ results: [{}, {}] }]],
    ['uszkodzony wiersz', [{ results: [{ n: 'x', exp: S0 + 60 }] }]],
  ])('zły wynik batcha (%s) rzuca', async (_n, wynik) => {
    const { l } = licznik(zBatchem(wynik).d1);
    await expect(l.odczytajWiele(['a'])).rejects.toMatchObject({ name: 'CounterError' });
    await expect(l.zwiekszWiele(['a'], 60)).rejects.toMatchObject({ name: 'CounterError' });
  });

  it('baza bez batch i zły ttl rzucają', async () => {
    const { l } = licznik(baza().d1);
    await expect(l.odczytajWiele(['a'])).rejects.toMatchObject({ message: 'błąd' });
    await expect(l.zwiekszWiele(['a'], 0)).rejects.toThrow(RangeError);
  });
});
