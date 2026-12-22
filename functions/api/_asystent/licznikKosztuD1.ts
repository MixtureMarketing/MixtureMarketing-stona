// MIX-3274: dzienny koszt czatu w D1, atomowo (licznik rdzenia na KV nie jest atomowy).
// Tabela rate_counters (migracja 0010), klucz `czat:koszt:<dzień UTC>`, wartość w milionowych częściach USD.
// Fail-closed: błąd bazy rzuca, a wartość spoza kształtu = budżet przekroczony. Bez handlerów → nie tworzy trasy.
import { CounterError, type CounterDb } from '../_shared/gateCounter';

const DOBA_S = 86400;

export const DODAJ_SQL = `INSERT INTO rate_counters (k, n, win, exp) VALUES (?, ?, ?, ?)
ON CONFLICT(k) DO UPDATE SET
  n = CASE WHEN typeof(rate_counters.n) = 'integer' AND rate_counters.n >= 0
    THEN rate_counters.n + excluded.n ELSE rate_counters.n END
RETURNING n`;

export const kluczKosztu = (ms: number): string =>
  `czat:koszt:${new Date(ms).toISOString().slice(0, 10)}`;

export function utworzKosztD1(o: { db: CounterDb; limitUsd: number; teraz?: () => number }) {
  const teraz = o.teraz ?? (() => Date.now());
  const limit = Math.round(o.limitUsd * 1e6);

  return {
    async dodaj(usd: number): Promise<void> {
      if (!Number.isFinite(usd) || usd < 0) throw new RangeError('koszt: liczba >= 0');
      const ms = teraz();
      const s = Math.floor(ms / 1000);
      await o.db
        .prepare(DODAJ_SQL)
        .bind(kluczKosztu(ms), Math.ceil(usd * 1e6), s, s + 2 * DOBA_S)
        .first();
    },
    async stan(): Promise<{ przekroczony: boolean }> {
      let w: Record<string, unknown> | null;
      try {
        w = await o.db
          .prepare('SELECT n FROM rate_counters WHERE k = ?')
          .bind(kluczKosztu(teraz()))
          .first();
      } catch {
        // Bez `cause`: komunikat D1 może nieść parametry zapytania.
        throw new CounterError('błąd');
      }
      if (w === null) return { przekroczony: false };
      const n = w?.n;
      const ok = typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < limit;
      return { przekroczony: !ok };
    },
  };
}
