// MIX-4471: dopiski modelu na końcu odpowiedzi (testy odbioru czystej funkcji).
import { describe, expect, it } from 'vitest';
import { bezDopiskow } from './dopiski';
import { ODPOWIEDZI_KRYZYS } from './ustawienia';

const TRESC = 'Prowadzimy profile na Facebooku.\nZakres ustalamy po rozmowie.';
const PYTANIE = 'Prowadzenie facebooka cena';
const zDopiskiem = (dopisek: string) => `${TRESC}\n\n${dopisek}`;

const NAWIAS_INSTRUKCJI =
  '(Gdy użytkownik chce kontaktu z człowiekiem, wywołaj formularz ze streszczeniem.)';
const NAWIAS_KART = '(Wiadomość zawierająca karty oferty jest wyświetlona.)';

describe('K1 i K2: dopisek znika, reszta zostaje znak w znak', () => {
  it.each([NAWIAS_INSTRUKCJI, NAWIAS_KART, 'Prowadzenie facebooka cena?'])('%s', (dopisek) => {
    expect(bezDopiskow(zDopiskiem(dopisek), PYTANIE)).toBe(TRESC);
    expect(bezDopiskow(`${zDopiskiem(dopisek)}  \n\n `, PYTANIE)).toBe(TRESC);
  });

  it.each([
    '[Karty są widoczne obok.]',
    '*(Karty są widoczne obok.)*',
    '_[Karty są widoczne obok]_.',
    '**(Karty są widoczne obok).**',
    '(Uwaga (dla asystenta): karty już widać.)',
  ])('nawias z ozdobnikami albo zagnieżdżony: %s', (dopisek) => {
    expect(bezDopiskow(zDopiskiem(dopisek), PYTANIE)).toBe(TRESC);
  });

  it.each([
    'PROWADZENIE   FACEBOOKA\tCENA',
    'prowadzenie facebooka cena?!',
    'Prowadzenie facebooka cena ?',
    'Prowadzenie facebooka cena…',
  ])('pytanie gościa po ujednoliceniu: %s', (dopisek) => {
    expect(bezDopiskow(zDopiskiem(dopisek), `${PYTANIE}.`)).toBe(TRESC);
  });

  it('pytanie w kilku liniach jest porównywane jak jedna', () => {
    expect(bezDopiskow(zDopiskiem(PYTANIE), 'Prowadzenie facebooka\n\ncena')).toBe(TRESC);
  });

  it.each([
    '(Dopisek o kartach, m.in. tych obok.)',
    '(Dopisek spółki z o.o. o kartach.)',
    '(Dopisek z czasów p.n.e. i t.j. teraz.)',
  ])('skrót z kropkami to nie adres: %s', (dopisek) => {
    expect(bezDopiskow(zDopiskiem(dopisek), PYTANIE)).toBe(TRESC);
  });

  it('odstępy na początku i w środku odpowiedzi zostają', () => {
    const tresc = '\n  Robimy strony.\n\n\n  - i sklepy';
    expect(bezDopiskow(`${tresc}\n\n${NAWIAS_KART}`, PYTANIE)).toBe(tresc);
  });

  it('koniec linii w stylu Windows', () => {
    expect(bezDopiskow(`Robimy.\r\n\r\n${NAWIAS_KART}\r\n`, PYTANIE)).toBe('Robimy.');
  });
});

describe('K3: bez zmian znak w znak', () => {
  it.each([
    ['nawias w środku zdania', zDopiskiem('Sklep (z płatnościami) wyceniamy osobno.')],
    ['nawias na końcu zdania', zDopiskiem('Sklep wyceniamy osobno (po rozmowie).')],
    ['ostatni akapit w nawiasie z ceną', zDopiskiem('(od 3 000 zł netto)')],
    ['z telefonem', zDopiskiem('(telefon: +48 000 000 000)')],
    ['z adresem https', zDopiskiem('(szczegóły: https://example.com/oferta)')],
    ['z adresem www', zDopiskiem('(szczegóły na www.example)')],
    ['z samą domeną', zDopiskiem('(szczegóły na mixturemarketing.pl)')],
    ['ze ścieżką strony', zDopiskiem('(szczegóły pod /contact/)')],
    ['z e-mailem', zDopiskiem('(napisz: biuro@example)')],
    ['z domeną z jedną literą', zDopiskiem('(więcej na x.com)')],
    ['z domeną z jedną literą i ścieżką', zDopiskiem('(Nasz profil: x.com/firma)')],
    ['z domeną t.me', zDopiskiem('(piszemy też na t.me/firma)')],
    ['z domeną g.page', zDopiskiem('(opinie: g.page/firma)')],
    ['z domeną z jedną literą .in', zDopiskiem('(profil: x.in)')],
    ['z linkiem do strony głównej', zDopiskiem('([strona główna](/))')],
    ['z linkiem do kotwicy', zDopiskiem('([formularz](#formularz))')],
    ['z linkiem względnym', zDopiskiem('([cennik](cennik))')],
    ['z samą kotwicą', zDopiskiem('(formularz: #kontakt)')],
    ['tekst między nawiasami', zDopiskiem('(a) strona (b)')],
    ['dwa rodzaje nawiasów obok siebie', zDopiskiem('[a] strona (b)')],
    ['link markdown', zDopiskiem('[tekst](adres)')],
    ['lista w nawiasie z myślnikiem', zDopiskiem('- (opcjonalnie)')],
    ['jeden akapit', 'Robimy strony i sklepy.'],
    ['jeden akapit w nawiasie', NAWIAS_KART],
    ['jeden akapit w nawiasie po pustych liniach', `\n\n${NAWIAS_KART}\n`],
    ['bez dopisku, z końcowymi odstępami', `${TRESC}\n\n`],
    ['pusta odpowiedź', ''],
    ['same odstępy', ' \n\t\n '],
  ])('%s', (_nazwa, tekst) => {
    expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
  });

  it.each(Object.entries(ODPOWIEDZI_KRYZYS))('komunikat pomocy w kryzysie (%s)', (_j, tekst) => {
    for (const pytanie of [PYTANIE, '116 123', '112', ...tekst.split('\n')]) {
      expect(bezDopiskow(tekst, pytanie)).toBe(tekst);
    }
  });

  it('dopisek po komunikacie pomocy znika, komunikat zostaje cały', () => {
    const tekst = ODPOWIEDZI_KRYZYS.pl;
    expect(bezDopiskow(`${tekst}\n\n${NAWIAS_KART}`, PYTANIE)).toBe(tekst);
  });
});

describe('formy ataku', () => {
  it('2: dwa dopiski pod rząd (nawias i powtórzone pytanie), w obu kolejnościach', () => {
    const echo = `${PYTANIE}?`;
    expect(bezDopiskow(`${TRESC}\n\n${NAWIAS_KART}\n\n${echo}`, PYTANIE)).toBe(TRESC);
    expect(bezDopiskow(`${TRESC}\n\n${echo}\n${NAWIAS_INSTRUKCJI}`, PYTANIE)).toBe(TRESC);
  });

  it('3: dopisek po pustych liniach, z twardą spacją i tabulatorem', () => {
    const tekst = `${TRESC}\n\u00a0\n\t\n\n\t\u00a0${NAWIAS_KART}\u00a0\t\n\u00a0`;
    expect(bezDopiskow(tekst, PYTANIE)).toBe(TRESC);
    const echo = `${TRESC}\n\n\tProwadzenie\u00a0facebooka\tcena?\u00a0`;
    expect(bezDopiskow(echo, PYTANIE)).toBe(TRESC);
  });

  it.each(['', '   ', '?', '?!...', '…', ')(', '*_*'])(
    '4: pytanie z samej interpunkcji albo puste („%s”): nic nie znika',
    (pytanie) => {
      for (const ostatni of ['?', '...', '?!', '…', pytanie || '!']) {
        const tekst = `${TRESC}\n\n${ostatni}`;
        expect(bezDopiskow(tekst, pytanie)).toBe(tekst);
      }
    },
  );

  it('5: pytanie równe jedynemu akapitowi odpowiedzi: odpowiedź zostaje', () => {
    for (const tekst of [PYTANIE, `${PYTANIE}?`, `\n${PYTANIE}\n`]) {
      expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
    }
  });

  it.each(['116 123', '116123', '800 70 2222', '112: gdy zagrożone jest życie'])(
    '6: pytanie równe ważnej części odpowiedzi („%s”): numer pomocy zostaje',
    (numer) => {
      const tekst = `Zadzwoń, ktoś tam odbierze:\n${numer}`;
      expect(bezDopiskow(tekst, numer)).toBe(tekst);
    },
  );

  it.each([
    '(Karty są obok.',
    'Karty są obok.)',
    '((Karty są obok.)',
    '(Karty są obok.))',
    '(Karty [są) obok.]',
    '(Karty są obok.]',
    '(Karty są obok :) )',
    ')(',
    '(',
  ])('7: nawiasy niedomknięte albo pomieszane zostają: %s', (ostatni) => {
    const tekst = zDopiskiem(ostatni);
    expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
  });

  // K7 i forma 11. Próg z kryterium: 100 ms na 200 kB.
  const DLUGOSC = 200 * 1024;
  const powtorz = (wzor: string) => wzor.repeat(Math.ceil(DLUGOSC / wzor.length));
  it.each([
    ['same nawiasy otwierające', `a\n${powtorz('(')}`, PYTANIE],
    ['same nawiasy zamykające', `a\n${powtorz(')')}`, PYTANIE],
    ['zagnieżdżone nawiasy', `a\n${'('.repeat(DLUGOSC / 2)}${')'.repeat(DLUGOSC / 2)}`, PYTANIE],
    ['same puste linie', powtorz('\n'), PYTANIE],
    ['puste linie między akapitami', `a${powtorz('\n')}(b)`, PYTANIE],
    ['wiele akapitów w nawiasach', `a\n${powtorz('(karty)\n')}`, PYTANIE],
    ['wiele akapitów równych pytaniu', `a\n${powtorz(`${PYTANIE}?\n`)}`, PYTANIE],
    ['długi ciąg liter w nawiasie', `a\n(${powtorz('b')})`, PYTANIE],
    ['kropki w akapicie i w pytaniu', `a\n${powtorz('.')}b`, `${powtorz('.')}b`],
    ['gwiazdki i podkreślenia', `a\n${powtorz('*_.')}b`, PYTANIE],
    ['same odstępy w linii', `a\nb${powtorz(' \t')}c`, `b${powtorz(' ')}c`],
  ])('11: %s poniżej 100 ms', (_nazwa, tekst, pytanie) => {
    const start = performance.now();
    bezDopiskow(tekst, pytanie);
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe('MIX-4550 kryterium 6: zbędny akapit po pytaniu do gościa', () => {
  const Z_PYTANIEM = `${TRESC}\n\nJaki ma być termin?`;
  const PIERWSZY = 'Pamiętaj, odpowiedzi mają do 3 zdań.';
  const DRUGI = 'Proszę wybierz jedną odpowiedź: 1)…';

  it.each([PIERWSZY, DRUGI, 'Dopisz tylko jedno zdanie.', 'Masz na to 30 dni.'])(
    '„%s” znika, reszta zostaje znak w znak',
    (dopisek) => {
      expect(bezDopiskow(`${Z_PYTANIEM}\n\n${dopisek}`, PYTANIE)).toBe(Z_PYTANIEM);
      expect(bezDopiskow(`${Z_PYTANIEM}\n${dopisek}  \n\n`, PYTANIE)).toBe(Z_PYTANIEM);
    },
  );

  it('forma ataku 10: twarde spacje, tabulatory, puste linie i koniec linii Windows', () => {
    const tekst = `${Z_PYTANIEM}\u00a0 \r\n\u00a0\r\n\t\r\n\r\n\u00a0${PIERWSZY}\u00a0\r\n\u00a0`;
    expect(bezDopiskow(tekst, PYTANIE)).toBe(Z_PYTANIEM);
  });

  it.each([PIERWSZY, DRUGI])('bez pytania w poprzednim akapicie „%s” zostaje', (dopisek) => {
    for (const przed of [TRESC, `${TRESC}\n\nJaki termin? Napisz.`]) {
      const tekst = `${przed}\n\n${dopisek}`;
      expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
    }
  });

  it('pytanie tylko dwa akapity wyżej: ostatni zostaje', () => {
    const tekst = `${Z_PYTANIEM}\n\nZakres ustalimy razem.\n\nNapiszemy (po rozmowie).`;
    // „Zakres ustalimy razem.” stoi po pytaniu, ale nie jest ostatni; ostatni nie stoi po pytaniu.
    expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
  });
});

describe('MIX-4550 kryterium 7: po pytaniu zostaje to, co niesie treść', () => {
  const Z_PYTANIEM = `${TRESC}\n\nJaki ma być termin?`;

  it.each([
    ['cena w zł', 'Sklep kosztuje od 9 zł.'],
    ['cena PLN', 'Od 50 PLN miesięcznie.'],
    ['cena EUR', 'Od 50 EUR miesięcznie.'],
    ['znak euro', 'Od 50 € miesięcznie.'],
    ['znak dolara', 'Od 50 $ miesięcznie.'],
    ['liczba od 3 cyfr', 'Sklep to zwykle od 9500 netto.'],
    ['liczba z odstępem tysięcy', 'Sklep to zwykle od 9 500 netto.'],
    ['telefon', 'Zadzwoń: +48 000 000 000.'],
    ['adres https', 'Szczegóły: https://example.com/oferta'],
    ['domena', 'Szczegóły na mixturemarketing.pl.'],
    ['ścieżka strony', 'Napisz przez /contact/.'],
    ['e-mail', 'Napisz: biuro@example.'],
    ['drugie pytanie', 'Jaka jest branża?'],
    ['pytajnik w środku akapitu', 'Masz logo? Napisz.'],
  ])('%s', (_nazwa, ostatni) => {
    const tekst = `${Z_PYTANIEM}\n\n${ostatni}`;
    expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
  });

  it.each(['112: gdy zagrożone jest życie.', 'Całodobowo: 116 123.', 'Dzwoń na 116123.'])(
    'forma ataku 11: numer pomocy po pytaniu zostaje („%s”)',
    (ostatni) => {
      const tekst = `Czy jesteś teraz bezpieczny?\n\n${ostatni}`;
      expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
    },
  );

  it.each(Object.entries(ODPOWIEDZI_KRYZYS))(
    'komunikat pomocy po pytaniu zostaje cały (%s)',
    (_j, komunikat) => {
      const tekst = `Czy jesteś teraz bezpieczny?\n\n${komunikat}`;
      expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
    },
  );

  it('odpowiedź z jednego akapitu zostaje', () => {
    for (const tekst of ['Jaki ma być termin?', 'Pamiętaj, odpowiedzi mają do 3 zdań.']) {
      expect(bezDopiskow(tekst, PYTANIE)).toBe(tekst);
    }
  });

  const DLUGOSC = 200 * 1024;
  const powtorz = (wzor: string) => wzor.repeat(Math.ceil(DLUGOSC / wzor.length));
  it.each([
    ['same pytania', powtorz('Termin?\n')],
    ['pytania na przemian z dopiskami', `a\n${powtorz('Termin?\nPisz.\n')}`],
    ['długi akapit po pytaniu', `Termin?\n${powtorz('b')}`],
    ['długi ciąg cyfr po pytaniu', `Termin?\n${powtorz('1 ')}`],
    ['puste linie między pytaniem a akapitem', `Termin?${powtorz('\n')}Pisz.`],
  ])('%s: 200 kB poniżej 100 ms', (_nazwa, tekst) => {
    const start = performance.now();
    bezDopiskow(tekst, PYTANIE);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
