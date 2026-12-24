// MIX-3967: testy odbioru. Karty przy słowach po „dla”, brak karty przy własnej stronie, tekst obok kart.
import { describe, expect, it } from 'vitest';
import * as szukaj from './szukaj';
import USTAWIENIA from './ustawienia';

const { stronyPytania } = szukaj;
const WWW = ['/web-development/'];

// Dostęp przez przestrzeń nazw: brak funkcji psuje tylko testy K4, nie import pliku.
const zInfoOKartach = (dlaModelu: string, liczbaKart: number): string => {
  const f = (szukaj as Record<string, unknown>)['zInfoOKartach'];
  expect(f, 'brak eksportu zInfoOKartach w ./szukaj').toBeTypeOf('function');
  return (f as (d: string, n: number) => string)(dlaModelu, liczbaKart);
};

describe('MIX-3967 odbiór', () => {
  it.each(['strona dla firmy budowlanej', 'chce strone dla salonu urody'])(
    'kryterium K2: „%s” daje jedną kartę stron internetowych',
    (pytanie) => {
      expect(stronyPytania(pytanie)).toEqual(WWW);
      // Noga odmowna: to samo z usterką nie daje karty.
      expect(stronyPytania(`${pytanie} nie działa`)).toEqual([]);
    },
  );

  it.each(['pomozcie z moja strona', 'szukam mojej strony w google'])(
    'kryterium K3: „%s” nie daje karty',
    (zdanie) => {
      expect(stronyPytania(zdanie)).toEqual([]);
      // Noga dodatnia: zwykłe pytanie o strony nadal daje kartę.
      expect(stronyPytania('robicie strony internetowe?')).toEqual(WWW);
    },
  );

  it('kryterium K4a: prompt zakazuje pytania o karty, proponowania i zapowiadania', () => {
    const frazy = ['nie pytaj, czy je pokazać', 'nie proponuj ich pokazania', 'nie zapowiadaj'];
    expect(frazy.filter((f) => !USTAWIENIA.prompt.includes(f))).toEqual([]);
    // Noga odmowna: zakaz nie zastępuje nakazu wywołania wyszukiwania.
    expect(USTAWIENIA.prompt.includes('szukaj_w_ofercie')).toBe(true);
  });

  it.each([1, 4])(
    'kryterium K4b: przy %i kartach wynik dla modelu dostaje gosc_widzi_karty, przy 0 nie',
    (liczba) => {
      const pola = {
        wyniki: [{ zrodlo: 'https://mixturemarketing.pl/offers/' }],
        uwaga: 'bez zmian',
      };
      // Spacje w wejściu: przy 0 kart ma wrócić dokładnie ten sam napis, nie przepisany JSON.
      const wejscie = JSON.stringify(pola, null, 2);
      expect(JSON.parse(zInfoOKartach(wejscie, liczba))).toEqual({
        ...pola,
        gosc_widzi_karty: liczba,
      });
      expect(zInfoOKartach(wejscie, 0)).toBe(wejscie);
    },
  );
});
