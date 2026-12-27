import { describe, expect, it, vi } from 'vitest';
import { ID_WSTAWKI, wstawkaOferty } from './wstawka';

const STRONY = ['/web-development/ecommerce/', '/portfolio/'];
const TYTULY = ['Sklep internetowy', 'Realizacje'];
const WYNIK = { gosc_widzi_karty: 2, karty_na_ekranie: TYTULY, wyniki: [] };

describe('MIX-4550: wstawka wyniku wyszukiwania', () => {
  it.each([
    ['obiekt', WYNIK],
    ['napis JSON', JSON.stringify(WYNIK)],
  ])('dwie wiadomości z jednym id; wynik narzędzia jako %s', async (_n, wynik) => {
    const szukaj = vi.fn(async (_argumenty: string): Promise<unknown> => wynik);
    const argumenty = JSON.stringify({ zapytanie: 'Sklep internetowy, Realizacje' });
    expect(await wstawkaOferty(STRONY, TYTULY, szukaj)).toEqual([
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
      { role: 'tool', tool_call_id: ID_WSTAWKI, content: JSON.stringify(WYNIK) },
    ]);
    expect(szukaj.mock.calls).toEqual([[argumenty]]);
  });

  it.each([
    ['pusta lista stron', [], []],
    ['strony bez kart (inna domena)', STRONY, []],
    ['same realizacje', ['/portfolio/'], ['Realizacje']],
  ])('%s: nic i bez wyszukiwania', async (_n, strony, tytuly) => {
    const szukaj = vi.fn(async (_argumenty: string): Promise<unknown> => WYNIK);
    expect(await wstawkaOferty(strony, tytuly, szukaj)).toEqual([]);
    expect(szukaj).not.toHaveBeenCalled();
  });
});
