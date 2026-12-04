import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAKS_DL_FIRMY,
  MAKS_DL_HASLA,
  MAKS_DL_MIASTA,
  PLACES_CACHE_TTL_S,
  PLACES_DZIENNY_BUDZET,
  PLACES_TEXT_SEARCH_URL,
  PLACES_TIMEOUT_MS,
  PlacesError,
  ZRODLO_PLACES,
  czytajCache,
  gdzieWGoogle,
  kluczBudzetu,
  kluczCache,
  placesFetch,
  pozycjaFirmy,
  szukajMiejsc,
  walidujWejscie,
  zapiszCache,
  zarezerwujBudzet,
  BUDZET_SQL,
  budzetPlacesZEnv,
  zajmijSprawdzenie,
  PREFIKS_CACHE,
  type Miejsce,
} from './_gdzieWGoogle';
import { onRequestPost, PREFIKS_UZYCIA } from './gdzie_w_google';
import { reputacjaWBudzecie } from './run_audit';
import { kluczSzczegolow } from './_szczegolyAudytu';
import { CENA_PLACES_USD, dzienUtc, zwinDzien } from './_zdrowie';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';

/**
 * MIX-2532 (Z13, spec MIX-1315 sekcja 7, A15): „Gdzie jesteś w Google” na Places Text Search,
 * na atrapach (fetch podstawiony), za przełącznikiem AUDIT_PLACES.
 */

const KLUCZ = 'AIzaSEKRET-PLACES-0123456789';
const ID = 'cd'.repeat(32);

/** KV w pamięci: get(k) → napis, get(k,'json') → obiekt; liczy wywołania. */
function kvPamiec(start: Record<string, string> = {}) {
  const m = new Map(Object.entries(start));
  const puts: Array<{ k: string; v: string; ttl?: number }> = [];
  const kv = {
    m,
    puts,
    get: vi.fn(async (k: string, typ?: string) => {
      const v = m.get(k);
      if (v === undefined) return null;
      return typ === 'json' ? JSON.parse(v) : v;
    }),
    put: vi.fn(async (k: string, v: string, o?: { expirationTtl?: number }) => {
      m.set(k, v);
      puts.push({ k, v, ttl: o?.expirationTtl });
    }),
  };
  return kv;
}

const miejsceApi = (nazwa: string, i: number) => ({
  id: `place-${i}`,
  displayName: { text: nazwa, languageCode: 'pl' },
  rating: 4 + (i % 10) / 10,
  userRatingCount: 10 * (i + 1),
  // Pola spoza allowlisty — nie mogą trafić do cache ani odpowiedzi.
  formattedAddress: `ul. Testowa ${i}, Rzeszów`,
  location: { latitude: 50, longitude: 22 },
  reviews: [{ text: { text: 'super' } }],
});

const LISTA = ['Hydro-Max', 'Rury24', 'Mixture Marketing Rzeszów', 'Kanalix', 'Wod-Kan'].map(
  miejsceApi,
);

function odpowiedzPlaces(places = LISTA) {
  return new Response(JSON.stringify({ places }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** MIX-2586: D1 jak w produkcji (rate_counters = budżet i jedno sprawdzenie; koszt Z11 Z13). */
const MIGRACJE = [
  '0010_rate_counters.sql',
  '0012_audyt_zdrowie.sql',
  '0013_audyt_zdrowie_places.sql',
];
let B: ReturnType<typeof d1Sqlite>;
const licznik = (k: string): unknown =>
  (B.db.prepare('SELECT n FROM rate_counters WHERE k = ?').get(k) as { n: unknown } | undefined)
    ?.n ?? null;
const ustawLicznik = (k: string, n: unknown) =>
  B.db
    .prepare('INSERT OR REPLACE INTO rate_counters (k, n, win, exp) VALUES (?, ?, 0, 9999999999)')
    .run(k, n as never);
const DZIS = () => kluczBudzetu(new Date());
const wierszeLicznikow = () =>
  (B.db.prepare('SELECT COUNT(*) AS c FROM rate_counters').get() as { c: number }).c;
const kosztyZ13 = () =>
  B.db.prepare('SELECT zapytania FROM audyt_zdrowie_places ORDER BY id').all() as Array<{
    zapytania: number;
  }>;

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  B = d1Sqlite(MIGRACJE);
  fetchSpy = vi.fn(async () => odpowiedzPlaces());
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const ENV_ON = (kv: ReturnType<typeof kvPamiec>, extra: Record<string, unknown> = {}) => ({
  AUDIT_PLACES: '1',
  AUDIT_NA_ZYWO: '1',
  GOOGLE_PLACES_KEY: KLUCZ,
  CACHE: kv,
  DB: B.DB,
  ...extra,
});

const kvZAudytem = (extra: Record<string, string> = {}) =>
  kvPamiec({ [kluczSzczegolow(ID)]: JSON.stringify({ client: {} }), ...extra });

const CIALO = {
  audit_id: ID,
  firma: 'Mixture Marketing',
  miasto: 'Rzeszów',
  hasla: ['agencja marketingowa', 'strony www', 'pozycjonowanie'],
};

async function wywolaj(env: Record<string, unknown>, cialo: unknown = CIALO): Promise<Response> {
  const request = new Request('https://mixturemarketing.pl/api/audit/gdzie_w_google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof cialo === 'string' ? cialo : JSON.stringify(cialo),
  });
  return (await onRequestPost({ request, env, waitUntil: () => {} } as never)) as Response;
}

/** K1: klucza nie ma w treści ani w żadnym nagłówku odpowiedzi. */
async function bezKlucza(res: Response) {
  const tekst = await res.clone().text();
  expect(tekst).not.toContain(KLUCZ);
  for (const [k, v] of res.headers.entries()) {
    expect(k).not.toContain(KLUCZ);
    expect(v).not.toContain(KLUCZ);
  }
}

describe('K5: przełącznik wyłączony = 404, 0 żądań, 0 KV', () => {
  it.each([
    ['brak AUDIT_PLACES', { AUDIT_PLACES: undefined }],
    ['AUDIT_PLACES = "true"', { AUDIT_PLACES: 'true' }],
    ['AUDIT_PLACES = "0"', { AUDIT_PLACES: '0' }],
    ['AUDIT_PLACES = " 1"', { AUDIT_PLACES: ' 1' }],
    ['bez audytu na żywo', { AUDIT_NA_ZYWO: undefined }],
  ])('%s → 404', async (_n, extra) => {
    const kv = kvZAudytem();
    const res = await wywolaj(ENV_ON(kv, extra));
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(kv.get).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
    expect(wierszeLicznikow()).toBe(0);
    expect(kosztyZ13()).toEqual([]);
    await bezKlucza(res);
  });
});

describe('K1: 3 hasła równolegle, pozycja firmy i 3 konkurentów, „dane: Google Maps”', () => {
  it('wynik dla 3 haseł; zapytania „hasło + miasto” do Text Search, wszystkie wysłane przed pierwszą odpowiedzią', async () => {
    const czekajace: Array<() => void> = [];
    fetchSpy.mockImplementation(
      () =>
        new Promise<Response>((r) => {
          czekajace.push(() => r(odpowiedzPlaces()));
        }),
    );
    const kv = kvZAudytem();
    const p = wywolaj(ENV_ON(kv));
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
    czekajace.forEach((f) => f());
    const res = await p;
    expect(res.status).toBe(200);
    await bezKlucza(res);
    const body = (await res.json()) as {
      zrodlo: string;
      hasla: Array<{ haslo: string; pozycja: number | null; konkurenci: unknown[] }>;
    };
    expect(body.zrodlo).toBe(ZRODLO_PLACES);
    expect(body.zrodlo).toBe('dane: Google Maps');
    expect(body.hasla.map((h) => h.haslo)).toEqual(CIALO.hasla);
    for (const h of body.hasla) {
      expect(h.pozycja).toBe(3);
      expect(h.konkurenci).toEqual([
        { nazwa: 'Hydro-Max', ocena: 4, opinie: 10 },
        { nazwa: 'Rury24', ocena: 4.1, opinie: 20 },
        { nazwa: 'Kanalix', ocena: 4.3, opinie: 40 },
      ]);
    }
    const zapytania = fetchSpy.mock.calls.map(([u, init]) => {
      expect(u).toBe(PLACES_TEXT_SEARCH_URL);
      const i = init as RequestInit;
      expect(i.method).toBe('POST');
      const h = i.headers as Record<string, string>;
      expect(h['X-Goog-Api-Key']).toBe(KLUCZ);
      expect(h['X-Goog-FieldMask']).toBe(
        'places.id,places.displayName,places.rating,places.userRatingCount',
      );
      expect(i.signal).toBeInstanceOf(AbortSignal);
      return JSON.parse(String(i.body)).textQuery;
    });
    expect(zapytania.sort()).toEqual(CIALO.hasla.map((h) => `${h} Rzeszów`).sort());
    expect(JSON.stringify(body)).not.toMatch(/formattedAddress|Testowa|reviews|latitude/);
  });

  it('firma poza top 20 → pozycja null, konkurenci = 3 pierwsze firmy', () => {
    const m: Miejsce[] = ['A', 'B', 'C', 'D'].map((n, i) => ({
      id: String(i),
      nazwa: n,
      ocena: null,
      opinie: null,
    }));
    expect(pozycjaFirmy(m, 'Mixture')).toBeNull();
    expect(pozycjaFirmy(m, 'b')).toBe(2);
    expect(
      pozycjaFirmy([{ id: '', nazwa: 'Łódź-Śląsk Sp. z o.o.', ocena: 1, opinie: 1 }], 'lodz slask'),
    ).toBe(1);
  });

  it.each([
    ['błąd HTTP z kluczem w treści', async () => new Response(`bad key ${KLUCZ}`, { status: 403 })],
    [
      'wyjątek sieci z kluczem w komunikacie',
      async () => {
        throw new Error(`connect failed key=${KLUCZ}`);
      },
    ],
  ])('%s → hasło „niedostępne”, bez klucza w odpowiedzi i w logu', async (_n, impl) => {
    fetchSpy.mockImplementation(impl);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await wywolaj(ENV_ON(kvZAudytem()));
    expect(res.status).toBe(200);
    await bezKlucza(res);
    const body = (await res.json()) as { hasla: Array<{ niedostepne?: true }> };
    expect(body.hasla.every((h) => h.niedostepne === true)).toBe(true);
    expect(JSON.stringify(log.mock.calls)).not.toContain(KLUCZ);
  });

  it('odpowiedzi błędów (400, 403, 409, 429, 503) też bez klucza', async () => {
    const odp = [
      await wywolaj(ENV_ON(kvZAudytem()), { ...CIALO, hasla: [] }),
      await wywolaj(ENV_ON(kvPamiec())),
    ];
    ustawLicznik(`${PREFIKS_UZYCIA}${ID}`, 1);
    odp.push(await wywolaj(ENV_ON(kvZAudytem())));
    B.db.exec('DELETE FROM rate_counters');
    ustawLicznik(DZIS(), PLACES_DZIENNY_BUDZET);
    odp.push(await wywolaj(ENV_ON(kvZAudytem())));
    expect(odp.map((r) => r.status)).toEqual([400, 403, 409, 429]);
    for (const r of odp) await bezKlucza(r);
  });

  it('limit czasu: zawieszone zapytanie kończy się po 8 s (nie wcześniej), żądanie przerwane', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let sygnal: AbortSignal | undefined;
    const wiszacy = vi.fn((_u: string, init?: RequestInit) => {
      sygnal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    let wynik: unknown = 'czeka';
    const p = szukajMiejsc('hydraulik Rzeszów', KLUCZ, wiszacy).then(
      () => 'ok',
      (e) => e,
    );
    void p.then((v) => (wynik = v));
    await vi.advanceTimersByTimeAsync(PLACES_TIMEOUT_MS - 1);
    expect(wynik).toBe('czeka');
    await vi.advanceTimersByTimeAsync(1);
    expect(wynik).toBeInstanceOf(PlacesError);
    expect((wynik as PlacesError).kod).toBe('timeout');
    expect(sygnal?.aborted).toBe(true);
    expect(PLACES_TIMEOUT_MS).toBeLessThanOrEqual(8000);
  });

  it('całość ≤ 8 s: 3 zawieszone zapytania → odpowiedź po 8 s z hasłami „niedostępne”', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fetchSpy.mockImplementation(() => new Promise<Response>(() => {}));
    let res: Response | null = null;
    void wywolaj(ENV_ON(kvZAudytem())).then((r) => (res = r));
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
    expect(res).toBeNull();
    await vi.advanceTimersByTimeAsync(PLACES_TIMEOUT_MS);
    expect(res).not.toBeNull();
    const body = (await res!.json()) as { hasla: Array<{ niedostepne?: true }> };
    expect(body.hasla).toHaveLength(3);
    expect(body.hasla.every((h) => h.niedostepne)).toBe(true);
  });

  it('brak klucza (flaga włączona) → 503, 0 żądań', async () => {
    const res = await wywolaj(ENV_ON(kvZAudytem(), { GOOGLE_PLACES_KEY: '' }));
    expect(res.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('A15: wejście, dowód audytu, jedno sprawdzenie na audyt', () => {
  it.each([
    ['4 hasła', { hasla: ['a', 'b', 'c', 'd'] }],
    ['0 haseł', { hasla: [] }],
    ['hasło 61 znaków', { hasla: ['x'.repeat(MAKS_DL_HASLA + 1)] }],
    ['firma 81 znaków', { firma: 'f'.repeat(MAKS_DL_FIRMY + 1) }],
    ['miasto 41 znaków', { miasto: 'm'.repeat(MAKS_DL_MIASTA + 1) }],
    ['puste miasto', { miasto: '   ' }],
    ['hasła nie tablicą', { hasla: 'a,b' }],
    ['hasło nie napisem', { hasla: [7] }],
  ])('%s → 400, 0 żądań', async (_n, zmiana) => {
    const res = await wywolaj(ENV_ON(kvZAudytem()), { ...CIALO, ...zmiana });
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('granice długości przechodzą (60/80/40)', () => {
    expect(
      walidujWejscie({
        firma: 'f'.repeat(MAKS_DL_FIRMY),
        miasto: 'm'.repeat(MAKS_DL_MIASTA),
        hasla: ['h'.repeat(MAKS_DL_HASLA)],
      }),
    ).not.toBeNull();
  });

  it('bez audit_id, z obcym albo nieistniejącym → 403, 0 żądań', async () => {
    for (const audit_id of [undefined, 'abc', 'EF'.repeat(32), ID]) {
      const res = await wywolaj(ENV_ON(kvPamiec()), { ...CIALO, audit_id });
      expect(res.status).toBe(403);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('drugie sprawdzenie tego samego audytu → 409, bez nowych żądań', async () => {
    const kv = kvZAudytem();
    expect((await wywolaj(ENV_ON(kv))).status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect((await wywolaj(ENV_ON(kv))).status).toBe(409);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('D1 bez tabeli liczników albo brak D1 → 503, 0 żądań (fail-closed)', async () => {
    expect((await wywolaj(ENV_ON(kvZAudytem(), { DB: d1Sqlite([]).DB }))).status).toBe(503);
    expect((await wywolaj(ENV_ON(kvZAudytem(), { DB: undefined }))).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('błąd KV przy dowodzie audytu → 503, 0 żądań', async () => {
    const kv = kvZAudytem();
    kv.get.mockRejectedValue(new Error('kv down'));
    const res = await wywolaj(ENV_ON(kv));
    expect(res.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('A15 + MIX-2586 K3: dzienny budżet Places w D1 (całość albo nic, fail-closed)', () => {
  const LIMIT = 5;
  const T = new Date('2026-12-01T12:00:00Z');

  it('limit-1 zużyte → zapytanie dozwolone; limit zużyty → odmowa, licznik bez zmian', async () => {
    ustawLicznik(kluczBudzetu(T), LIMIT - 1);
    expect(await zarezerwujBudzet(B.DB, 1, LIMIT, T)).toBe(true);
    expect(licznik(kluczBudzetu(T))).toBe(LIMIT);
    expect(await zarezerwujBudzet(B.DB, 1, LIMIT, T)).toBe(false);
    expect(licznik(kluczBudzetu(T))).toBe(LIMIT);
  });

  it.each([
    ['tekst', 'abc'],
    ['ujemny', -3],
    ['ułamek', 1.5],
  ])('uszkodzony licznik (%s) → odmowa, wartość bez zmian', async (_n, v) => {
    ustawLicznik(kluczBudzetu(T), v);
    expect(await zarezerwujBudzet(B.DB, 1, LIMIT, T)).toBe(false);
    expect(licznik(kluczBudzetu(T))).toBe(v);
  });

  it('błąd D1, brak tabeli, brak D1, zła liczba zapytań → odmowa', async () => {
    const zepsuta = {
      prepare: () => {
        throw new Error('d1 down');
      },
    } as never;
    expect(await zarezerwujBudzet(zepsuta, 1, LIMIT, T)).toBe(false);
    expect(await zarezerwujBudzet(d1Sqlite([]).DB, 1, LIMIT, T)).toBe(false);
    expect(await zarezerwujBudzet(undefined, 1, LIMIT, T)).toBe(false);
    for (const ile of [0, -1, 1.5, LIMIT + 1]) {
      expect(await zarezerwujBudzet(B.DB, ile, LIMIT, T)).toBe(false);
    }
    expect(licznik(kluczBudzetu(T))).toBeNull();
  });

  it('wiersz spoza kształtu (n > limit z RETURNING) → odmowa', async () => {
    const dziwna = {
      prepare: () => ({
        bind: () => ({ first: async () => ({ n: LIMIT + 7 }), run: async () => ({}) }),
      }),
    } as never;
    expect(await zarezerwujBudzet(dziwna, 1, LIMIT, T)).toBe(false);
  });

  it('następna doba (UTC) = nowy licznik', async () => {
    ustawLicznik(kluczBudzetu(T), LIMIT);
    expect(await zarezerwujBudzet(B.DB, 1, LIMIT, T)).toBe(false);
    const jutro = new Date('2026-12-02T00:00:01Z');
    expect(kluczBudzetu(jutro)).not.toBe(kluczBudzetu(T));
    expect(await zarezerwujBudzet(B.DB, 1, LIMIT, jutro)).toBe(true);
  });

  it('K3: licznik 299/300 i 3 hasła → 429, 0 żądań, licznik dalej 299, sprawdzenie audytu wraca', async () => {
    ustawLicznik(DZIS(), PLACES_DZIENNY_BUDZET - 1);
    const kv = kvZAudytem();
    const res = await wywolaj(ENV_ON(kv));
    expect(res.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(licznik(DZIS())).toBe(PLACES_DZIENNY_BUDZET - 1);
    expect(licznik(`${PREFIKS_UZYCIA}${ID}`)).toBeNull();
    expect(kosztyZ13()).toEqual([]);
    // Po zwolnieniu budżetu (np. następna doba) ten sam audyt dostaje swoje jedyne sprawdzenie.
    ustawLicznik(DZIS(), PLACES_DZIENNY_BUDZET - 3);
    expect((await wywolaj(ENV_ON(kv))).status).toBe(200);
    expect(licznik(DZIS())).toBe(PLACES_DZIENNY_BUDZET);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it.each([
    [PLACES_DZIENNY_BUDZET - 3, 200, PLACES_DZIENNY_BUDZET, 3],
    [PLACES_DZIENNY_BUDZET - 2, 429, PLACES_DZIENNY_BUDZET - 2, 0],
    [PLACES_DZIENNY_BUDZET, 429, PLACES_DZIENNY_BUDZET, 0],
  ])('K3: licznik %i/300 i 3 hasła → %i, licznik po = %i, żądań %i', async (przed, st, po, zad) => {
    ustawLicznik(DZIS(), przed);
    const res = await wywolaj(ENV_ON(kvZAudytem()));
    expect(res.status).toBe(st);
    expect(licznik(DZIS())).toBe(po);
    expect(fetchSpy).toHaveBeenCalledTimes(zad);
  });

  it('K3: 6 audytów równolegle, budżet 7, po 3 hasła → dokładnie 2 × 200, licznik 6, 6 żądań', async () => {
    const ids = Array.from({ length: 6 }, (_, i) => String(i).repeat(64).slice(0, 64));
    const kv = kvPamiec(
      Object.fromEntries(ids.map((id) => [kluczSzczegolow(id), JSON.stringify({ client: {} })])),
    );
    const env = ENV_ON(kv, { AUDIT_PLACES_DAILY_BUDGET: '7' });
    // Różne miasta: bez wspólnego cache, każdy audyt potrzebuje 3 jednostek budżetu.
    const st = await Promise.all(
      ids.map((audit_id, i) => wywolaj(env, { ...CIALO, audit_id, miasto: `Miasto ${i}` })),
    );
    const statusy = st.map((r) => r.status).sort();
    expect(statusy).toEqual([200, 200, 429, 429, 429, 429]);
    expect(licznik(DZIS())).toBe(6);
    // MIX-2727 (U4 werdyktu MIX-2586): dokładnie 6 (2 audyty × 3 hasła), nie „≤ 6” (0 też by przeszło).
    expect(fetchSpy).toHaveBeenCalledTimes(6);
  });

  it('endpoint: budżet na 2 zapytania, 3 hasła → 429 i 0 żądań, licznik nietknięty', async () => {
    const res = await wywolaj(ENV_ON(kvZAudytem(), { AUDIT_PLACES_DAILY_BUDGET: '2' }));
    expect(res.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(licznik(DZIS())).toBeNull();
  });

  it('endpoint: licznik nieczytelny → 429 (odmowa) i 0 żądań', async () => {
    ustawLicznik(DZIS(), 'zepsuty');
    const res = await wywolaj(ENV_ON(kvZAudytem()));
    expect(res.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('endpoint: budżet dokładnie na 3 zapytania → 200, licznik = 3', async () => {
    const res = await wywolaj(ENV_ON(kvZAudytem(), { AUDIT_PLACES_DAILY_BUDGET: '3' }));
    expect(res.status).toBe(200);
    expect(licznik(DZIS())).toBe(3);
  });

  it('run_audit (ocena firmy) przy włączonym AUDIT_PLACES liczy się do budżetu; wyczerpany = 0 żądań Places', async () => {
    ustawLicznik(DZIS(), PLACES_DZIENNY_BUDZET);
    const env = { AUDIT_PLACES: '1', GOOGLE_BACKEND_KEY: 'k', DB: B.DB } as never;
    await expect(reputacjaWBudzecie(env, undefined, 'Mixture')).rejects.toThrow(/budżet/);
    expect(fetchSpy).not.toHaveBeenCalled();

    B.db.exec('DELETE FROM rate_counters');
    await reputacjaWBudzecie(env, undefined, 'Mixture');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(licznik(DZIS())).toBe(1);
  });

  it('run_audit przy wyłączonym AUDIT_PLACES: bez licznika (zachowanie sprzed Z13)', async () => {
    ustawLicznik(DZIS(), PLACES_DZIENNY_BUDZET);
    await reputacjaWBudzecie({ GOOGLE_BACKEND_KEY: 'k', DB: B.DB } as never, undefined, 'Mixture');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(licznik(DZIS())).toBe(PLACES_DZIENNY_BUDZET);
  });
});

describe('MIX-2586 K3: jedno sprawdzenie na audyt jest atomowe (D1)', () => {
  it('2 równoległe żądania z tym samym audit_id → dokładnie jedno 200 i jedno 409, 3 żądania', async () => {
    const kv = kvZAudytem();
    const [a, b] = await Promise.all([wywolaj(ENV_ON(kv)), wywolaj(ENV_ON(kv))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(licznik(DZIS())).toBe(3);
  });

  it('5 równoległych → jedno 200, cztery 409', async () => {
    const kv = kvZAudytem();
    const r = await Promise.all(Array.from({ length: 5 }, () => wywolaj(ENV_ON(kv))));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('zajmijSprawdzenie: pierwsze, potem użyte; błąd D1 = blad', async () => {
    expect(await zajmijSprawdzenie(B.DB, ID)).toBe('pierwsze');
    expect(await zajmijSprawdzenie(B.DB, ID)).toBe('uzyte');
    expect(await zajmijSprawdzenie(d1Sqlite([]).DB, ID)).toBe('blad');
    expect(await zajmijSprawdzenie(undefined, ID)).toBe('blad');
  });
});

describe('MIX-2586 K2: zapytania Z13 w koszcie zdrowia Z11', () => {
  it('Places włączony: 3 zapytania → wiersz kosztu 3, zwinięcie doby: places 3, koszt 3 × cena', async () => {
    const res = await wywolaj(ENV_ON(kvZAudytem()));
    expect(res.status).toBe(200);
    expect(kosztyZ13()).toEqual([{ zapytania: 3 }]);
    const z = await zwinDzien(B.DB, dzienUtc(Date.now()), Date.now());
    expect(z.places_wywolania).toBe(3);
    expect(z.koszt_usd).toBeCloseTo(3 * CENA_PLACES_USD, 6);
    expect(z.koszt_usd).toBeGreaterThan(0);
    // Z13 nie jest przebiegiem audytu: liczba przebiegów i p95 bez zmian.
    expect(z.przebiegi).toBe(0);
    expect(z.p95_ms).toBeNull();
  });

  it('Places wyłączony: 404, brak wiersza kosztu, zwinięcie: places 0, koszt 0', async () => {
    const res = await wywolaj(ENV_ON(kvZAudytem(), { AUDIT_PLACES: undefined }));
    expect(res.status).toBe(404);
    expect(kosztyZ13()).toEqual([]);
    const z = await zwinDzien(B.DB, dzienUtc(Date.now()), Date.now());
    expect(z.places_wywolania).toBe(0);
    expect(z.koszt_usd).toBe(0);
  });

  it('trafienia w cache nie są kosztem: drugi audyt z tymi samymi hasłami → 0 nowych zapytań, brak wiersza', async () => {
    const kv = kvZAudytem();
    expect((await wywolaj(ENV_ON(kv))).status).toBe(200);
    const ID2 = 'ab'.repeat(32);
    kv.m.set(kluczSzczegolow(ID2), JSON.stringify({ client: {} }));
    expect((await wywolaj(ENV_ON(kv), { ...CIALO, audit_id: ID2 })).status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(kosztyZ13()).toEqual([{ zapytania: 3 }]);
  });

  it('nieudane zapytania (błąd Google) też są kosztem: wysłane = policzone', async () => {
    fetchSpy.mockImplementation(async () => new Response('x', { status: 500 }));
    expect((await wywolaj(ENV_ON(kvZAudytem()))).status).toBe(200);
    expect(kosztyZ13()).toEqual([{ zapytania: 3 }]);
  });
});

describe('K3: 0 żądań do innych dostawców (allowlista adresu)', () => {
  it.each([
    'https://places.googleapis.com/v1/places/abc',
    'https://places.googleapis.com/v1/places:searchNearby',
    'https://maps.googleapis.com/maps/api/place/textsearch/json',
    'https://places.googleapis.com.evil.example/v1/places:searchText',
    'http://places.googleapis.com/v1/places:searchText',
    'https://api.dataforseo.com/v3/serp/google/maps/live/advanced',
    'nie-adres',
  ])('%s → odmowa bez wysłania żądania', async (adres) => {
    const spy = vi.fn(async () => odpowiedzPlaces());
    await expect(placesFetch(spy)(adres, { method: 'POST' })).rejects.toBeInstanceOf(PlacesError);
    expect(spy).not.toHaveBeenCalled();
  });

  it('cały przebieg endpointu: każde żądanie wychodzące idzie wyłącznie na adres Text Search', async () => {
    await wywolaj(ENV_ON(kvZAudytem()));
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(0);
    for (const [u] of fetchSpy.mock.calls)
      expect(new URL(String(u)).href).toBe(PLACES_TEXT_SEARCH_URL);
  });
});

describe('K4: cache Places ≤ 24 h, tylko dozwolone pola', () => {
  const T0 = new Date('2026-12-01T08:00:00Z').getTime();
  const H = 3600 * 1000;

  it('zapis: TTL ≤ 24 h i wyłącznie id, nazwa, ocena, opinie', async () => {
    const kv = kvZAudytem();
    await wywolaj(ENV_ON(kv));
    const wpisy = kv.puts.filter((p) => p.k.startsWith('places:ts:'));
    expect(wpisy).toHaveLength(3);
    for (const w of wpisy) {
      expect(w.ttl).toBeLessThanOrEqual(86_400);
      const d = JSON.parse(w.v) as { zapisano: number; miejsca: Array<Record<string, unknown>> };
      expect(Object.keys(d).sort()).toEqual(['miejsca', 'zapisano']);
      for (const m of d.miejsca)
        expect(Object.keys(m).sort()).toEqual(['id', 'nazwa', 'ocena', 'opinie']);
      expect(w.v).not.toMatch(/Testowa|latitude|super/);
    }
    expect(PLACES_CACHE_TTL_S).toBeLessThanOrEqual(86_400);
  });

  it('wpis sprzed 23 h = trafienie (0 żądań, 0 budżetu); sprzed 25 h = pudło (żądanie)', async () => {
    const kv = kvPamiec();
    const klucz = await kluczCache('Rzeszów', 'hydraulik');
    const lista: Miejsce[] = [{ id: 'p1', nazwa: 'Hydro', ocena: 4.5, opinie: 12 }];
    await zapiszCache(kv, klucz, lista, T0);
    expect(await czytajCache(kv, klucz, T0 + 23 * H)).toEqual(lista);
    expect(await czytajCache(kv, klucz, T0 + 25 * H)).toBeNull();

    const z = { kv, db: B.DB, klucz: KLUCZ, budzet: 10, fetchImpl: fetchSpy as never };
    const wej = { firma: 'Hydro', miasto: 'Rzeszów', hasla: ['hydraulik'] };
    const hit = await gdzieWGoogle(wej, { ...z, now: new Date(T0 + 23 * H) });
    expect(hit).toEqual({
      ok: true,
      zapytania: 0,
      hasla: [{ haslo: 'hydraulik', pozycja: 1, konkurenci: [] }],
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(licznik(kluczBudzetu(new Date(T0 + 23 * H)))).toBeNull();

    await gdzieWGoogle(wej, { ...z, now: new Date(T0 + 25 * H) });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('wpis z przyszłości albo uszkodzony = pudło', async () => {
    const kv = kvPamiec();
    const klucz = await kluczCache('x', 'y');
    await zapiszCache(kv, klucz, [], T0 + H);
    expect(await czytajCache(kv, klucz, T0)).toBeNull();
    kv.m.set(klucz, JSON.stringify({ zapisano: 'wczoraj', miejsca: [] }));
    expect(await czytajCache(kv, klucz, T0)).toBeNull();
  });
});

describe('MIX-2586 K4: zasady cache Places (klucz, TTL, bez danych osobowych)', () => {
  it('klucz = prefiks v2 + 64 znaki hex; bez tekstu z formularza (firma, miasto, hasło, audit_id)', async () => {
    const kv = kvZAudytem();
    await wywolaj(ENV_ON(kv));
    const klucze = kv.puts.map((p) => p.k).filter((k) => k.startsWith('places:'));
    expect(klucze).toHaveLength(3);
    for (const k of klucze) {
      expect(k).toMatch(/^places:ts:v2:[0-9a-f]{64}$/);
      for (const t of ['Mixture', 'mixture', 'Rzesz', 'rzesz', 'agencja', 'strony', ID]) {
        expect(k).not.toContain(t);
      }
    }
    expect(PREFIKS_CACHE).toBe('places:ts:v2:');
  });

  it('normalizacja: wielkość liter, diakrytyki, interpunkcja i spacje dają ten sam klucz', async () => {
    expect(await kluczCache('Rzeszów', 'Hydraulik!')).toBe(
      await kluczCache('  rzeszow ', 'hydraulik'),
    );
  });

  it('miasto i hasło rozdzielone: „a b”+„c” ≠ „a”+„b c”; inne miasto = inny klucz', async () => {
    expect(await kluczCache('nowy sacz', 'hydraulik')).not.toBe(
      await kluczCache('nowy', 'sacz hydraulik'),
    );
    expect(await kluczCache('Rzeszów', 'hydraulik')).not.toBe(
      await kluczCache('Kraków', 'hydraulik'),
    );
  });

  it('nazwa firmy nie zmienia klucza: dwie firmy, te same hasła i miasto → wspólny wpis, 0 nowych zapytań', async () => {
    const kv = kvZAudytem();
    expect((await wywolaj(ENV_ON(kv))).status).toBe(200);
    const ID2 = 'ef'.repeat(32);
    kv.m.set(kluczSzczegolow(ID2), JSON.stringify({ client: {} }));
    const r = await wywolaj(ENV_ON(kv), { ...CIALO, audit_id: ID2, firma: 'Hydro-Max' });
    expect(r.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const b = (await r.json()) as { hasla: Array<{ pozycja: number | null }> };
    // Pozycja liczona po odczycie dla nowej firmy (Hydro-Max = 1. na liście atrapy).
    expect(b.hasla.every((h) => h.pozycja === 1)).toBe(true);
    // Wartość wpisu bez nazwy firmy z formularza (tylko nazwy z listy Google).
    for (const p of kv.puts.filter((x) => x.k.startsWith('places:ts:'))) {
      expect(JSON.parse(p.v)).not.toHaveProperty('firma');
    }
  });

  it('TTL zapisu = dokładnie 24 h', async () => {
    const kv = kvZAudytem();
    await wywolaj(ENV_ON(kv));
    for (const p of kv.puts.filter((x) => x.k.startsWith('places:ts:'))) {
      expect(p.ttl).toBe(PLACES_CACHE_TTL_S);
    }
    expect(PLACES_CACHE_TTL_S).toBe(86_400);
  });
});

describe('MIX-2727 (U2 werdyktu MIX-2586): limit dziennego budżetu pilnowany w samym SQL', () => {
  const K = 'places:budzet:test';
  const rezerwuj = (ile: number, limit: number) =>
    B.DB.prepare(BUDZET_SQL).bind(K, ile, 0, 9_999_999_999, limit).first<{ n: number }>();

  it('atak A2: pierwsze wstawienie ile = 4 przy limicie 3 → brak wiersza (bez pomocy JS)', async () => {
    expect(await rezerwuj(4, 3)).toBeNull();
    expect(wierszeLicznikow()).toBe(0);
  });
  it('pierwsze wstawienie ile = 0 albo ujemne → brak wiersza', async () => {
    expect(await rezerwuj(0, 3)).toBeNull();
    expect(await rezerwuj(-2, 3)).toBeNull();
    expect(wierszeLicznikow()).toBe(0);
  });
  it('noga ujemna: pierwsze wstawienie ile = limit → wiersz n = limit', async () => {
    expect(await rezerwuj(3, 3)).toEqual({ n: 3 });
    expect(licznik(K)).toBe(3);
  });
  it('istniejący wiersz: 1 + 2 ≤ 3 → 3; 2 + 4 > 3 → odmowa, licznik bez zmian', async () => {
    ustawLicznik(K, 1);
    expect(await rezerwuj(2, 3)).toEqual({ n: 3 });
    ustawLicznik(K, 2);
    expect(await rezerwuj(4, 3)).toBeNull();
    expect(licznik(K)).toBe(2);
  });
});

describe('MIX-2727 (U3 werdyktu MIX-2586): AUDIT_PLACES_DAILY_BUDGET „0” = 0, zła wartość = 0', () => {
  const linieBudzetu = () =>
    vi
      .mocked(console.error)
      .mock.calls.filter((c) => String(c[0]).includes('AUDIT_PLACES_DAILY_BUDGET'));

  it.each([
    [undefined, PLACES_DZIENNY_BUDZET],
    [null, PLACES_DZIENNY_BUDZET],
    ['', PLACES_DZIENNY_BUDZET],
    ['0', 0],
    ['7', 7],
    ['300', 300],
    [5, 5],
    [0, 0],
  ])('poprawna wartość %j → %i, bez logu', (v, oczek) => {
    expect(budzetPlacesZEnv(v)).toBe(oczek);
    expect(linieBudzetu()).toHaveLength(0);
  });

  it.each([['-5'], ['abc'], [' 300'], ['1.5'], ['1e3'], ['0x10'], [-1], [1.5], [NaN], [true]])(
    'zła wartość %j → 0 (fail-closed) i jedna linia logu',
    (v) => {
      expect(budzetPlacesZEnv(v)).toBe(0);
      expect(linieBudzetu()).toHaveLength(1);
    },
  );

  it('endpoint: budżet „0” → 429, 0 żądań do Places, licznik nietknięty', async () => {
    const res = await wywolaj(ENV_ON(kvZAudytem(), { AUDIT_PLACES_DAILY_BUDGET: '0' }));
    expect(res.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(licznik(DZIS())).toBeNull();
    expect(linieBudzetu()).toHaveLength(0);
  });

  it.each([['-5'], ['abc']])(
    'endpoint: budżet %j → 429, 0 żądań, jedna linia logu (nie domyślne 300)',
    async (v) => {
      const res = await wywolaj(ENV_ON(kvZAudytem(), { AUDIT_PLACES_DAILY_BUDGET: v }));
      expect(res.status).toBe(429);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(licznik(DZIS())).toBeNull();
      expect(linieBudzetu()).toHaveLength(1);
    },
  );

  it('endpoint: pusty tekst = domyślne 300 (udokumentowane) → 200, licznik 3, 3 żądania', async () => {
    const res = await wywolaj(ENV_ON(kvZAudytem(), { AUDIT_PLACES_DAILY_BUDGET: '' }));
    expect(res.status).toBe(200);
    expect(licznik(DZIS())).toBe(3);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it.each([['0'], ['-5'], ['abc']])(
    'run_audit (ocena firmy): budżet %j → odmowa, 0 żądań Places',
    async (v) => {
      const env = {
        AUDIT_PLACES: '1',
        AUDIT_PLACES_DAILY_BUDGET: v,
        GOOGLE_BACKEND_KEY: 'k',
        DB: B.DB,
      } as never;
      await expect(reputacjaWBudzecie(env, undefined, 'Mixture')).rejects.toThrow(/budżet/);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(licznik(DZIS())).toBeNull();
    },
  );
});
