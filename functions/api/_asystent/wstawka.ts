// MIX-4550: gdy pytanie gościa jasno dotyczy oferty, wynik szukaj_w_ofercie wstawia kod, zanim odezwie
// się model, więc model wie o kartach przed odpowiedzią. Bez handlerów → nie tworzy trasy.
import type { Wiadomosc } from 'asystent-rdzen';

export const ID_WSTAWKI = 'oferta_z_pytania';

/**
 * Dwie wiadomości na koniec listy dla modelu: wywołanie narzędzia i jego wynik. `tytuly` to karty, które
 * gość dostanie z zapasu; bez nich albo przy samych realizacjach: [] i `szukaj` nie jest wołane. Do
 * argumentów wywołania idą tytuły kart, nie tekst gościa.
 */
export async function wstawkaOferty(
  strony: readonly string[],
  tytuly: readonly string[],
  szukaj: (argumenty: string) => Promise<unknown>,
): Promise<Wiadomosc[]> {
  if (tytuly.length === 0 || !strony.some((s) => s !== '/portfolio/')) return [];
  const argumenty = JSON.stringify({ zapytanie: tytuly.join(', ') });
  const wynik = await szukaj(argumenty);
  return [
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: ID_WSTAWKI,
          type: 'function',
          function: { name: 'szukaj_w_ofercie', arguments: argumenty },
        },
      ],
    },
    {
      role: 'tool',
      tool_call_id: ID_WSTAWKI,
      content: typeof wynik === 'string' ? wynik : JSON.stringify(wynik),
    },
  ];
}
