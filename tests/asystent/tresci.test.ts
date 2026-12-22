import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { utworzRejestr } from 'asystent-rdzen';
import { FABRYKI } from '@/functions/api/_asystent/sklad';
import USTAWIENIA from '@/functions/api/_asystent/ustawienia';
import { WYGLAD, wygladDlaHosta } from '@/functions/api/_asystent/ustawieniaPubliczne';
import {
  API_SANITY,
  BRAK_DANYCH,
  MAKS_BAJTOW,
  PAMIEC_MS,
  narzedzieArtykulow,
  narzedzieRealizacji,
  wyczyscPamiec,
  type Strona,
} from '@/functions/api/_asystent/tresci';
import { routes } from '../../routes.js';

// Prawdziwy budowniczy adresów: tests/setup.ts podmienia go atrapą.
vi.unmock('@sanity/image-url');

const PROD = 'https://mixturemarketing.pl';
const TERAZ = Date.parse('2026-12-22T12:00:00Z');

const mapa = (...sciezki: string[]) =>
  ['/portfolio/', ...sciezki].map((s) => `<loc>${PROD}${s}</loc>`).join('\n');
const strona = (xml: string | null = mapa(), adres = PROD): Strona => ({
  adres,
  plik: async () => (xml === null ? null : new Response(xml)),
});

const zdjecie = {
  _type: 'image',
  asset: { _ref: 'image-abc123-1200x800-jpg', _type: 'reference' },
};
const realizacja = (slug: string, dane: Record<string, unknown> = {}) => ({
  _id: `id-${slug}`,
  title: `Projekt ${slug}`,
  slug,
  excerpt: 'Strona firmowa',
  category: 'web',
  date: '2026-05-01',
  mainImage: zdjecie,
  client: null,
  ...dane,
});
const artykul = (slug: string, publishedAt: string, dane: Record<string, unknown> = {}) => ({
  _id: `id-${slug}`,
  title: `Zebrologia ${slug}`,
  slug,
  publishedAt,
  excerpt: 'Opis',
  ...dane,
});

let odpowiedz: (url: string, init?: RequestInit) => Promise<Response>;
const wywolania: { url: string; init?: RequestInit }[] = [];
const wynikSanity = (result: unknown) => async () => new Response(JSON.stringify({ result }));

beforeEach(() => {
  wyczyscPamiec();
  wywolania.length = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TERAZ);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  odpowiedz = wynikSanity([]);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    wywolania.push({ url: String(url), init });
    return odpowiedz(String(url), init);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Narzedzie = ReturnType<typeof narzedzieRealizacji>;
const wolaj = (n: Narzedzie, argumenty: unknown = {}) =>
  utworzRejestr([n]).wywolaj(n.definicja.name, JSON.stringify(argumenty), {
    dane: undefined,
    signal: new AbortController().signal,
  });
const adresy = async (n: Narzedzie, a?: unknown) => (await wolaj(n, a)).karty?.map((k) => k.url);

describe('K2: karty usług', () => {
  const szukaj = async (zapytanie: string, adres = PROD) => {
    const n = await FABRYKI.szukaj_w_ofercie!({} as never, strona(mapa(), adres));
    return utworzRejestr([n]).wywolaj('szukaj_w_ofercie', JSON.stringify({ zapytanie }), {
      dane: undefined,
      signal: new AbortController().signal,
    });
  };

  it('najwyżej 4 karty znalezionych stron, grupa „Usługi”', async () => {
    const w = await szukaj('strony sklepy marketing reklamy projektowanie kontakt wycena');
    expect(w.naglowek).toBe('Usługi');
    expect(w.karty).toHaveLength(4);
    for (const k of w.karty!) {
      expect(routes).toContain(k.url.slice(PROD.length));
      expect(w.dlaModelu).toContain(k.url);
      expect(k.przycisk).toBe('Zobacz');
      expect(k.opis).toBeTruthy();
    }
    expect(new Set(w.karty!.map((k) => k.url)).size).toBe(4);
  });

  it('kontakt to strona jak każda inna; nic nie znalezione = bez kart', async () => {
    expect((await szukaj('kontakt telefon')).karty?.[0].url).toBe(`${PROD}/contact/`);
    expect((await szukaj('qqqqq')).karty).toEqual([]);
  });
});

describe('K3: realizacje', () => {
  it('kolejność CMS, zdjęcie z Sanity, grupa i limit 6', async () => {
    odpowiedz = wynikSanity([1, 2, 3, 4, 5, 6, 7].map((i) => realizacja(`p${i}`)));
    const w = await wolaj(narzedzieRealizacji(strona()));
    expect(w.naglowek).toBe('Realizacje');
    expect(w.karty?.map((k) => k.url)).toEqual(
      [1, 2, 3, 4, 5, 6].map((i) => `${PROD}/portfolio/p${i}/`),
    );
    expect(w.karty?.[0].obraz).toMatch(
      /^https:\/\/cdn\.sanity\.io\/images\/azuef2ua\/production\/abc123-1200x800\.jpg\?/,
    );
    expect(w.karty?.[0]).toMatchObject({ tytul: 'Projekt p1', opis: 'Strona firmowa' });
  });

  it('słowo albo branża; brak trafień = bez kart i bez zmyślania', async () => {
    odpowiedz = wynikSanity([
      realizacja('a'),
      realizacja('b', { excerpt: 'Platforma dla edukacji' }),
    ]);
    const n = narzedzieRealizacji(strona());
    expect(await adresy(n, { temat: 'edukacja' })).toEqual([`${PROD}/portfolio/b/`]);
    const brak = await wolaj(n, { temat: 'rolnictwo' });
    expect(brak.karty).toBeUndefined();
    expect(brak.dlaModelu).toContain('Nie zmyślaj');
  });

  it('klient bez zgody nie istnieje dla czatu, ze zgodą da się go znaleźć', async () => {
    odpowiedz = wynikSanity([
      realizacja('tajny', { client: 'Zyrafex', clientConsent: false }),
      realizacja('jawny', { client: 'Hipopotamex', clientConsent: true }),
    ]);
    const n = narzedzieRealizacji(strona());
    expect((await wolaj(n, { temat: 'Zyrafex' })).karty).toBeUndefined();
    expect(await adresy(n, { temat: 'Hipopotamex' })).toEqual([`${PROD}/portfolio/jawny/`]);
    expect(JSON.stringify(await wolaj(n))).not.toContain('Zyrafex');
    const q = new URL(wywolania[0].url).searchParams.get('query');
    expect(q).toContain('"client": select(clientConsent == true => client, null)');
    expect(q).toContain('clientConsent,');
  });

  it('wpisy z repo i poprawka karty Niepodzielni tylko, gdy ma je mapa strony', async () => {
    const wiersze = [realizacja('fundacja-niepodzielni', { title: 'Stary tytuł' })];
    odpowiedz = wynikSanity(wiersze);
    const bez = await wolaj(narzedzieRealizacji(strona()));
    expect(bez.karty?.map((k) => k.tytul)).toEqual(['Stary tytuł']);
    wyczyscPamiec();
    const z = await wolaj(
      narzedzieRealizacji(strona(mapa('/portfolio/ai-q-plast/', '/portfolio/psychon/'))),
    );
    expect(z.karty?.map((k) => k.url)).toEqual(
      ['ai-q-plast', 'psychon', 'fundacja-niepodzielni'].map((s) => `${PROD}/portfolio/${s}/`),
    );
    expect(z.karty?.[2].tytul).toBe('Fundacja Niepodzielni: nowy serwis i systemy fundacji');
    expect(z.karty?.[0].obraz).toBe(`${PROD}/portfolio/ai-q-plast/terminal-928.webp`);
  });

  it('dziwny wpis wypada: szkic, zły slug, bez tytułu', async () => {
    odpowiedz = wynikSanity([
      realizacja('szkic', { _id: 'drafts.x' }),
      realizacja('../admin'),
      realizacja('pusty', { title: ' ' }),
      null,
      realizacja('dobry', { mainImage: { asset: { _ref: 'smieci' } } }),
    ]);
    const w = await wolaj(narzedzieRealizacji(strona()));
    expect(w.karty?.map((k) => k.url)).toEqual([`${PROD}/portfolio/dobry/`]);
    expect(w.karty?.[0].obraz).toBeUndefined();
  });
});

describe('K4: artykuły', () => {
  const temat = { temat: 'zebrologia' };

  it('najnowsze pierwsze, data po polsku, bez szkiców i przyszłych dat', async () => {
    odpowiedz = wynikSanity([
      artykul('jutro', '2026-12-23T08:00:00Z'),
      artykul('szkic', '2026-12-01T08:00:00Z', { _id: 'drafts.a' }),
      artykul('bez-daty', ''),
      artykul('stary', '2025-03-05T08:00:00Z'),
      artykul('nowy', '2026-12-12T08:00:00Z'),
    ]);
    const w = await wolaj(narzedzieArtykulow(strona()), temat);
    expect(w.naglowek).toBe('Baza wiedzy');
    expect(w.karty?.map((k) => [k.url, k.etykieta])).toEqual([
      [`${PROD}/baza-wiedzy/nowy/`, '12 gru'],
      [`${PROD}/baza-wiedzy/stary/`, '5 mar 2025'],
    ]);
    const q = new URL(wywolania[0].url).searchParams;
    expect(q.get('perspective')).toBe('published');
    expect(q.get('query')).toContain('publishedAt <= now()');
  });

  it('bez tematu: najnowsze z tej samej listy co /baza-wiedzy/ (rejestr i CMS)', async () => {
    odpowiedz = wynikSanity([artykul('swiezy', '2026-12-20T08:00:00Z')]);
    const w = await wolaj(narzedzieArtykulow(strona()));
    expect(w.karty).toHaveLength(6);
    expect(w.karty?.[0].url).toBe(`${PROD}/baza-wiedzy/swiezy/`);
  });

  it('artykuły sprzedażowe tylko, gdy ma je mapa strony', async () => {
    const sciezka = '/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony/';
    const pytaj = async (xml: string) => {
      wyczyscPamiec();
      return JSON.stringify(
        (await wolaj(narzedzieArtykulow(strona(xml)), { temat: 'pozycjonowanie kosztuje' })).karty,
      );
    };
    expect(await pytaj(mapa())).not.toContain(sciezka);
    expect(await pytaj(mapa(sciezka))).toContain(sciezka);
  });
});

describe('K5: świeżość i awarie', () => {
  const dobry = wynikSanity([realizacja('a')]);
  const braki = async (n = narzedzieRealizacji(strona())) => {
    const w = await wolaj(n);
    expect(w.dlaModelu).toBe(BRAK_DANYCH);
    expect(w.karty).toBeUndefined();
  };

  it.each<[string, () => Promise<Response>]>([
    ['status 500', async () => new Response('{"result":[]}', { status: 500 })],
    ['nie JSON', async () => new Response('<html>')],
    ['zły kształt', wynikSanity({ a: 1 })],
    ['same dziwne wpisy', wynikSanity([1, 'x'])],
    ['wyjątek sieci', async () => Promise.reject(new Error('sieć'))],
    ['za duża odpowiedź', wynikSanity([realizacja('a', { excerpt: 'x'.repeat(MAKS_BAJTOW) })])],
  ])('%s = brak danych i żadnych kart', async (_nazwa, zla) => {
    odpowiedz = zla;
    await braki();
  });

  it('nieczytelna mapa strony = brak danych', async () => {
    odpowiedz = dobry;
    for (const xml of [null, '<html>']) {
      wyczyscPamiec();
      await braki(narzedzieRealizacji(strona(xml)));
    }
  });

  it('limit czasu 4 s przerywa pobranie', async () => {
    const limit = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    odpowiedz = async (url) => {
      expect(url).toContain(API_SANITY);
      wywolania[0].init?.signal?.throwIfAborted();
      return dobry();
    };
    await braki();
    expect(limit).toHaveBeenCalledWith(4000);
  });

  it('pamięć najwyżej 10 minut', async () => {
    expect(PAMIEC_MS).toBeLessThanOrEqual(10 * 60_000);
    odpowiedz = dobry;
    const n = narzedzieRealizacji(strona());
    await wolaj(n);
    vi.setSystemTime(TERAZ + PAMIEC_MS - 1);
    await wolaj(n);
    expect(wywolania).toHaveLength(1);
    vi.setSystemTime(TERAZ + PAMIEC_MS);
    odpowiedz = wynikSanity([realizacja('nowa')]);
    expect(await adresy(n)).toEqual([`${PROD}/portfolio/nowa/`]);
    expect(wywolania).toHaveLength(2);
  });

  it('porażka pamiętana 30 s, potem nowa próba', async () => {
    odpowiedz = async () => new Response('', { status: 429 });
    const n = narzedzieRealizacji(strona());
    await braki(n);
    await braki(n);
    expect(wywolania).toHaveLength(1);
    vi.setSystemTime(TERAZ + 30_000);
    odpowiedz = dobry;
    expect((await wolaj(n)).karty).toHaveLength(1);
  });

  it('tekst gościa nie idzie do Sanity, bez sekretów; temat ma limit', async () => {
    odpowiedz = dobry;
    const n = narzedzieRealizacji(strona());
    await wolaj(n, { temat: 'SEKRETNE" || true' });
    expect(decodeURIComponent(wywolania[0].url)).not.toContain('SEKRETNE');
    expect(wywolania[0].init?.headers).toBeUndefined();
    expect(n.waliduj({ temat: 'a'.repeat(500) })).toHaveLength(60);
    for (const zle of [{ temat: 5 }, { temat: ['x'] }, null]) {
      expect(() => n.waliduj(zle as never)).toThrow('temat');
    }
  });
});

describe('K6: hosty kart', () => {
  it('produkcja i obce hosty: listy bez zmian', () => {
    for (const host of [
      'mixturemarketing.pl',
      'www.mixturemarketing.pl',
      'mixturemarketing-stona.pages.dev',
      'abc123.mixturemarketing-stona.pages.dev',
      'dev.mixturemarketing-stona.pages.dev.example.com',
      'localhost',
      '',
    ]) {
      expect(wygladDlaHosta(host), host).toBe(WYGLAD);
    }
    expect(WYGLAD.dozwoloneDomeny).toEqual(['mixturemarketing.pl']);
    expect(WYGLAD.domenyObrazow).toContain('cdn.sanity.io');
  });

  it('Preview dopuszcza tylko własny host', () => {
    const host = 'dev.mixturemarketing-stona.pages.dev';
    expect(wygladDlaHosta(host).dozwoloneDomeny).toEqual(['mixturemarketing.pl', host]);
    expect(wygladDlaHosta(host).domenyObrazow).toContain(host);
  });
});

describe('K7: prompt', () => {
  it('mówi, kiedy które narzędzie, i że karty mówią same', () => {
    for (const s of [
      'szukaj_w_ofercie',
      'pokaz_realizacje',
      'pokaz_artykuly',
      'jedno albo dwa zdania',
      'nie wypisuj',
      'brak danych',
    ]) {
      expect(USTAWIENIA.prompt).toContain(s);
    }
  });
});
