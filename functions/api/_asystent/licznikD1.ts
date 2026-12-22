// MIX-3274: atomowy licznik limitów czatu w D1 (kontrakt LicznikAtomowy rdzenia asystenta).
// Zapis = JEDNA instrukcja INSERT … ON CONFLICT DO UPDATE … RETURNING na tabeli rate_counters
// (migracja 0010, ta sama co w gateCounter.ts). TTL jest osobny dla każdego klucza: win = chwila
// pierwszego zwiększenia, exp = koniec życia (sekundy epoki), później bez przedłużania.
// Fail-closed: wyjątek, timeout i wynik spoza kształtu rzucają wyjątek, nigdy „0” ani „przepuść”.
// Klucze rdzenia zawierają adres IP, więc w tabeli leży tylko `czat:<HMAC-SHA256 klucza>` (warunek 2
// recenzji L-SYS, jak w gateCounter.ts). Brak albo za krótki sekret = wyjątek, bez wersji zapasowej.
// Komunikaty błędów nie zawierają klucza, sekretu ani wartości.
// Retencja: purgeCounters strony usuwa wiersze z exp < teraz; TTL ≤ 48 h (jak RETENTION_SEC).
// Bez handlerów → nie tworzy trasy.

import {
  COUNTER_TIMEOUT_MS,
  CounterError,
  hmacHex,
  hmacSecret,
  RETENTION_SEC,
  type CounterDb,
} from '../_shared/gateCounter';

export const PREFIKS_CZATU = 'czat:';
/** Zakres HMAC czatu; strona używa 'ip', 'em' i 'tok'. */
export const ZAKRES_HMAC = 'czat-licznik';
export const MAX_DLUGOSC_KLUCZA = 256;
/** Najdłuższy przyjmowany TTL: 48 h. Tyle wynosi też najdłuższy TTL rdzenia (2 doby). */
export const MAX_TTL_S = RETENTION_SEC;

/** Kształt identyczny z LicznikAtomowy rdzenia asystenta. */
export interface LicznikAtomowy {
  /** Atomowo +1 i zwraca nową wartość; klucz wygasa po ttlS sekund od pierwszego zwiększenia. */
  zwieksz(klucz: string, ttlS: number): Promise<number>;
  /** Bieżąca wartość (0 gdy brak albo wygasł). */
  odczytaj(klucz: string): Promise<number>;
}

// Parametry: k, teraz, exp. SQLite w SET czyta stare wartości wiersza, więc trzy CASE widzą ten sam
// stan. Uszkodzone `n` zostaje bez zmian: SQLite policzyłby 'abc' + 1 = 1 i otworzył limit od nowa.
export const ZWIEKSZ_SQL = `INSERT INTO rate_counters (k, n, win, exp) VALUES (?, 1, ?, ?)
ON CONFLICT(k) DO UPDATE SET
  n = CASE WHEN rate_counters.exp <= excluded.win THEN 1
    WHEN typeof(rate_counters.n) = 'integer' AND rate_counters.n >= 1 THEN rate_counters.n + 1
    ELSE rate_counters.n END,
  win = CASE WHEN rate_counters.exp <= excluded.win THEN excluded.win ELSE rate_counters.win END,
  exp = CASE WHEN rate_counters.exp <= excluded.win THEN excluded.exp ELSE rate_counters.exp END
RETURNING n, exp`;

export const ODCZYTAJ_SQL = 'SELECT n, exp FROM rate_counters WHERE k = ?';

const calkowita = (v: unknown): v is number => Number.isSafeInteger(v);

async function kluczWiersza(sekret: string, klucz: string): Promise<string> {
  if (typeof klucz !== 'string' || klucz === '' || klucz.length > MAX_DLUGOSC_KLUCZA) {
    throw new RangeError('licznik: klucz niedozwolony');
  }
  return PREFIKS_CZATU + (await hmacHex(sekret, ZAKRES_HMAC, klucz));
}

export function utworzLicznikD1(o: {
  db: CounterDb;
  sekret: string | undefined;
  teraz?: () => number;
}): LicznikAtomowy {
  const sekret = hmacSecret(o.sekret);
  if (sekret === null) throw new RangeError('licznik: brak albo za krótki sekret');
  const teraz = o.teraz ?? (() => Date.now());

  async function wiersz(
    sql: string,
    ...wartosci: unknown[]
  ): Promise<Record<string, unknown> | null> {
    let zegar: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, odrzuc) => {
      zegar = setTimeout(() => odrzuc(new CounterError('timeout')), COUNTER_TIMEOUT_MS);
    });
    try {
      return await Promise.race([
        o.db
          .prepare(sql)
          .bind(...wartosci)
          .first(),
        limit,
      ]);
    } catch (e) {
      // Bez `cause`: komunikat D1 może zawierać parametry zapytania.
      throw e instanceof CounterError ? e : new CounterError('błąd');
    } finally {
      clearTimeout(zegar);
    }
  }

  return {
    async zwieksz(klucz, ttlS) {
      if (!calkowita(ttlS) || ttlS < 1 || ttlS > MAX_TTL_S) {
        throw new RangeError('licznik: ttlS niedozwolone');
      }
      const k = await kluczWiersza(sekret, klucz);
      const ms = teraz();
      const terazS = Math.floor(ms / 1000);
      // exp w górę: klucz nigdy nie żyje krócej niż ttlS (purge porównuje pełne sekundy).
      const w = await wiersz(ZWIEKSZ_SQL, k, terazS, Math.ceil(ms / 1000) + ttlS);
      const n = w?.n;
      const exp = w?.exp;
      if (!calkowita(n) || n < 1 || !calkowita(exp) || exp <= terazS) {
        throw new CounterError('uszkodzony');
      }
      return n;
    },

    async odczytaj(klucz) {
      const w = await wiersz(ODCZYTAJ_SQL, await kluczWiersza(sekret, klucz));
      if (w === null) return 0;
      const exp = w?.exp;
      if (!calkowita(exp)) throw new CounterError('uszkodzony');
      if (exp <= Math.floor(teraz() / 1000)) return 0;
      const n = w.n;
      if (!calkowita(n) || n < 1) throw new CounterError('uszkodzony');
      return n;
    },
  };
}
