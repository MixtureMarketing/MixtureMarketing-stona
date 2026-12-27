// MIX-3967 K1: po jednym zdaniu na element wzorca z MIX-3952 i MIX-3967, żeby jego usunięcie
// albo poluzowanie nie przeszło po cichu.
import { describe, expect, it } from 'vitest';
import { stronyPytania, zInfoOKartach } from './szukaj';
import USTAWIENIA from './ustawienia';

describe('MIX-3967 K1: „moja strona” i prośba o przyszłą pracę', () => {
  it.each([
    'moj sklep',
    'moja strona',
    'moje ulotki',
    'mojej strony',
    'swojej strony',
    'nasza strona',
    'naszej strony',
    'szukamy naszej strony',
    'pomozecie z moja strona',
  ])('„%s” bez karty', (p) => {
    expect(stronyPytania(p)).toEqual([]);
  });

  it.each([
    'potrzebuje',
    'potrzebujemy',
    'chce',
    'chcemy',
    'chcialbym',
    'chcialabym',
    'zalezy',
    'zamowic',
    'zamawiam',
    'poprosze',
    'zrobicie',
    'zrobcie',
    'stworzycie',
    'zaprojektujecie',
    'wykonacie',
    'wdrozycie',
    'ustawicie',
    'przerobicie',
    'zintegrujecie',
    'wypozycjonowac',
    'wypozycjonujecie',
  ])('„%s moja strona” ma kartę', (prosba) => {
    expect(stronyPytania(`${prosba} moja strona`)).not.toEqual([]);
  });

  it('„wypozycjonujecie” jest sygnałem: znosi ostrożność przy „sklep dla”', () => {
    expect(stronyPytania('wypozycjonujecie sklep dla psa')).toContain('/marketing/seo/');
  });
});

describe('MIX-3967 K1: określenia po „dla” i „z”', () => {
  it.each([
    'strona dla salonu urody',
    'strona dla gabinetu masazu',
    'strona dla salonu paznokci',
    'strona dla studia tatuazu',
    'strona dla gabinetu rehabilitacji',
    'strona dla biura nieruchomosci',
    'strona dla agencji sprzatania',
    'strona dla biur rachunkowych',
    'strona dla klubow pilkarskich',
    'strona dla mojej firmy budowlanej',
    'strona dla naszej firmy budowlanej',
    'strona dla waszej firmy budowlanej',
    'strona dla swojej firmy budowlanej',
    'strona dla nowej firmy budowlanej',
    'strona dla malej firmy budowlanej',
    'strona dla fryzjera cena',
  ])('„%s” ma kartę strony', (p) => {
    expect(stronyPytania(p)).toContain('/web-development/');
  });

  it.each(['chce sklep dla psa', 'sklep internetowy z ubraniami', 'sklep online z ubraniami'])(
    '„%s” ma kartę sklepu',
    (p) => {
      expect(stronyPytania(p)).toEqual(['/web-development/ecommerce/']);
    },
  );

  it.each([
    'strona dla hospicjum przejeta',
    'strona dla urody padla',
    'sklep internetowy z odzieza dzieciecej',
    'strona firmy okropnej',
    'strona dla firmy padla',
    'strona dla nowej okropnej',
    'strona dla firmy mojej',
    'strona dla fryzjera i firmy okropnej',
    'sklep dla firmy budowlanej',
  ])('„%s” bez karty', (p) => {
    expect(stronyPytania(p)).toEqual([]);
  });
});

describe('MIX-3967 K4: liczba kart w wyniku narzędzia', () => {
  it.each(['brak wyników', '[1]', 'null', '"tekst"'])('„%s” zostaje bez zmian', (wynik) => {
    expect(zInfoOKartach(wynik, 2)).toBe(wynik);
  });

  it('obiekt zostaje obiektem z dopisaną liczbą', () => {
    expect(zInfoOKartach({ wyniki: [] }, 2)).toEqual({ gosc_widzi_karty: 2, wyniki: [] });
  });
});

describe('prompt: karty tylko wtedy, gdy narzędzie coś znalazło', () => {
  it('„karty leżały obok” jest warunkowe, a bez wyników nie ma wzmianki o kartach', () => {
    const linie = USTAWIENIA.prompt.split('\n').filter((l) => l.includes('leżały obok'));
    expect(linie).toHaveLength(1);
    expect(linie[0]).toContain(
      'jakby karty już leżały obok, ale tylko gdy narzędzie coś znalazło; bez wyników powiedz to jednym zdaniem i nie wspominaj o kartach.',
    );
  });
});

describe('MIX-4471 K5: tytuły pokazanych kart w wyniku narzędzia', () => {
  const tytuly = ['Sklepy internetowe', 'Kontakt'];

  it('obiekt i napis JSON dostają `karty_na_ekranie` obok liczby', () => {
    const oczekiwane = { gosc_widzi_karty: 2, karty_na_ekranie: tytuly, wyniki: [] };
    expect(zInfoOKartach({ wyniki: [] }, 2, tytuly)).toEqual(oczekiwane);
    expect(JSON.parse(zInfoOKartach('{"wyniki":[]}', 2, tytuly))).toEqual(oczekiwane);
  });

  it('brak kart albo wynik inny niż obiekt JSON: bez zmian', () => {
    const wynik = '{ "wyniki": [] }';
    expect(zInfoOKartach(wynik, 0, [])).toBe(wynik);
    for (const inny of ['nie JSON', '[1]', 'null', '"x"']) {
      expect(zInfoOKartach(inny, 2, tytuly)).toBe(inny);
    }
  });

  it('bez tytułów pole nie powstaje', () => {
    expect(Object.keys(zInfoOKartach({}, 2))).toEqual(['gosc_widzi_karty']);
  });
});

describe('MIX-4471 K6: pytanie na końcu odpowiedzi', () => {
  it('zasada o kartach: pytanie dotyczy projektu gościa, nie pokazania oferty', () => {
    const linie = USTAWIENIA.prompt.split('\n').filter((l) => l.includes('leżały obok'));
    expect(linie[0]).toContain(
      'Pytanie na końcu dotyczy projektu gościa (np. termin, zakres, branża), a nie pokazania oferty, usług lub cen.',
    );
  });
});

describe('MIX-4550 kryterium 5: angielskie pytania o stronę dla firmy', () => {
  it.each([
    'Do you build websites for small companies?',
    'Can you create a website for my company?',
    'I need a website for my business',
  ])('„%s” ma na pierwszym miejscu kartę strony', (p) => {
    expect(stronyPytania(p)[0]).toBe('/web-development/');
  });

  it.each([
    'My website is broken',
    'I want to cancel my website',
    'Do you have a job for me?',
    'Can you build a house?',
  ])('„%s” bez karty', (p) => {
    expect(stronyPytania(p)).toEqual([]);
  });
});
