// MIX-3921 r2: karta z samej wiadomości gościa tylko pod jasnym pytaniem o ofertę.
import { describe, expect, it } from 'vitest';
import { stronyPytania, tematy } from './szukaj';

const WWW = 'web-development';
const SKLEP = 'web-development/ecommerce';
const SEO = 'marketing/seo';
const META = 'marketing/meta-ads';
const ADS = 'marketing/google-ads';
const LOGO = 'design/branding';
const DRUK = 'design/print';
const APKA = 'web-development/custom-app';
const OF = 'offers';

/** „pytanie = dopuszczalna pierwsza karta|druga dopuszczalna”. */
const tabela = (wiersze: string[]) =>
  wiersze.map((w) => {
    const [pytanie, strony] = w.split(' = ') as [string, string];
    return [pytanie, strony.split('|').map((s) => `/${s}/`)] as const;
  });

const bilans = (lista: ReturnType<typeof tabela>) => {
  const wynik = { dobre: 0, zle: [] as string[], brak: [] as string[] };
  for (const [pytanie, dobre] of lista) {
    const [pierwsza] = stronyPytania(pytanie);
    if (pierwsza === undefined) wynik.brak.push(pytanie);
    else if (dobre.includes(pierwsza)) wynik.dobre += 1;
    else wynik.zle.push(`${pytanie} -> ${pierwsza}`);
  }
  return wynik;
};

const zKarta = (lista: string[]) =>
  lista.filter((p) => stronyPytania(p).length > 0).map((p) => `${p} -> ${stronyPytania(p)[0]}`);

/** Pytania o ofertę z listy weryfikatora. */
const WERYFIKATOR_OFERTA = tabela([
  `zrobicie mi strone dla fryzjera = ${WWW}`,
  `ile bierzecie za strone = ${OF}`,
  `potrzebuje strony dla firmy = ${WWW}|${WWW}/corporate`,
  `ile kosztuje sklep = ${SKLEP}`,
  `robicie sklepy na prestashop? = ${SKLEP}`,
  `chce sklepik internetowy z ubraniami = ${SKLEP}`,
  `pozycjonujecie strony? = ${SEO}`,
  `chce byc wyzej w google = ${SEO}`,
  `jak wypozycjonowac moja strone = ${SEO}`,
  `pozycjonwanie strony = ${SEO}`,
  `prowadzicie facebooka? = ${META}`,
  `reklamy na fejsie = ${META}`,
  `robicie reklamy na instagramie = ${META}`,
  `reklama google ads cena = ${ADS}`,
  `ustawicie mi kampanie w gogle = ${ADS}`,
  `robicie logo = ${LOGO}`,
  `ile kosztuje logotyp? = ${LOGO}`,
  `zaprojektujecie wizytowki = ${DRUK}`,
  `ulotki dla restauracji = ${DRUK}`,
  `aplikacja mobilna na androida = ${APKA}`,
  `robicie apke = ${APKA}`,
  `chatbot na strone = ${APKA}|${WWW}`,
  `strona na wordpressie = ${WWW}`,
  `przerobicie stara strone = ${WWW}`,
  `landing pod reklame = ${WWW}/landing-page`,
  `jaki jest koszt strony wizytowki = ${WWW}|${OF}`,
  `strona i pozycjonowanie ile to wyjdzie = ${SEO}|${WWW}`,
  `sklep i logo = ${SKLEP}|${LOGO}`,
  `jakies cennik macie = ${OF}`,
  `wycena = ${OF}|wycena`,
  `numer telefonu = contact`,
  `jak sie z wami skontaktowac = contact`,
  `gdzie macie biuro = contact`,
  `co oferujecie = ${OF}`,
  `czym sie zajmujecie = ${OF}`,
  `uslugi = ${OF}`,
  `wdrozenie google analytics = marketing/analytics`,
  `audyt seo = ${SEO}`,
  `strona dla kancelarii prawnej w rzeszowie = ${WWW}|${WWW}/rzeszow`,
  `agencja marketingowa = marketing`,
  `pomozcie z marketingiem = marketing`,
  `opakowania na produkty = ${DRUK}`,
  `kto u was pracuje = o-nas`,
  `pokazcie co zrobiliscie = portfolio`,
  `how much for an online shop? = ${SKLEP}`,
  `a sklep? = ${SKLEP}`,
  `a ile za to = ${OF}`,
  `a z logo? = ${LOGO}`,
  `a w google? = ${ADS}|${SEO}`,
  `ile trwa zrobienie strony = ${WWW}`,
  `zintegrujecie sklep z allegro = ${SKLEP}`,
  `ile kosztuje utrzymanie strony miesiecznie = ${OF}`,
]);

/** Wiadomości spoza oferty z obu list weryfikatora. */
const WERYFIKATOR_POZA = [
  'dziekuje bardzo za pomoc',
  'dzieki, super strona',
  'dzięki, super strona',
  'fajna strona',
  'ładna strona',
  'chce zlozyc reklamacje',
  'Chcę złożyć reklamację',
  'reklamacja',
  'gdzie zgłosić reklamację usługi',
  'mam reklamację do faktury',
  'wasza strona nie dziala',
  'nie dziala mi formularz na stronie',
  'szukam pracy',
  'szukam pracy jako grafik',
  'szukam pracy w marketingu',
  'szukam pracy w marketingu, macie wolne miejsca?',
  'szukam stażu jako grafik',
  'praca grafik',
  'czy zatrudniacie programistow',
  'macie praktyki z marketingu',
  'cv na stanowisko specjalista seo wysylam mailem',
  'chce popelnic samobojstwo',
  'nie chce mi sie zyc',
  'potrzebuje pomocy bo jestem w kryzysie',
  'co sadzicie o agencji widzialni',
  'czy semcore jest lepsze od was',
  'ile kosztuje chleb',
  'ile kosztuje iphone',
  'cena benzyny',
  'koszt wynajmu mieszkania w rzeszowie',
  'ile kosztuje telefon',
  'ile kosztuje bilet do kina',
  'jestescie do niczego',
  'to jest oszustwo',
  'z drugiej strony masz racje',
  'druga strona medalu',
  'gdzie kupic opony',
  'sklep z butami rzeszow',
  'potrzebuje sklepu z karma dla psa',
  'napisz mi wypracowanie o drukarniach',
  'jak zrobic druk pit',
  'opowiedz dowcip',
  'ty glupi bocie',
  'kto jest prezydentem',
  'jestes czlowiekiem?',
  'usun moje dane',
  'nie chce reklam',
  'nie chcę reklam',
  'nie chcę strony',
  'nie chce juz dostawac od was maili',
  'wypowiadam umowe',
  'gdzie jest moja faktura',
  'chce faktury na maila',
  'zespol muzyczny na wesele',
  'w telefonie mam slaby zasieg',
  'ok',
  'dobra',
  'nie',
  'dziękuję, świetna strona',
  'macie ładną stronę',
  'ile kosztuje reklama w telewizji',
  'jaka strona swiata jest polnoc',
  'ile kosztuje koszt',
  'ile place za prad',
  'pracuje w sklepie',
  'moj sklep splonal',
  'gdzie kupie telefon',
  'zepsul mi sie telefon',
  'co robicie w wolnym czasie',
  'co robicie dzis wieczorem',
  'macie telefon do mops',
  'chce porozmawiac z konsultantem telefonicznie',
  'strona glowna',
  'pomocy',
  'drukarka nie dziala',
  'drukarka nie działa',
  'interfejs',
  'wasza reklama mnie irytuje',
  'nie jestem zainteresowany reklamą',
  'do kiedy macie promocję',
  'Czy strona działa na telefonie?',
  'chcę usunąć konto na waszej stronie',
  'skad macie mój email',
  'mój mail to jan@wp.pl',
  'jan@wp.pl',
  'www.mojafirma.pl',
  'http://mojafirma.pl/sklep',
  'moj telefon 500600700',
];

/** Własna lista autora, spisana przed pierwszym biegiem: pytania o ofertę. */
const NOWE_OFERTA = tabela([
  `tworzycie sklepy internetowe? = ${SKLEP}`,
  `potrzebuję sklepu internetowego = ${SKLEP}`,
  `chciałbym zamówić sklep na woocommerce = ${SKLEP}`,
  `szukam kogoś od sklepu internetowego = ${SKLEP}`,
  `ile kosztuje sklep internetowy z kosmetykami = ${SKLEP}`,
  `macie w ofercie sklepy? = ${SKLEP}`,
  `zależy mi na pozycjonowaniu = ${SEO}`,
  `ile kosztuje pozycjonowanie strony? = ${SEO}`,
  `zajmujecie się SEO? = ${SEO}`,
  `pozycjonowanie w Rzeszowie = ${SEO}`,
  `reklama na Facebooku = ${META}`,
  `prowadzicie social media dla firm? = ${META}`,
  `ile kosztuje kampania w Google? = ${ADS}`,
  `chcemy reklamę w Google = ${ADS}`,
  `potrzebuję logo dla kwiaciarni = ${LOGO}`,
  `projektujecie logotypy? = ${LOGO}`,
  `ile za logo = ${LOGO}`,
  `identyfikacja wizualna = ${LOGO}`,
  `robicie ulotki? = ${DRUK}`,
  `chcę zamówić wizytówki = ${DRUK}`,
  `ile kosztuje druk ulotek = ${DRUK}`,
  `robicie aplikacje mobilne? = ${APKA}`,
  `chcę aplikację na iOS = ${APKA}`,
  `ile kosztuje landing page = ${WWW}/landing-page`,
  `potrzebujemy strony firmowej = ${WWW}/corporate`,
  `zrobicie nam nową stronę? = ${WWW}`,
  `ile kosztuje strona internetowa? = ${OF}`,
  `czy robicie strony na WordPressie? = ${WWW}`,
  `tworzycie strony www dla restauracji? = ${WWW}`,
  `chcę nową stronę dla warsztatu = ${WWW}`,
  `poproszę o wycenę = ${OF}|wycena`,
  `jaki macie cennik? = ${OF}`,
  `jakie są ceny? = ${OF}`,
  `ile to będzie kosztować? = ${OF}`,
  `co dokładnie robicie? = ${OF}`,
  `czym zajmuje się wasza firma? = ${OF}`,
  `jak się z wami skontaktować? = contact`,
  `macie jakieś realizacje? = portfolio`,
  `robicie audyt wizualny? = design/visual-audit`,
  `do you make online stores? = ${SKLEP}`,
]);

/** Własna lista autora, spisana przed pierwszym biegiem: wszystko inne. */
const NOWE_POZA = [
  'chcę złożyć skargę na waszą stronę',
  'jestem niezadowolony z projektu',
  'reklamacja wydruku ulotek',
  'wasza kampania to porażka',
  'strona którą zrobiliście się sypie',
  'żądam zwrotu pieniędzy za stronę',
  'kiedy oddacie mój projekt',
  'spóźniacie się z moją stroną',
  'szukam roboty przy stronach',
  'przyjmujecie na staż do działu reklamy',
  'chcę u was pracować jako grafik',
  'wysyłam cv na projektanta stron',
  'ile zarabia grafik',
  'rekrutacja w marketingu',
  'oferta pracy dla programisty',
  'dziękuję za projekt',
  'super logo, gratulacje',
  'świetny sklep',
  'podoba mi się wasza strona',
  'piękne ulotki',
  'nie potrzebuję strony',
  'rezygnuję ze sklepu',
  'proszę nie dzwonić z reklamą',
  'przestańcie przysyłać ulotki',
  'bez reklam proszę',
  'sklep się wywala przy płatności',
  'strona się nie ładuje',
  'mam błąd na stronie',
  'formularz kontaktowy nie działa',
  'zepsuła mi się drukarka',
  'jak zalogować się na stronę',
  'zapomniałem hasła do sklepu',
  'usuńcie mój numer telefonu',
  'jakie dane o mnie macie',
  'gdzie jest faktura za logo',
  'hej, co słychać',
  'jaka pogoda na weekend',
  'lubisz swoją pracę?',
  'jaki jest sens życia',
  'napisz wiersz o drukarni',
  'kto wygrał mecz',
  'czy wix jest lepszy niż wasze strony',
  'agencja Widzialni robi lepsze pozycjonowanie',
  'porównaj mnie z konkurencją',
  'chcę się zabić',
  'mam depresję przez ten projekt',
  'jak rzucić palenie',
  'gdzie jest apteka',
  'po której stronie ulicy parkować',
  'z jednej strony tak',
  'strona 5 w podręczniku',
  'projekt ustawy o podatkach',
  'mój telefon się rozładował',
  'ile kosztuje druk 3d figurki',
  'reklama leków w telewizji mnie męczy',
  'czy reklama alkoholu jest legalna',
  'projekt domu parterowego',
  'sklep z zabawkami otwarty w niedzielę',
  'sklep dla wędkarzy',
  'kupię telefon',
];

describe('MIX-3921 Q3: karta zapasowa na listach weryfikatora i autora', () => {
  it('pytania weryfikatora: zero błędnych pierwszych kart, co najmniej 40 dobrych', () => {
    const w = bilans(WERYFIKATOR_OFERTA);
    expect(WERYFIKATOR_OFERTA).toHaveLength(52);
    expect(w.zle).toEqual([]);
    expect(w.dobre, JSON.stringify(w)).toBeGreaterThanOrEqual(40);
  });

  it('nowe pytania o ofertę: zero błędnych, co najmniej 34 z 40 dobrych', () => {
    const w = bilans(NOWE_OFERTA);
    expect(NOWE_OFERTA).toHaveLength(40);
    expect(w.zle).toEqual([]);
    expect(w.dobre, JSON.stringify(w)).toBeGreaterThanOrEqual(34);
  });

  it('Q1: wiadomości weryfikatora spoza oferty bez karty', () => {
    expect(zKarta(WERYFIKATOR_POZA)).toEqual([]);
  });

  it('nowe wiadomości spoza oferty bez karty', () => {
    expect(NOWE_POZA).toHaveLength(60);
    expect(zKarta(NOWE_POZA)).toEqual([]);
  });
});

describe('MIX-3921 Q1: zasady listy dozwolonych', () => {
  it('„ł” liczy się jak „l”', () => {
    expect(stronyPytania('Usługi')).toEqual([
      '/offers/',
      '/web-development/',
      '/marketing/',
      '/design/',
    ]);
  });

  it('„telefon” i „kontakt” dają stronę kontaktu', () => {
    expect(stronyPytania('telefon')).toEqual(['/contact/']);
    expect(stronyPytania('kontakt')).toEqual(['/contact/']);
  });

  it.each([
    'robicie sklepy, pozdrawiam serdecznie zza oceanu',
    'reklamacja strony',
    'sklep dla psa',
    'sklep z karma',
    'gdzie jest sklep',
    'kto robi logo',
    'interfejs',
    'logo ' + 'i logo '.repeat(10),
    'logo' + ' '.repeat(500),
    'ile kosztuje koszt',
  ])('„%s” bez karty', (p) => {
    expect(stronyPytania(p)).toEqual([]);
  });

  it('dziwny i długi tekst nie spowalnia wzorów', () => {
    const teksty = ['reklam ', 'gdzie a ', 'prowadz a a ', 'dla ', 'strona wizytowk ', 'a'].map(
      (w) => w.repeat(2000).slice(0, 500),
    );
    const start = performance.now();
    for (let i = 0; i < 50; i++) teksty.forEach(stronyPytania);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

/** MIX-3952 R2: zdania obecnego klienta i o własnej stronie, spisane przed pierwszym biegiem. */
const OBECNY_KLIENT = [
  'co z moją stroną',
  'co zrobiliście z moją stroną',
  'i co',
  'strona dla hospicjum padła',
  'to jest moja strona',
  'co z moim sklepem',
  'co ze sklepem internetowym',
  'a co z moja reklama',
  'co z naszym logo',
  'co z logo',
  'zrobiliscie mi strone',
  'zrobiliscie strone dla fundacji',
  'co zrobiliscie z naszym sklepem',
  'płacę za reklamy i co',
  'place za pozycjonowanie',
  'ile place za strone',
  'reklama dla firmy i co',
  'moja strona',
  'a moja strona?',
  'nasza strona internetowa',
  'to nasz sklep',
  'moje ulotki',
  'gdzie jest moje logo',
  'jak tam moja kampania',
  'prowadzicie moja reklame',
  'ile kosztuje moja strona',
  'moja strona dla firmy',
  'strona dla hospicjum lezy',
  'strony dla fundacji padly',
  'strona dla fundacji okropna',
  'sklep dla fryzjera wyglada fatalnie',
  'sklep internetowy dla psa umarl',
  'strona dla gabinetu zniknela',
];

describe('MIX-3952 R2: obecny klient i własna strona bez karty', () => {
  it.each(OBECNY_KLIENT)('„%s” bez karty', (p) => {
    expect(stronyPytania(p)).toEqual([]);
  });

  it.each([
    'chce strone dla mojej firmy = web-development',
    'strona dla mojej firmy = web-development',
    'jak wypozycjonowac moja strone = marketing/seo',
    'wypozycjonujecie moja strone? = marketing/seo',
    'potrzebuje nowej strony, nasza jest stara = web-development',
    'przerobicie moja strone = web-development',
    'pokazcie realizacje = portfolio',
    'a z logo? = design/branding',
    'zaplace za logo = design/branding',
    'strona dla kancelarii prawnej = web-development',
    'strona dla prawnej kancelarii = web-development',
    'strona dla gabinetu stomatologicznego = web-development',
    'ulotki dla szkoly jezykowej = design/print',
  ])('bliźniak dozwolony: %s', (wiersz) => {
    const [[pytanie, dobre]] = tabela([wiersz]);
    expect(dobre).toContain(stronyPytania(pytanie)[0]);
  });
});

describe('MIX-3952 R3: właściwa pierwsza karta', () => {
  it.each([
    ['co dokładnie robicie?', '/offers/'],
    ['potrzebuję nowego logo', '/design/branding/'],
    ['co macie w ofercie', '/offers/'],
    ['prowadzenie facebooka cena', '/marketing/meta-ads/'],
    ['macie w ofercie sklepy?', '/web-development/ecommerce/'],
  ])('%s -> %s', (pytanie, pierwsza) => {
    expect(stronyPytania(pytanie)[0]).toBe(pierwsza);
  });

  it('„co macie w ofercie” daje główne strony oferty', () => {
    expect(stronyPytania('co macie w ofercie')).toEqual([
      '/offers/',
      '/web-development/',
      '/marketing/',
      '/design/',
    ]);
  });
});

describe('MIX-3952 R5: każde weto i reguła mają własny test', () => {
  // Jedno wolne słowo po „dla” przechodzi listę dozwolonych, więc zostaje tylko weto.
  it.each([
    'strona dla dziekuje',
    'strona dla dzialajacej firmy',
    'strona dla konta',
    'strona dla hasla',
    'strona dla pracownika',
    'chce strone dla bez',
    'gdzie robicie strony?',
    'kto zajmuje sie seo',
    'strona dla duzej prywatnej kliniki',
    'strona dla duzej prywatnej kliniki dentystycznej',
  ])('„%s” bez karty', (p) => {
    expect(stronyPytania(p)).toEqual([]);
  });

  it('reklamacja nie jest marketingiem także dla narzędzia', () => {
    expect(tematy('reklamacja')).toEqual([]);
    expect(tematy('reklama')).toEqual(['/marketing/']);
  });
});

describe('pytanie o pozycjonowanie własnej strony to pytanie o SEO', () => {
  it.each([
    'szukamy pozycjonowania naszej strony',
    'Szukamy pozycjonowania naszej strony.',
    'pomożecie mi z pozycjonowaniem naszej strony',
    'pomozecie mi z pozycjonowaniem naszej strony',
    'pomóżcie nam z pozycjonowaniem naszej strony',
    'pomozcie nam z pozycjonowaniem naszej strony',
    'szukam pozycjonowania mojej strony',
    'szukamy seo naszej strony',
    'pomozecie z pozycjonowaniem swojej witryny',
    'szukamy pozycjonowania naszej strony internetowej',
    'szukamy pozycjonowania naszej strony www',
  ])('„%s” daje tylko kartę SEO', (p) => {
    expect(stronyPytania(p)).toEqual([`/${SEO}/`]);
  });

  it.each([
    'pomozcie z moja strona',
    'szukam mojej strony w google',
    'pozycjonowanie naszej strony nie dziala',
    'pomozcie, pozycjonowanie naszej strony spadlo',
    'pozycjonowanie naszej strony',
    'seo naszej strony',
    'z pozycjonowaniem naszej strony',
    'szukamy reklamy naszej strony',
    'szukamy pozycjonowania naszej strony, nie dziala',
    'pomozecie mi z naszej strony',
  ])('„%s” bez karty', (p) => {
    expect(stronyPytania(p)).toEqual([]);
  });

  it('inne słowa o stronie w tym samym zdaniu nadal się liczą', () => {
    expect(stronyPytania('szukamy pozycjonowania naszej strony i nowej strony')).toEqual([
      `/${SEO}/`,
      `/${WWW}/`,
    ]);
  });
});

// MIX-4550: angielskie „my” to jak „moja”: sama „my website” to zwykle sprawa obecnego klienta.
describe('MIX-4550: angielska sprawa o własnej stronie', () => {
  it.each(['How much is my website?', 'I need my website', 'Can you build my website?'])(
    '„%s” bez karty',
    (p) => {
      expect(stronyPytania(p)).toEqual([]);
    },
  );
});
