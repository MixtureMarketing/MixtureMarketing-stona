// Wyszukiwanie w ofercie (MIX-3921): jawne tematy pytań -> strony, potem dopasowanie słów z rdzenia.
// Całość w pamięci, na stałej liście stron z wiedza.ts. Bez handlerów → nie tworzy trasy.
import { utworzWiedzeStatyczna, type WynikWiedzy, type ZrodloWiedzy } from 'asystent-rdzen';
import { DOKUMENTY_WIEDZY } from './wiedza';

const MAKS_ZNAKOW = 500;
export const MAKS_KART_OFERTY = 4;

const bezOgonkow = (t: string) =>
  t.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');

/** Sam tekst bez ogonków i nazwy firmy („marketing” w niej to nie temat). */
const normalizuj = (t: string) =>
  bezOgonkow(t.slice(0, MAKS_ZNAKOW))
    .replace(/mixture\s*marketing\w*/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(' ');

/** Konkretne tematy: wzór na znormalizowanym tekście -> strona. Kolejność = pierwszeństwo. */
const TEMATY: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\b(sklep\w*|e ?commerce|woocommerce|prestashop|shop|online store)\b/,
    'web-development/ecommerce',
  ],
  [/\blanding\w*/, 'web-development/landing-page'],
  [/\b(stron\w* firmow\w*|firmow\w* stron\w*|corporate)\b/, 'web-development/corporate'],
  [/\b(aplikacj\w*|web app|apk[aei])\b/, 'web-development/custom-app'],
  [
    /\b((google|gogle) ?ads|adwords|(reklam|kampani)\w*( \w+){0,2} (google\w*|gogle))\b/,
    'marketing/google-ads',
  ],
  [
    /\b((meta|facebook|fb) ?ads|(reklam|kampani|prowadz|profil)\w*( \w+){0,2} (facebook|instagram|fejs|fb|meta)\w*|social media|mediach? spolecznosciow\w*)\b/,
    'marketing/meta-ads',
  ],
  [/\b(seo|(wy)?pozycjon\w*|wyzej w (google\w*|gogle))\b/, 'marketing/seo'],
  [/\b(analityk\w*|analytics|ga4)\b/, 'marketing/analytics'],
  [
    /\b(logo|loga|logotyp\w*|branding\w*|brandbook\w*|identyfikacj\w* wizualn\w*)\b/,
    'design/branding',
  ],
  [/\b(ux|ui|interfejs\w*)\b/, 'design/ui-ux'],
  // „strona wizytówka” to strona, nie druk.
  [/\b((?<!\bstron\w{0,3} )wizytowk\w*|ulot\w*|broszur\w*|opakowan\w*|druk\w*)\b/, 'design/print'],
  [/\baudyt\w* wizualn\w*/, 'design/visual-audit'],
  [/\b(portfolio|realizacj\w*)\b/, 'portfolio'],
  [
    /\b(kontakt\w*|skontaktow\w*|telefon\w*|e ?mail\w*|zadzwoni\w*|contact|gdzie (\w+ ){0,2}biur\w*)\b/,
    'contact',
  ],
  [/\b(o was|o firmie|kim jestescie|zespol\w*)\b/, 'o-nas'],
];
/** Ogólniejsze działy: tylko gdy żaden konkretny temat z ich zakresu nie padł. */
const DZIALY: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(reklam(?!acj)\w*|kampani\w*|marketing\w*)\b/, 'marketing'],
  [/\b(grafik\w*|design\w*)\b/, 'design'],
];
const STRONA_WWW = /\b(stron\w*|www|witryn\w*|websites?)\b/;
const CENA =
  /\b(cen|cena|ceny|cene|cennik\w*|koszt\w*|wycen\w*|price\w*|pricing|cost\w*|how much|ile (za|wezmiecie|bierzecie|place|zaplace))\b/;
const OFERTA =
  /\b(ofert\w*|oferci\w*|uslug\w*|services|co (wy )?((wlasciwie|dokladnie) )?(robicie|oferujecie)(?! (z|ze|gdy|kiedy|jesli|po)\b)|czym (sie )?(wlasciwie )?zajmuj(ecie|e( (wasza )?(firma|agencja))?$)|what do you do)\b/;
const GLOWNE = ['offers', 'web-development', 'marketing', 'design'];

/** Słowa, które nic nie mówią o temacie. */
const PUSTE = new Set(
  (
    'a i o u w z ze na do od po za to te ta ten czy jak jaka jaki jakie jest sa sie dla nie tak oraz lub albo ' +
    'przy pod nad bez co kto gdzie kiedy ile mam moge mnie mi nam was wam wy u nas wasz wasza wasze waszej ' +
    'macie robicie oferujecie mozecie bedzie by byc tez takze jeszcze prosze dzien dobry czesc hej ' +
    'orientacyjnie mniej wiecej srednio taki takie calosc usluga uslugi oferta ofercie pan pani panstwo ' +
    'jakis jakies podajcie poprosze ' +
    'the is are you your do does how much what for of and'
  ).split(' '),
);

const bezPustych = (t: string) =>
  t
    .split(' ')
    .filter((s) => !PUSTE.has(s))
    .join(' ');

/** Strony z jawnych tematów, najtrafniejsza pierwsza; [] = tekst nie nazywa żadnego. */
export function tematy(tekst: string): string[] {
  const t = normalizuj(tekst);
  const konkretne = TEMATY.filter(([wzor]) => wzor.test(t)).map(([, s]) => s);
  const dzialy = DZIALY.filter(
    ([wzor, dzial]) => wzor.test(t) && !konkretne.some((s) => s.startsWith(`${dzial}/`)),
  ).map(([, s]) => s);
  const wynik = [...konkretne, ...dzialy];
  const strona = STRONA_WWW.test(t);
  // Cena: przy temacie z oferty albo gdy poza nią nie ma w tekście innego przedmiotu („ile to kosztuje”).
  const obce = bezPustych(t)
    .split(' ')
    .filter((s) => s !== '' && !CENA.test(s) && !STRONA_WWW.test(s) && !/^koszt|^plac/.test(s));
  if (CENA.test(t) && (wynik.length > 0 || strona || obce.length === 0)) {
    wynik.push('offers', 'wycena');
  }
  if (strona && !wynik.some((s) => s.startsWith('web-development'))) wynik.push('web-development');
  if (wynik.length === 0 && OFERTA.test(t)) wynik.push(...GLOWNE);
  return wynik.map((s) => `/${s}/`);
}

// Karta z samej wiadomości gościa (MIX-3921): lista dozwolonych. Zła karta jest gorsza niż brak, więc
// każde słowo musi być znane, a wątpliwość = brak karty. Krótkie weto wygrywa z każdym sygnałem.
// Obecny klient („co z…”, „i co”, sama „moja strona”) to też wątpliwość (MIX-3952).
const MAKS_SLOW_PYTANIA = 20;

/** Cała lista słów jako jeden wzór na pojedyncze słowo. */
const slowo = (lista: string) => new RegExp(`^(?:${lista.trim().split(/\s+/).join('|')})$`);

/** Skarga, odmowa, praca, podziękowanie i pochwała, usterka, konto i dane osobowe, stan zlecenia. */
const WETO =
  /\b(co ze?|i co|nie|bez|rezygn\w*|wypowiad\w*|przestan\w*|reklamacj\w*|skarg\w*|zazalen\w*|oszu\w*|prac\w*|zatrudni\w*|rekrutac\w*|staz\w*|praktyk\w*|cv|etat\w*|wakat\w*|dziek\w*|thank\w*|super|fajn\w*|ladn\w*|swietn\w*|piekn\w*|brawo|zepsu\w*|popsu\w*|dziala\w*|blad|bled\w*|awari\w*|konto|konta|koncie|hasl\w*|zalog\w*|logowan\w*|dane|danych|usun\w*|skasu\w*|faktur\w*)\b/;

/** Słowa nazywające usługę firmy (albo jej cennik i kontakt): same tworzą hasło. */
const USLUGA = slowo(String.raw`
  sklep\w* e commerce ecommerce woocommerce prestashop shop online store internetow\w* landing page
  stron\w* www witryn\w* websites? web app firmow\w* corporate aplikacj\w* apk[aei] mobiln\w* chatbot\w*
  wordpress\w* seo (wy)?pozycjon\w* google\w* gogle ads adwords facebook\w* fb fejs\w* meta instagram\w*
  social media mediach spolecznosciow\w* reklam\w* kampani\w* marketing\w* logo loga logotyp\w*
  branding\w* brandbook\w* identyfikacj\w* wizualn\w* ux ui grafik\w* design\w* wizytowk\w* ulot\w*
  broszur\w* opakowan\w* druk druki analityk\w* analytics ga4 audyt\w* portfolio realizacj\w* kontakt\w*
  contact telefon telefonu email mail uslugi uslug ofert\w* ofercie cennik\w* wycen\w*
`);

/** Pytanie do firmy, pytanie o cenę albo potrzeba. */
const SYGNAL = slowo(`
  robicie zrobicie zrobcie zrobienie wypozycjonujecie tworzycie stworzycie macie oferujecie zajmujecie zajmuje
  projektujecie zaprojektujecie wykonujecie wykonacie prowadzicie wdrazacie wdrozycie wdrozenie ustawicie
  przerobicie zintegrujecie pomozecie pomozcie pokazcie skontaktowac you offer
  potrzebuje potrzebujemy chce chcemy chcialbym chcialabym szukam szukamy zalezy zamowic zamawiam poprosze
  ile kosztuje kosztuja koszt cena ceny cene bierzecie wezmiecie zaplace wyjdzie price pricing cost how
  build create need
`);

/** Słowa bez własnego tematu, dozwolone obok usługi. */
const LACZNIKI = slowo(String.raw`
  a i oraz lub albo czy to za z ze w we na do od po o u co czym sie jak jaki jaka jakie jakis jakies sa
  jest mi nam mnie wy was wam wami wasz wasza wasze waszej moja moje moj mojej swojej nasza naszej nowa
  nowy nowe nowej stara stare starej mala maly malej prosta prostej tez takze jeszcze prosze dzien dobry
  czesc hej witam moze mozecie byc wyzej miesiecznie utrzymanie trwa calosc okolo orientacyjnie mniej
  wiecej srednio dokladnie nowego prowadzenie firma firmy firme agencja produkty numer android androida ios allegro baselinker
  rzeszow\w* krakow\w* warszaw\w* podkarpaci\w* polsce dla pod is an the for of and your it much what do
  can my small business company companies
`);

/** Dozwolone tylko razem z sygnałem; „gdzie” tylko o kontakt, „kto” tylko o firmę. */
const Z_SYGNALEM = slowo('interfejs interfejsu biuro gdzie kto');

const znane = (s: string) => [USLUGA, SYGNAL, LACZNIKI, Z_SYGNALEM].some((w) => w.test(s));

/**
 * „moja strona” to zwykle sprawa obecnego klienta: karta tylko przy prośbie o przyszłą pracę.
 * Samo „pomóżcie z…” i „szukam…” nią nie są (MIX-3967).
 */
const MOJE = slowo('moj moja moje mojej swojej nasza naszej my');
const PROSBA = slowo(`
  potrzebuje potrzebujemy chce chcemy chcialbym chcialabym zalezy zamowic zamawiam
  poprosze zrobicie zrobcie stworzycie zaprojektujecie wykonacie wdrozycie ustawicie przerobicie
  zintegrujecie wypozycjonowac wypozycjonujecie
`);

/**
 * „szukamy pozycjonowania naszej strony” to pytanie o usługę SEO: strona jest tylko jej przedmiotem,
 * więc ten przedmiot wypada ze zdania (inne słowa o stronie zostają). Lista zamknięta.
 */
const SEO_NASZEJ_STRONY =
  /\b((?:szukam|szukamy|pomozecie|pomozcie)(?: mi| nam)?(?: z)? (?:pozycjonowani(?:a|em)|seo)) (?:mojej|naszej|swojej) (?:strony|witryny)(?: internetowej| www)?\b/;

/** Końcówki przymiotnika w dopełniaczu („prawnej”, „obcych”); skarga „padła”, „okropna” ich nie ma. */
const PRZYMIOTNIK_PO_DLA = /(ej|ego|ych|ich)$/;

/** Rzeczowniki, które jako drugie słowo po „dla” nazywają branżę („salonu urody”). Lista zamknięta. */
const BRANZA_PO_DLA = slowo('urody masazu paznokci tatuazu rehabilitacji nieruchomosci sprzatania');

/** Słowa, które mogą stać między „dla” a „firmy” („dla mojej małej firmy budowlanej”). */
const PRZED_FIRMY = slowo('mojej naszej waszej swojej nowej malej');

/** Usuwa doprecyzowanie, które może być dowolne: „dla fryzjera”, „sklep internetowy z ubraniami”. */
function bezDoprecyzowan(slowaPytania: string[]): string[] {
  const sygnal = slowaPytania.some((s) => SYGNAL.test(s));
  const wynik: string[] = [];
  let poDla = false;
  for (let i = 0; i < slowaPytania.length; i++) {
    const s = slowaPytania[i]!;
    const przed = wynik.at(-1) ?? '';
    wynik.push(s);
    let maks = 0;
    // „sklep dla psa” bez prośby to raczej szukanie sklepu niż zamówienie.
    if (s === 'dla' && (sygnal || !przed.startsWith('sklep'))) maks = 2;
    else if (s === 'z' && /^(internetow|online)/.test(przed)) maks = 1;
    const dalej = slowaPytania.slice(i + 1, i + 2 + maks);
    const znaneOd = dalej.findIndex(znane);
    const wolne = znaneOd < 0 ? dalej : dalej.slice(0, znaneOd);
    // Dwa wolne słowa tylko jako określenie z przymiotnikiem albo nazwą branży; inaczej zostają
    // i odbierają kartę.
    const okreslenie =
      wolne.some((w) => PRZYMIOTNIK_PO_DLA.test(w)) || BRANZA_PO_DLA.test(wolne[1] ?? '');
    if (wolne.length <= maks && (wolne.length < 2 || okreslenie)) i += wolne.length;
    // „dla firmy budowlanej”: „firmy” jest znane, więc przymiotnik po nim liczy się osobno.
    const nastepne = slowaPytania[i + 1] ?? '';
    if (poDla && s === 'firmy' && !znane(nastepne) && nastepne.endsWith('ej')) i += 1;
    poDla = maks === 2 || (poDla && PRZED_FIRMY.test(s));
  }
  return wynik;
}

const NIE_USLUGI = ['/contact/', '/o-nas/', '/portfolio/'];
const OGOLNE_CENOWE = ['/offers/', '/wycena/'];

/** Strony, których karty należą się pytaniu gościa o ofertę; [] = to nie jest jasne pytanie o nią. */
export function stronyPytania(tekst: string): string[] {
  if (tekst.length > MAKS_ZNAKOW) return [];
  const zdanie = normalizuj(tekst);
  if (zdanie.split(' ').length > MAKS_SLOW_PYTANIA || WETO.test(zdanie)) return [];
  const t = zdanie.replace(SEO_NASZEJ_STRONY, '$1');
  const reszta = bezDoprecyzowan(t.split(' '));
  if (!reszta.every(znane)) return [];
  // „dla mojej firmy”, „for my company” to określenie, nie sprawa o własnej stronie.
  const wlasne = reszta.some(
    (s, i) => MOJE.test(s) && reszta[i - 1] !== 'dla' && reszta[i - 1] !== 'for',
  );
  if (wlasne && !reszta.some((s) => PROSBA.test(s))) return [];
  if (!reszta.some((s) => SYGNAL.test(s)) && reszta.some((s) => Z_SYGNALEM.test(s))) return [];
  const strony = tematy(t);
  if (reszta.includes('gdzie') && !strony.every((s) => s === '/contact/')) return [];
  if (reszta.includes('kto') && !strony.every((s) => s === '/o-nas/')) return [];
  // Cena musi dotyczyć usługi: „ile kosztuje telefon” i „ile kosztuje koszt” nic nie dają.
  if (CENA.test(t) && !strony.some((s) => !NIE_USLUGI.includes(s) && !OGOLNE_CENOWE.includes(s))) {
    if (strony.some((s) => NIE_USLUGI.includes(s))) return [];
    if (reszta.filter((s) => /^(koszt|cen|wycen)/.test(s)).length > 1) return [];
  }
  return strony.slice(0, MAKS_KART_OFERTY);
}

/**
 * Dopisuje do wyniku narzędzia, ile kart gość już widzi (MIX-3967) i jakie to strony (MIX-4471), żeby
 * model nie proponował ich pokazania. Wynik inny niż obiekt JSON albo brak kart: bez zmian.
 */
export function zInfoOKartach<T>(
  dlaModelu: T,
  liczbaKart: number,
  tytuly: readonly string[] = [],
): T {
  if (liczbaKart < 1) return dlaModelu;
  let dane: unknown = dlaModelu;
  if (typeof dlaModelu === 'string') {
    try {
      dane = JSON.parse(dlaModelu);
    } catch {
      return dlaModelu;
    }
  }
  if (typeof dane !== 'object' || dane === null || Array.isArray(dane)) return dlaModelu;
  const zKartami = {
    gosc_widzi_karty: liczbaKart,
    ...(tytuly.length > 0 ? { karty_na_ekranie: tytuly } : {}),
    ...dane,
  };
  return (typeof dlaModelu === 'string' ? JSON.stringify(zKartami) : zKartami) as T;
}

const slowa = utworzWiedzeStatyczna(DOKUMENTY_WIEDZY);

/** Najpierw strony z tematów, potem reszta dopasowana po słowach (bez słów pustych). */
export const wiedzaOferty: ZrodloWiedzy = {
  async szukaj(zapytanie, o) {
    const limit = o?.limit ?? MAKS_KART_OFERTY;
    const zTematow: WynikWiedzy[] = tematy(zapytanie).flatMap((id) =>
      DOKUMENTY_WIEDZY.filter((d) => d.id === id).map((d) => ({
        fragmentId: d.id,
        dokumentId: d.id,
        url: d.url,
        tytul: d.tytul,
        tresc: d.tresc,
        wynik: 100,
      })),
    );
    const zeSlow = await slowa.szukaj(bezPustych(normalizuj(zapytanie)), { limit });
    const byly = new Set(zTematow.map((w) => w.dokumentId));
    return [...zTematow, ...zeSlow.filter((w) => !byly.has(w.dokumentId))].slice(0, limit);
  },
};
