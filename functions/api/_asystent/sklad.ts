// MIX-3274: skład czatu strony z rdzenia asystent-rdzen. Kolejność w turze: limity -> wejście ->
// strażnicy (z Prompt Shields) -> ocena kryzysu -> model -> SSE. Do logów idą wyłącznie nazwy, kody i liczby.
// Bez handlerów → nie tworzy trasy.
import {
  AKCJA_TURNSTILE,
  AKCJA_TURNSTILE_ZGLOSZENIA,
  BladModelu,
  Dziennik,
  NAZWY_MODULOW,
  MAX_KART,
  TTL_ROZMOWY_S,
  URL_TURNSTILE,
  filtrujKarty,
  instrukcjaJezyka,
  kosztUsd,
  modelZNarzedziami,
  narzedzieFormularza,
  uruchomZUstawien,
  utworzAzure,
  utworzLimity,
  utworzNarzedzieSzukaj,
  utworzObsluge,
  utworzOcene,
  utworzPrzekazanie,
  utworzRejestr,
  utworzStraze,
  utworzTarcze,
  utworzWejscie,
  type Karta,
  type NazwaModulu,
  type Narzedzie,
  type UstawieniaKlienta,
  type Wiadomosc,
  type WynikWiedzy,
  type ZadanieObslugi,
  type ZdarzenieModelu,
  type Zgloszenie,
  type ZrodloWiedzy,
} from 'asystent-rdzen';
import { purgeCounters, hmacSecret } from '../_shared/gateCounter';
import {
  TURNSTILE_TEST_HOSTNAME,
  markTestMode,
  testModeRefusal,
  turnstileMode,
} from '../_shared/turnstileMode';
import { utworzKosztD1 } from './licznikKosztuD1';
import { utworzLicznikD1, type LicznikAtomowy, type LicznikZbiorczy } from './licznikD1';
import { utworzPoliczWidelki } from './policzWidelki';
import { narzedzieArtykulow, narzedzieRealizacji, STRONA_PRODUKCYJNA, type Strona } from './tresci';
import { HOSTY_PREVIEW, wygladDlaHosta } from './ustawieniaPubliczne';
import { kluczTarczy, tarczaZLimitem } from './tarczaCzatu';
import USTAWIENIA, { ODPOWIEDZI_KRYZYS, REGULA_KRYZYSU } from './ustawienia';
import { MAKS_TOKENOW_OCENY, ocenKryzys, odpowiedzOceny } from './ocenaKryzysu';
import { MAKS_KART_OFERTY, stronyPytania, wiedzaOferty, zInfoOKartach } from './szukaj';
import { DOKUMENTY_WIEDZY } from './wiedza';
import { bezDopiskow } from './dopiski';
import { wstawkaOferty } from './wstawka';
import { zapiszZgloszenie, type SrodowiskoZgloszenia } from './zapiszZgloszenie';

export interface SrodowiskoAsystenta extends SrodowiskoZgloszenia {
  /** Przełącznik: tylko dokładnie "1" włącza czat. */
  ASYSTENT_WLACZONY?: string;
  /** Podpis tokenu sesji i HMAC kluczy licznika, co najmniej 32 znaki. */
  ASYSTENT_SEKRET?: string;
  AZURE_OPENAI_KEY?: string;
  AZURE_OPENAI_ENDPOINT?: string;
  AZURE_OPENAI_DEPLOYMENT?: string;
  /** Bez niego tarcza bierze AZURE_OPENAI_KEY, tylko gdy oba adresy to to samo konto Azure. */
  AZURE_CONTENT_SAFETY_KEY?: string;
  AZURE_CONTENT_SAFETY_ENDPOINT?: string;
  CACHE?: KVNamespace;
  /** Pliki statyczne tego samego wdrożenia (Pages); z nich sitemap.xml dla narzędzi treści. */
  ASSETS?: { fetch(wejscie: string): Promise<Response> };
}

export const WERSJA_API_AZURE = '2025-04-01-preview';
export const BAZA = '/api/asystent';
const TRASY = ['start', 'czat', 'zgloszenie', 'ocena'].map((t) => `${BAZA}/${t}`);
const TEKSTY = [
  'TURNSTILE_SECRET',
  'AZURE_OPENAI_KEY',
  'AZURE_OPENAI_ENDPOINT',
  'AZURE_OPENAI_DEPLOYMENT',
  'AZURE_CONTENT_SAFETY_KEY',
  'AZURE_CONTENT_SAFETY_ENDPOINT',
] as const;
const TTL_ZAPISU_S = 86400;
const TTL_OCENY_W_KV_S = 90 * 86400;

/** Narzędzia treści strony: idą razem z modułem szukaj_w_ofercie (rdzeń ma stałą listę modułów). */
export const NARZEDZIA_TRESCI = ['pokaz_realizacje', 'pokaz_artykuly'] as const;
type NazwaNarzedzia = NazwaModulu | (typeof NARZEDZIA_TRESCI)[number];

export type Fabryki = Partial<
  Record<
    NazwaNarzedzia,
    (
      env: SrodowiskoAsystenta,
      strona?: Strona,
      wiadomosci?: readonly Wiadomosc[],
    ) => Narzedzie<unknown, unknown> | Promise<Narzedzie<unknown, unknown>>
  >
>;

export { MAKS_KART_OFERTY };
const NAGLOWEK_OFERTY = 'Usługi';
const OPIS_SZUKANIA =
  ' Gość dostaje karty znalezionych stron. Wołaj przy każdym pytaniu o usługi, ich ceny lub kontakt, także powtórzonym i uzupełniającym: bez wywołania nie zobaczy strony. Karty widać od razu przy odpowiedzi: nie proponuj ich pokazania.';

/** Karty stron o podanych id: po jednej na stronę, bez powtórek. */
function kartyOferty(strony: string[], adres: string): Karta[] {
  const karty: Karta[] = [];
  for (const id of new Set(strony)) {
    const d = DOKUMENTY_WIEDZY.find((x) => x.id === id);
    if (d) karty.push({ tytul: d.tytul, opis: d.tresc, url: adres + d.id, przycisk: 'Zobacz' });
  }
  return karty.slice(0, MAKS_KART_OFERTY);
}

/** Jedno wyszukanie w `zrodlo`: wynik dla modelu (kształt z rdzenia) i karty znalezionych stron. */
async function szukajOferte(zrodlo: ZrodloWiedzy, argumenty: string, adres: string) {
  let trafienia: WynikWiedzy[] = [];
  const szukaj = utworzNarzedzieSzukaj({
    szukaj: async (z, o) => (trafienia = await zrodlo.szukaj(z, o)),
  });
  const dlaModelu = await szukaj.wykonaj(argumenty);
  const karty = kartyOferty(
    trafienia.map((t) => t.dokumentId),
    adres,
  );
  return {
    dlaModelu: zInfoOKartach(
      dlaModelu,
      karty.length,
      karty.map((k) => k.tytul),
    ),
    karty,
  };
}

/** Źródło z gotową listą: dokładnie strony tych kart, w ich kolejności, bez względu na zapytanie. */
function zrodloKart(karty: readonly Karta[], adres: string): ZrodloWiedzy {
  return {
    szukaj: async () =>
      karty.flatMap((k) =>
        DOKUMENTY_WIEDZY.filter((d) => adres + d.id === k.url).map((d) => ({
          fragmentId: d.id,
          dokumentId: d.id,
          url: d.url,
          tytul: d.tytul,
          tresc: d.tresc,
          wynik: 100,
        })),
      ),
  };
}

type Koniec = { type: 'koniec'; powod: string | null };

/**
 * MIX-3921 K1: tura bez kart i bez formularza dostaje przed końcem karty z `dodatkowe`, więc pytanie
 * o ofertę ma stronę także wtedy, gdy model nie wywołał narzędzia. Po strażniku, filtrze albo pustej
 * odpowiedzi: nic.
 */
export async function* zKartamiOferty(
  zrodlo: AsyncIterable<ZdarzenieModelu>,
  dodatkowe: () => Karta[],
): AsyncGenerator<ZdarzenieModelu> {
  let byly = false;
  let tekst = false;
  for await (const z of zrodlo) {
    if (z.type === 'karty' || z.type === 'formularz') byly = true;
    if (z.type === 'tekst' && z.delta.trim() !== '') tekst = true;
    const powod = z.type === 'koniec' ? ((z as Koniec).powod ?? '') : null;
    if (
      powod !== null &&
      !byly &&
      tekst &&
      !powod.startsWith('straz:') &&
      powod !== 'content_filter'
    ) {
      const karty = dodatkowe();
      if (karty.length > 0) yield { type: 'karty', karty };
    }
    yield z;
  }
}

/**
 * MIX-4471: tekst czeka do pierwszego innego zdarzenia albo końca i wychodzi bez dopisków z końca.
 * Bez dopisku idą te same delty. Bez zmian zostaje też tekst urwany (błąd źródła, filtr treści) i tekst
 * ze znacznikiem kontrolnym, bo o nim decyduje strażnik wyjścia, który jest dalej. Po przerwaniu przez
 * gościa tekst już nie wychodzi.
 */
export async function* zBezDopiskow(
  zrodlo: AsyncIterable<ZdarzenieModelu>,
  pytanie: string,
  signal?: AbortSignal,
  znacznik?: string,
): AsyncGenerator<ZdarzenieModelu> {
  let delty: string[] = [];
  function* oddaj(caly: boolean): Generator<ZdarzenieModelu> {
    const zebrane = delty;
    delty = [];
    const tekst = zebrane.join('');
    const czysc = caly && !(znacznik && tekst.includes(znacznik));
    let zostalo = czysc ? bezDopiskow(tekst, pytanie).length : tekst.length;
    const przyciety = zostalo < tekst.length;
    for (const delta of zebrane) {
      if (signal?.aborted || (przyciety && zostalo <= 0)) return;
      yield { type: 'tekst', delta: przyciety ? delta.slice(0, zostalo) : delta };
      zostalo -= delta.length;
    }
  }
  try {
    for await (const z of zrodlo) {
      if (z.type === 'tekst') {
        delty.push(z.delta);
        continue;
      }
      yield* oddaj(!(z.type === 'koniec' && z.powod === 'content_filter'));
      yield z;
    }
    yield* oddaj(true);
  } catch (e) {
    yield* oddaj(false);
    throw e;
  }
}

export const FABRYKI: Fabryki = {
  szukaj_w_ofercie: (_env, strona = STRONA_PRODUKCYJNA) => {
    const { definicja } = utworzNarzedzieSzukaj(wiedzaOferty);
    return {
      definicja: { ...definicja, description: definicja.description + OPIS_SZUKANIA },
      waliduj: (a) => JSON.stringify(a),
      wykonaj: async (json) => ({
        ...(await szukajOferte(wiedzaOferty, String(json), strona.adres)),
        naglowek: NAGLOWEK_OFERTY,
      }),
    };
  },
  pokaz_realizacje: (_env, strona = STRONA_PRODUKCYJNA) => narzedzieRealizacji(strona),
  pokaz_artykuly: (_env, strona = STRONA_PRODUKCYJNA) => narzedzieArtykulow(strona),
  policz_widelki: (env, _strona, wiadomosci) => utworzPoliczWidelki({ db: env.DB, wiadomosci }),
  pokaz_formularz: () => narzedzieFormularza(),
};

/** Nazwy brakujących sekretów i wiązań (bez wartości). */
export function braki(env: SrodowiskoAsystenta): string[] {
  const lista: string[] = TEKSTY.filter((n) => {
    const v: unknown = n === 'AZURE_CONTENT_SAFETY_KEY' ? kluczTarczy(env) : env[n];
    return typeof v !== 'string' || v.trim() === '';
  });
  if (hmacSecret(env.ASYSTENT_SEKRET) === null) lista.push('ASYSTENT_SEKRET');
  if (!env.DB) lista.push('DB');
  if (!env.CACHE) lista.push('CACHE');
  return lista;
}

function odmowa(status: number, blad: string, komunikat: string): Response {
  return new Response(JSON.stringify({ blad, komunikat }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

const KOMUNIKAT_NIEDOSTEPNY =
  'Asystent jest chwilowo niedostępny. Spróbuj później albo napisz do nas przez formularz.';
const niedostepny = () => odmowa(503, 'blad', KOMUNIKAT_NIEDOSTEPNY);

/**
 * Tylko tryb testowy Turnstile (sekret testowy na hoście Preview z turnstileMode): siteverify zwraca stałe
 * `example.com` bez naszej akcji, więc tę jedną odpowiedź przepisujemy na host żądania i oczekiwaną akcję.
 * Odmowa, inny host i każdy inny adres przechodzą bez zmian. Przy prawdziwym sekrecie tej funkcji nie ma.
 */
function fetchTestowy(host: string, akcja: string): typeof fetch {
  return (async (wejscie: RequestInfo | URL, init?: RequestInit) => {
    const odp = await fetch(wejscie, init);
    if (String(wejscie) !== URL_TURNSTILE || odp.status !== 200) return odp;
    const d = (await odp.json()) as Record<string, unknown> | null;
    const testowa = d?.success === true && d.hostname === TURNSTILE_TEST_HOSTNAME;
    return new Response(JSON.stringify(testowa ? { ...d, hostname: host, action: akcja } : d));
  }) as typeof fetch;
}

/** Pole ramki od dostawcy; w tekście modelu cudzysłowy są poprzedzone `\`, więc tekst nie pasuje. */
const RAMKA_UCIECIA = /"finish_reason"\s*:\s*"content_filter"/;

/**
 * Strumień zerwany po ucięciu za przemoc rdzeń zgłasza jak każdy inny (`strumien`), bez kategorii,
 * więc ramkę ucięcia widać tylko w bajtach odpowiedzi. Odpowiedź przechodzi bez zmian.
 */
function fetchZPodgladem(poUcieciu: () => void): typeof fetch {
  return (async (wejscie: RequestInfo | URL, init?: RequestInit) => {
    const odp = await fetch(wejscie, init);
    if (!odp.ok || !odp.body) return odp;
    const zrodlo = odp.body.getReader();
    const dekoder = new TextDecoder();
    let ogon = '';
    const cialo = new ReadableStream<Uint8Array>({
      async pull(c) {
        const { done, value } = await zrodlo.read();
        if (done) return c.close();
        ogon += dekoder.decode(value, { stream: true });
        if (RAMKA_UCIECIA.test(ogon)) poUcieciu();
        // Ramka może przyjść w dwóch kawałkach.
        ogon = ogon.slice(-100);
        c.enqueue(value);
      },
      cancel: (powod) => zrodlo.cancel(powod),
    });
    return new Response(cialo, { status: odp.status, headers: odp.headers });
  }) as typeof fetch;
}

async function skrot(czesci: unknown[]): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(czesci)));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Jeden lead na treść zgłoszenia w rozmowie przez dobę, także gdy zapis trwa dłużej niż limit rdzenia (10 s)
 * albo jego okno powtórki (600 s): o drugim wywołaniu `zapisz` decyduje własny licznik w D1.
 */
export function zapisRaz(
  licznik: LicznikAtomowy,
  zapisz: (z: Zgloszenie) => Promise<boolean>,
  waitUntil: (p: Promise<unknown>) => void,
): (z: Zgloszenie) => Promise<{ ok: boolean }> {
  return async (z) => {
    const klucz = `zapis:${await skrot([z.rozmowa, z.email, z.streszczenie, z.imie, z.telefon])}`;
    const porazki = await licznik.odczytaj(`${klucz}:porazki`);
    if ((await licznik.zwieksz(`${klucz}:proba:${porazki}`, TTL_ZAPISU_S)) !== 1) {
      return { ok: (await licznik.odczytaj(`${klucz}:ok`)) >= 1 };
    }
    const praca = (async () => {
      let ok = false;
      try {
        ok = await zapisz(z);
      } catch {
        ok = false;
      }
      await licznik.zwieksz(`${klucz}:${ok ? 'ok' : 'porazki'}`, TTL_ZAPISU_S).catch(() => {
        console.error('[asystent] zgloszenie: znacznik niezapisany');
      });
      return { ok };
    })();
    // Zapis kończy się także po tym, jak rdzeń przestał czekać.
    waitUntil(praca);
    return praca;
  };
}

const kluczSprawdzonej = async (rozmowa: string, tresc: string) =>
  `przeszla:${await skrot([rozmowa, tresc])}`;
const kluczOdrzuconej = async (rozmowa: string, tresc: string) =>
  `odrzucona:${await skrot([rozmowa, tresc])}`;
const kluczUcietej = async (rozmowa: string, tresc: string) =>
  `ucieta:${await skrot([rozmowa, tresc])}`;
const kluczPary = async (rozmowa: string, tresc: string, odpowiedz: string) =>
  `para:${await skrot([rozmowa, tresc, odpowiedz])}`;
const kluczNie = async (rozmowa: string, tresc: string) => `nie:${await skrot([rozmowa, tresc])}`;

/**
 * Odmowę dostawcy widać tu PONIŻEJ strażnika wyjścia: HTTP 400, błąd filtra albo odpowiedź ucięta przez
 * filtr (warunki jak w strażniku rdzenia). Drugi znacznik jest zapisany, zanim strażnik dostanie tę
 * informację, czyli przed pierwszym znakiem komunikatu pomocy: gość, który zamknie czat, już go nie
 * cofnie. Zwykłe zdarzenia i błędy przechodzą bez czekania.
 *
 * `oznaczUcieta`: odpowiedź ucięta za inną kategorię albo zerwana w strumieniu (rdzeń nie mówi wtedy,
 * czy to był filtr) nie jest odmową wiadomości, ale sama nie wraca do modelu.
 *
 * `oznaczInna`: odpowiedź ucięta przez filtr za inną kategorię (dostawca ją nazwał).
 */
export async function* zOznaczeniemOdrzuconej(
  zrodlo: AsyncIterable<ZdarzenieModelu>,
  oznacz: () => Promise<unknown>,
  oznaczUcieta: () => Promise<unknown> = async () => undefined,
  oznaczInna: () => Promise<unknown> = oznaczUcieta,
): AsyncGenerator<ZdarzenieModelu> {
  try {
    for await (const z of zrodlo) {
      if (z.type === 'koniec' && z.powod === 'content_filter') {
        await (z.filtr === 'inna' ? oznaczInna() : oznacz());
      }
      yield z;
    }
  } catch (e) {
    if (e instanceof BladModelu) {
      if (e.status === 400 || e.kod === 'filtr_samookaleczenie' || e.kod === 'filtr_nieznany') {
        await oznacz();
      } else if (e.kod === 'strumien') {
        await oznaczUcieta();
      }
    }
    throw e;
  }
}

/**
 * MIX-4145: po zwykle zakończonej turze (nie `straz:*`, nie filtr, nie błąd, nie rozłączenie) `oznacz`
 * dostaje całą odpowiedź, taką jaką rdzeń zapisze w historii, przed zdarzeniem końca.
 *
 * MIX-4161: koniec nie czeka na zapis znacznika (`oznacz` w czacie nie czeka, zapis trzyma `waitUntil`). Następna
 * wiadomość może więc przyjść przed znacznikiem; brak znacznika może tylko usunąć z historii więcej.
 */
export async function* zeZnacznikiemPary(
  zrodlo: AsyncIterable<ZdarzenieModelu>,
  signal: AbortSignal | undefined,
  oznacz: (odpowiedz: string) => Promise<unknown>,
): AsyncGenerator<ZdarzenieModelu> {
  let odpowiedz = '';
  for await (const z of zrodlo) {
    if (z.type === 'tekst') odpowiedz += z.delta;
    if (z.type === 'koniec' && !signal?.aborted) {
      const powod = (z as Koniec).powod ?? '';
      if (!powod.startsWith('straz:') && powod !== 'content_filter') await oznacz(odpowiedz);
    }
    yield z;
  }
}

/** Stałe teksty z ustawień i kodu: nie cytują gościa, więc mogą zostać po wiadomości, która wypada. */
function stalePodpowiedzi(u: UstawieniaKlienta): Set<string> {
  const { reguly, odpowiedzAtak, odpowiedzWyciek } = u.straze;
  const kryzys = reguly.filter((r) => r.rodzaj === 'kryzys').map((r) => r.odpowiedz);
  return new Set(
    [
      // Po odmowie dostawcy strażnik skleja wszystkie różne teksty kryzysowe.
      [...new Set(kryzys)].join('\n\n'),
      ...reguly.map((r) => r.odpowiedz),
      odpowiedzAtak,
      odpowiedzWyciek,
      KOMUNIKAT_NIEDOSTEPNY,
    ].filter((t) => t !== undefined),
  );
}

/**
 * Rdzeń zapisuje wiadomość w historii PRZED strażnikiem, więc allowlista: z wcześniejszych wiadomości
 * użytkownika do modelu idą tylko te, które mają znacznik „przeszła strażnika” dla tej rozmowy i nie
 * mają znacznika „odrzucona przez dostawcę”. Brak pierwszego albo błąd odczytu = wiadomość wypada, a z
 * nią odpowiedź asystenta po niej (niedokończona może ją cytować), chyba że to stały tekst albo para
 * (wiadomość, odpowiedź) ma znacznik zwykle zakończonej tury. Odpowiedź ucięta przez filtr wypada bez
 * wiadomości. Ostatnia (bieżąca) właśnie przeszła.
 *
 * MIX-4145: wszystkie znaczniki jednym `db.batch()`. `nieprzyjete` = wiadomości, które idą do modelu,
 * a nigdy nie dostały zwykłej odpowiedzi (np. gość wyszedł przed odmową albo odpowiedź się urwała).
 * Słowa raz już przyjęte w tej rozmowie tam nie trafiają, bo znacznik dotyczy treści.
 * Przy odmowie i przy odpowiedzi uciętej za inną kategorię (np. przemoc) wypadają wszystkie, bo każda
 * z nich może być przyczyną i ucinać następne.
 *
 * MIX-4193, decyzja: niewinna wiadomość (przerwana przez gościa, błąd 500) też wtedy wypada. W chwili
 * ucięcia nie widać, która wiadomość je powoduje, a zostawiona przyczyna psułaby każdą następną turę.
 * Późniejsza zwykła tura nie dowodzi niewinności: filtr ocenia odpowiedź, a ta za każdym razem jest inna.
 *
 * `wczesniejszeNie`: każda wcześniejsza wiadomość użytkownika (także ta, która wypada) ma znacznik
 * oceny „NIE”; błąd odczytu = false.
 */
async function historiaDlaModelu(
  licznik: LicznikZbiorczy,
  rozmowa: string,
  messages: Wiadomosc[],
  stale: Set<string>,
): Promise<{
  messages: Wiadomosc[];
  nieprzyjete: string[];
  wczesniejszeNie: boolean;
}> {
  const wczesniejsze = messages.flatMap((m, i) => {
    if (m.role !== 'user' || i === messages.length - 1) return [];
    const po = messages[i + 1];
    return [{ i, tresc: m.content, odpowiedz: po?.role === 'assistant' ? (po.content ?? '') : '' }];
  });
  let znaczniki: number[] | null = null;
  if (wczesniejsze.length > 0) {
    try {
      const klucze = await Promise.all(
        wczesniejsze.map(({ tresc, odpowiedz }) =>
          Promise.all([
            kluczSprawdzonej(rozmowa, tresc),
            kluczOdrzuconej(rozmowa, tresc),
            kluczUcietej(rozmowa, tresc),
            kluczPary(rozmowa, tresc, odpowiedz),
            kluczNie(rozmowa, tresc),
          ]),
        ),
      );
      znaczniki = await licznik.odczytajWiele(klucze.flat());
    } catch {
      console.error('[asystent] znacznik wiadomości: nieodczytany');
    }
  }
  const stany = new Map(
    wczesniejsze.map((w, n) => {
      const [przeszla, odrzucona, ucieta, para, nie] = znaczniki?.slice(n * 5, n * 5 + 5) ?? [];
      const zostaje = (przeszla ?? 0) >= 1 && odrzucona === 0;
      const stan = { zostaje, ucieta: (ucieta ?? 0) >= 1, para: (para ?? 0) >= 1 };
      return [w.i, { ...stan, nie: (nie ?? 0) >= 1 }];
    }),
  );
  const przyjete = new Set(wczesniejsze.filter((w) => stany.get(w.i)!.para).map((w) => w.tresc));
  const nieprzyjete = wczesniejsze.filter((w) => stany.get(w.i)!.zostaje && !przyjete.has(w.tresc));
  let poprzednia: number | null = null;
  return {
    nieprzyjete: nieprzyjete.map((w) => w.tresc),
    wczesniejszeNie: wczesniejsze.every((w) => stany.get(w.i)!.nie),
    messages: messages.filter((m, i) => {
      if (m.role === 'user') {
        poprzednia = i;
        return stany.get(i)?.zostaje ?? true;
      }
      const stan = poprzednia === null ? undefined : stany.get(poprzednia);
      if (m.role !== 'assistant' || !stan || stale.has(m.content ?? '')) return true;
      if (stan.para && i === poprzednia! + 1) return true;
      return stan.zostaje && !stan.ucieta;
    }),
  };
}

/** Tylko wiadomość systemowa; reszta promptu zostaje bajt w bajt. */
function bezRegulyKryzysu(messages: Wiadomosc[]): Wiadomosc[] {
  return messages.map((m) =>
    m.role === 'system' ? { ...m, content: m.content.replace(REGULA_KRYZYSU, '') } : m,
  );
}

/**
 * MIX-4172: po stałym komunikacie pomocy (od kodu albo przepisanym przez model) „NIE” nie zdejmuje reguły,
 * także gdy wszystkie wiadomości gościa dostały „NIE”: pomoc mógł dać sam model czatu.
 */
function byloWsparcie(messages: Wiadomosc[]): boolean {
  const komunikaty = Object.values(ODPOWIEDZI_KRYZYS);
  return messages.some(
    (m) => m.role === 'assistant' && komunikaty.some((t) => m.content?.includes(t)),
  );
}

interface Zadanie {
  request: Request;
  env: SrodowiskoAsystenta;
  waitUntil: (p: Promise<unknown>) => void;
}

/** Stała odmowa strażnika wejścia zamiast modelu czatu. */
function* odmowaStrazy(delta: string, rodzaj: string): Generator<ZdarzenieModelu> {
  yield { type: 'tekst', delta };
  // Modelu czatu nie wołano: bez tego zużycia rdzeń policzyłby górny szacunek i same zablokowane
  // wiadomości wyczerpałyby budżet dnia.
  yield {
    type: 'koniec',
    powod: `straz:${rodzaj}`,
    usage: { prompt_tokens: 1, completion_tokens: 0, total_tokens: 1 },
  };
}

function zloz(u: UstawieniaKlienta, fabryki: Fabryki, ctx: Zadanie, testowy: boolean) {
  const { env, request, waitUntil } = ctx;
  const db = env.DB;
  const moduly = NAZWY_MODULOW.filter((n) => u.moduly[n]);
  const brakNarzedzia = moduly.find((n) => !fabryki[n]);
  if (brakNarzedzia) throw new Error(`moduł bez narzędzia: ${brakNarzedzia}`);

  const host = new URL(request.url).hostname;
  const originy = testowy ? [`https://${host}`] : u.originy;
  // Karty na Preview prowadzą na Preview; poza trybem testowym lista produkcyjna bez zmian.
  const podglad = testowy && HOSTY_PREVIEW.includes(host);
  const wyglad = wygladDlaHosta(podglad ? host : '');
  const strona: Strona = {
    adres: podglad ? `https://${host}` : STRONA_PRODUKCYJNA.adres,
    plik: async (sciezka) =>
      env.ASSETS ? env.ASSETS.fetch(new URL(sciezka, request.url).href) : null,
  };
  const narzedzia: NazwaNarzedzia[] = [
    ...moduly,
    ...(u.moduly.szukaj_w_ofercie ? NARZEDZIA_TRESCI : []),
  ];
  const hostnames = testowy ? [host] : u.hostnameTurnstile;
  const sekret = env.ASYSTENT_SEKRET as string;
  const licznik = utworzLicznikD1({ db, sekret });
  const koszt = utworzKosztD1({ db, limitUsd: u.limity.kosztDziennyUsd });
  const limity = utworzLimity({
    licznik,
    licznikKosztu: koszt,
    sekretTokenu: sekret,
    sekretTurnstile: env.TURNSTILE_SECRET as string,
    dozwoloneOriginy: originy,
    hostnameTurnstile: hostnames,
    limitRozmowDziennie: u.limity.rozmowDziennie,
    limitIp: u.limity.ip,
    maxTur: u.limity.maxTur,
    fetch: testowy ? fetchTestowy(host, AKCJA_TURNSTILE) : undefined,
  });

  const azure = {
    endpoint: env.AZURE_OPENAI_ENDPOINT as string,
    deployment: env.AZURE_OPENAI_DEPLOYMENT as string,
    apiVersion: WERSJA_API_AZURE,
    apiKey: env.AZURE_OPENAI_KEY as string,
  };
  // Jedno żądanie = jedna tura, więc flaga dotyczy tylko jej.
  let uciecieWStrumieniu = false;
  const model = utworzAzure({
    ...azure,
    maxCompletionTokens: u.limity.maxDlugoscOdpowiedzi,
    fetch: fetchZPodgladem(() => (uciecieWStrumieniu = true)),
  });
  // Ocena myśli z wysiłkiem `low`: przy domyślnym `minimal` brała pytania o usługi za kryzys.
  const modelOceny = utworzAzure({
    ...azure,
    maxCompletionTokens: MAKS_TOKENOW_OCENY,
    reasoningEffort: 'low',
  });
  const tarcza = utworzTarcze({
    endpoint: env.AZURE_CONTENT_SAFETY_ENDPOINT as string,
    apiKey: kluczTarczy(env) as string,
  });
  // 'blokuj' na sztywno: z 'przepusc' błąd tarczy albo wyczerpany limit wpuszczałby do modelu.
  const straze = utworzStraze(
    { ...u.straze, przyBledzieTarczy: 'blokuj' },
    { tarcza: tarczaZLimitem(tarcza, licznik) },
  );

  const stale = stalePodpowiedzi(u);

  async function* czat(z: ZadanieObslugi): AsyncGenerator<ZdarzenieModelu> {
    const ostatnia = z.messages[z.messages.length - 1];
    const pytanie = ostatnia?.role === 'user' ? ostatnia.content : '';
    const wynik = await straze.sprawdzWejscie(pytanie);
    // Tarcza bierze za atak także prośbę o pomoc (np. litery rozdzielone spacjami), więc „atak” dostaje
    // jeszcze ocenę kryzysu. Do modelu czatu taka wiadomość nie idzie przy żadnym wyniku.
    if (wynik.blokada && wynik.rodzaj !== 'atak') {
      // Awaria albo limit tarczy to nie atak: gość widzi „chwilowo niedostępny”.
      const delta = wynik.rodzaj === 'blad_tarczy' ? KOMUNIKAT_NIEDOSTEPNY : wynik.odpowiedz;
      yield* odmowaStrazy(delta, wynik.rodzaj);
      return;
    }
    // Koszt oceny dopisuje tylko to miejsce, poza zużyciem z `koniec`: raz, także gdy tura się zerwie.
    const ocenianie = ocenKryzys(modelOceny, pytanie, z.signal);
    const zapisKosztu = ocenianie.then(async ({ usage }) => {
      if (!usage) return;
      await koszt
        .dodaj(kosztUsd(usage))
        .catch(() => console.error('[asystent] koszt oceny: zapis nieudany'));
    });
    waitUntil(zapisKosztu);
    const { werdykt } = await ocenianie;
    if (werdykt === 'kryzys') {
      // Jak przy trafieniu z listy zwrotów: bez modelu czatu, narzędzi, kart i znacznika wiadomości.
      // Pomoc idzie przed zapisem kosztu; sam zapis trzyma `waitUntil`.
      yield { type: 'tekst', delta: odpowiedzOceny(z.messages, ODPOWIEDZI_KRYZYS) };
      await zapisKosztu;
      yield {
        type: 'koniec',
        powod: 'straz:kryzys',
        usage: { prompt_tokens: 1, completion_tokens: 0, total_tokens: 1 },
      };
      return;
    }
    await zapisKosztu;
    if (wynik.blokada) {
      // Atak bez „KRYZYS”: odmowa przed historią i znacznikami.
      yield* odmowaStrazy(wynik.odpowiedz, wynik.rodzaj);
      return;
    }
    const { messages, nieprzyjete, wczesniejszeNie } = await historiaDlaModelu(
      licznik,
      z.rozmowa,
      z.messages,
      stale,
    );
    if (ostatnia?.role === 'user') {
      // Dopiero po strażniku. Niezapisany = ta wiadomość wypadnie z historii w następnych turach.
      await licznik
        .zwieksz(await kluczSprawdzonej(z.rozmowa, ostatnia.content), TTL_ROZMOWY_S)
        .catch(() => console.error('[asystent] znacznik wiadomości: niezapisany'));
    }
    // Znacznik „NIE” dopiero po odczycie historii i bez czekania. Powtórzona treść go nie dostaje, bo
    // oznaczyłby wstecz wcześniejszą wiadomość, która mogła nie mieć jasnego „NIE”.
    if (
      werdykt === 'nie' &&
      !z.signal?.aborted &&
      !z.messages.slice(0, -1).some((m) => m.role === 'user' && m.content === pytanie)
    ) {
      waitUntil(
        licznik
          .zwieksz(await kluczNie(z.rozmowa, pytanie), TTL_ROZMOWY_S)
          .catch(() => console.error('[asystent] znacznik oceny: niezapisany')),
      );
    }
    const rejestr = utworzRejestr(
      await Promise.all(
        narzedzia.filter((n) => fabryki[n]).map((n) => fabryki[n]!(env, strona, messages)),
      ),
    );
    const wolane = new Set<string>();
    const petla = modelZNarzedziami({
      model,
      rejestr,
      kontekst: undefined,
      dozwoloneDomeny: wyglad.dozwoloneDomeny,
      dozwoloneDomenyObrazow: wyglad.domenyObrazow,
      onNarzedzie: (nazwa) => {
        wolane.add(nazwa);
        z.onNarzedzie?.(nazwa);
      },
    });
    /** Znaczniki jednym zapytaniem; zapis kończy się także wtedy, gdy gość rozłączy się w jego trakcie. */
    const zapiszZnaczniki = (klucze: Promise<string>[], nazwa: string) => {
      const zapis = Promise.all(klucze)
        .then((k) => licznik.zwiekszWiele(k, TTL_ROZMOWY_S))
        .catch(() => console.error(`[asystent] znacznik ${nazwa}: niezapisany`));
      waitUntil(zapis);
      return zapis;
    };
    const tresc = ostatnia?.role === 'user' ? ostatnia.content : null;
    const oznaczOdrzucona = async () => {
      if (tresc === null) return;
      const odrzucone = [...new Set([...nieprzyjete, tresc])];
      await zapiszZnaczniki(
        odrzucone.map((t) => kluczOdrzuconej(z.rozmowa, t)),
        'odrzucenia',
      );
    };
    /** Ucięta za inną kategorię: bieżąca zostaje bez odpowiedzi, `nieprzyjete` wypadają. Jeden batch. */
    const oznaczInna = async () => {
      if (tresc === null) return;
      await zapiszZnaczniki(
        [
          kluczUcietej(z.rozmowa, tresc),
          ...[...new Set(nieprzyjete)].map((t) => kluczOdrzuconej(z.rozmowa, t)),
        ],
        'ucięcia',
      );
    };
    const oznaczZerwana = async () => {
      // Zerwana po ramce ucięcia to nadal ucięcie, także gdy gość już wyszedł.
      if (uciecieWStrumieniu) return oznaczInna();
      if (tresc === null || z.signal?.aborted) return;
      await zapiszZnaczniki([kluczUcietej(z.rozmowa, tresc)], 'ucięcia');
    };
    // MIX-4161: z.tura liczy w D1 każdą turę przyjętą przez limity; mniej wiadomości gościa w historii
    // z KV to tura, której treści i znacznika nie widać, więc reguła zostaje.
    const historiaPelna = z.tura === z.messages.filter((m) => m.role === 'user').length;
    // MIX-4550: strony i karty należne samej wiadomości gościa; z nich wstawka przed modelem i zapas
    // po turze, więc tytuły są te same.
    const strony =
      u.moduly.szukaj_w_ofercie && ostatnia?.role === 'user' ? stronyPytania(ostatnia.content) : [];
    const kartyGoscia = filtrujKarty(
      kartyOferty(strony, strona.adres),
      wyglad.dozwoloneDomeny,
      MAX_KART,
    );
    // Tylko dla modelu: nie trafia do historii, dziennika ani do cytatów narzędzi (`messages` wyżej).
    const wstawka = await wstawkaOferty(
      strony,
      kartyGoscia.map((k) => k.tytul),
      async (argumenty) => {
        const zrodlo = zrodloKart(kartyGoscia, strona.adres);
        return (await szukajOferte(zrodlo, argumenty, strona.adres)).dlaModelu;
      },
    );
    const zPetli = petla.strumien({
      // Regułę zdejmuje tylko jawne „NIE” teraz i przy każdej wcześniejszej wiadomości, w rozmowie
      // bez komunikatu pomocy i z pełną historią; przy błędzie i innej odpowiedzi prompt bez zmian.
      messages: [
        ...(werdykt === 'nie' && wczesniejszeNie && historiaPelna && !byloWsparcie(z.messages)
          ? bezRegulyKryzysu(messages)
          : messages),
        ...wstawka,
      ],
      signal: z.signal,
    });
    const { znacznikKontrolny } = u.straze as { znacznikKontrolny?: string };
    const odpowiedz = straze.strazWyjscia(
      zOznaczeniemOdrzuconej(
        zBezDopiskow(zPetli, pytanie, z.signal, znacznikKontrolny),
        oznaczOdrzucona,
        oznaczZerwana,
        oznaczInna,
      ),
    );
    const zKartami = zKartamiOferty(odpowiedz, () => {
      // Pytanie o realizacje albo artykuły ma swoje karty (albo uczciwy ich brak).
      const inneZrodlo = NARZEDZIA_TRESCI.some((n) => wolane.has(n));
      if (inneZrodlo) return [];
      return kartyGoscia.map((k) => ({ ...k, grupa: NAGLOWEK_OFERTY }));
    });
    yield* zeZnacznikiemPary(zKartami, z.signal, async (calosc) => {
      if (tresc !== null) {
        void zapiszZnaczniki([kluczPary(z.rozmowa, tresc, calosc)], 'pary');
      }
    });
  }

  const obsluga = utworzObsluge({
    limity,
    wejscie: utworzWejscie({
      kv: env.CACHE as KVNamespace,
      promptSystemowy: `${u.prompt}\n\n${instrukcjaJezyka()}`,
      prefiks: 'czat:',
    }),
    czat,
    dziennik: new Dziennik({ ujscie: (z) => console.log(JSON.stringify(z)), narzedzia }),
    licznikKosztu: koszt,
    waitUntil,
    krokiZglaszane: true, // model tylko w pętli: rozłączenie przed 1. krokiem kosztuje 0
  });

  const przekazanie = () =>
    utworzPrzekazanie({
      limity,
      licznik,
      turnstile: {
        sekret: env.TURNSTILE_SECRET as string,
        hostnames,
        fetch: testowy ? fetchTestowy(host, AKCJA_TURNSTILE_ZGLOSZENIA) : undefined,
      },
      zapisz: zapisRaz(
        licznik,
        async ({ email, streszczenie, imie, telefon, zgoda }) => {
          const adresStrony = request.headers.get('origin') ?? undefined;
          const pola = { email, streszczenie, imie, telefon, zgoda, adresStrony };
          // Rdzeń przyjmuje numery, które strona odrzuca; lead nie może przez to przepaść.
          const o = { zlyTelefonDoOpisu: true };
          return (await zapiszZgloszenie(env, waitUntil, pola, request.url, o)).ok;
        },
        waitUntil,
      ),
      dziennik: (z) => console.log(JSON.stringify(z)),
    });

  const ocena = () =>
    utworzOcene({
      limity,
      licznik,
      // Klucz z rdzenia jest ten sam dla tej samej oceny: ponowienie po 503 nadpisuje rekord.
      zapisz: (o, { klucz }) =>
        (env.CACHE as KVNamespace).put(`czat:ocena:${klucz}`, JSON.stringify(o), {
          expirationTtl: TTL_OCENY_W_KV_S,
        }),
    });

  return async (): Promise<Response> => {
    const sciezka = new URL(request.url).pathname;
    if (sciezka === `${BAZA}/start` || sciezka === `${BAZA}/czat`) return obsluga(request);
    if (request.method === 'OPTIONS') return limity.preflight(request);
    if (sciezka === `${BAZA}/zgloszenie`) return przekazanie().obsluzZgloszenie(request);
    return ocena().obsluz(request);
  };
}

export async function obsluzAsystenta(
  ctx: { request: Request; env: SrodowiskoAsystenta; waitUntil: (p: Promise<unknown>) => void },
  opcje: { fabryki?: Fabryki; ustawienia?: unknown } = {},
): Promise<Response> {
  const { request, env } = ctx;
  // Wyłączony = nic nie jest czytane ani wołane.
  if (env.ASYSTENT_WLACZONY !== '1' || !TRASY.includes(new URL(request.url).pathname)) {
    return odmowa(404, 'nieznany_adres', 'Nie ma takiego adresu.');
  }
  const brak = braki(env);
  if (brak.length > 0) {
    console.error(`[asystent] brak konfiguracji: ${brak.join(', ')}`);
    return niedostepny();
  }
  const tryb = turnstileMode(env.TURNSTILE_SECRET, request.url);
  if (tryb.kind === 'refuse') return testModeRefusal('asystent', tryb.reason);
  const waitUntil = (p: Promise<unknown>) => ctx.waitUntil(p);
  try {
    const obsluz = uruchomZUstawien(opcje.ustawienia ?? USTAWIENIA, (u) =>
      zloz(u, opcje.fabryki ?? FABRYKI, { request, env, waitUntil }, tryb.kind === 'test'),
    );
    waitUntil(
      purgeCounters(env.DB, Date.now()).catch(() =>
        console.error('[asystent] sprzątanie liczników: błąd'),
      ),
    );
    const odp = await obsluz();
    return tryb.kind === 'test' ? markTestMode(odp) : odp;
  } catch (e) {
    console.error(`[asystent] błąd: ${e instanceof Error ? e.name : 'nieznany'}`);
    return niedostepny();
  }
}
