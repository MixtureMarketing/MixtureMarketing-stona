// Prefiks jak SZCZEGOLY_PREFIX w functions/api/audit/_szczegolyAudytu.ts (pilnuje go szczegolyAudytu.test.ts);
// bez importu: główny tsconfig nie zna typów Workers (KVNamespace) z modułu funkcji.
const kluczSzczegolow = (id: string) => `audyt:szczegoly:${id}`;

/**
 * MIX-2447 (Z2): `run_audit` oddaje w ciele tylko wynik ogólny i `audit_id`, a pełny wynik zapisuje
 * w KV pod `audyt:szczegoly:<audit_id>`. Testy, które sprawdzają szczegóły pomiaru (kategorie,
 * nagłówki, treść), czytają je stąd: `cialo` = surowa odpowiedź (to, co widzi przeglądarka),
 * `json` = ta sama odpowiedź z `data` podmienionym na pełny wynik z KV. Brak `audit_id` albo
 * brak wpisu = `json` równy ciału (np. odmowy 4xx/5xx).
 */
export function zeSzczegolami<T extends Record<string, unknown>>(
  cialo: T,
  kv: { store: Map<string, string> },
): T {
  const id = cialo?.audit_id;
  if (typeof id !== 'string') return cialo;
  const wpis = kv.store.get(kluczSzczegolow(id));
  if (wpis === undefined) return cialo;
  return { ...cialo, data: JSON.parse(wpis) };
}
