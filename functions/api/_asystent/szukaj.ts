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
  [/\b(aplikacj\w*|web app)\b/, 'web-development/custom-app'],
  [/\b(google ?ads|adwords|(reklam|kampani)\w*( \w+){0,2} google)\b/, 'marketing/google-ads'],
  [
    /\b((meta|facebook|fb) ?ads|(reklam|kampani)\w*( \w+){0,2} (facebook|instagram|fb|meta)\w*|social media|mediach? spolecznosciow\w*)\b/,
    'marketing/meta-ads',
  ],
  [/\b(seo|pozycjonow\w*)\b/, 'marketing/seo'],
  [/\b(analityk\w*|analytics|ga4)\b/, 'marketing/analytics'],
  [
    /\b(logo|loga|logotyp\w*|branding\w*|brandbook\w*|identyfikacj\w* wizualn\w*)\b/,
    'design/branding',
  ],
  [/\b(ux|ui|interfejs\w*)\b/, 'design/ui-ux'],
  [/\b(wizytowk\w*|ulot\w*|broszur\w*|opakowan\w*|druk\w*)\b/, 'design/print'],
  [/\baudyt\w* wizualn\w*/, 'design/visual-audit'],
  [/\b(portfolio|realizacj\w*)\b/, 'portfolio'],
  [/\b(kontakt\w*|skontaktow\w*|telefon\w*|e ?mail\w*|zadzwoni\w*|contact)\b/, 'contact'],
  [/\b(o was|o firmie|kim jestescie|zespol\w*)\b/, 'o-nas'],
];
/** Ogólniejsze działy: tylko gdy żaden konkretny temat z ich zakresu nie padł. */
const DZIALY: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(reklam\w*|kampani\w*|marketing\w*)\b/, 'marketing'],
  [/\b(grafik\w*|design\w*)\b/, 'design'],
];
const STRONA_WWW = /\b(stron\w*|www|witryn\w*|website)\b/;
const CENA =
  /\b(cen|cena|ceny|cene|cennik\w*|koszt\w*|wycen\w*|price\w*|pricing|cost\w*|how much|ile (za|wezmiecie|bierzecie|place|zaplace))\b/;
const OFERTA =
  /\b(ofert\w*|uslug\w*|services|co (wy )?(wlasciwie )?(robicie|oferujecie)(?! (z|ze|gdy|kiedy|jesli|po)\b)|czym (sie )?(wlasciwie )?zajmuj(ecie|e( (wasza )?(firma|agencja))?$)|what do you do)\b/;
const GLOWNE = ['offers', 'web-development', 'marketing', 'design'];

/** Słowa, które nic nie mówią o temacie. */
const PUSTE = new Set(
  (
    'a i o u w z ze na do od po za to te ta ten czy jak jaka jaki jakie jest sa sie dla nie tak oraz lub albo ' +
    'przy pod nad bez co kto gdzie kiedy ile mam moge mnie mi nam was wam wy u nas wasz wasza wasze waszej ' +
    'macie robicie oferujecie mozecie bedzie by byc tez takze jeszcze prosze dzien dobry czesc hej ' +
    'orientacyjnie mniej wiecej srednio taki takie calosc usluga uslugi oferta ofercie pan pani panstwo ' +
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

/** Słowa, po których widać, że gość pyta o usługę, a nie tylko używa słowa z oferty. */
const O_USLUGE =
  /\b(rob\w*|zrob\w*|tworz\w*|stworz\w*|wykon\w*|projekt\w*|zaprojekt\w*|wdraz\w*|wdroz\w*|prowadz\w*|zajmuj\w*|ofert\w*|oferuj\w*|uslug\w*|pomoz\w*|pomag\w*|potrzeb\w*|chce\w*|chcia\w*|szukam\w*|zamowi\w*|macie|internetow\w*|cen\w*|cennik\w*|koszt\w*|wycen\w*|kontakt\w*|skontaktow\w*|do you|services|price\w*|cost\w*|how much|what do you)\b/;
/** Tak krótki tekst z tematem to samo hasło („pozycjonowanie”, „reklama w Google”). */
const MAKS_SLOW_HASLA = 3;

/** Strony, których karty należą się pytaniu gościa o ofertę; [] = to nie jest takie pytanie. */
export function stronyPytania(tekst: string): string[] {
  const t = normalizuj(tekst);
  if (t.split(' ').length > MAKS_SLOW_HASLA && !O_USLUGE.test(t)) return [];
  return tematy(tekst).slice(0, MAKS_KART_OFERTY);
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
