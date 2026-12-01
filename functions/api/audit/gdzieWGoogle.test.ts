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
  type Miejsce,
} from './_gdzieWGoogle';
import { onRequestPost, PREFIKS_UZYCIA } from './gdzie_w_google';
import { reputacjaWBudzecie } from './run_audit';
import { kluczSzczegolow } from './_szczegolyAudytu';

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

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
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
      await wywolaj(ENV_ON(kvZAudytem({ [`${PREFIKS_UZYCIA}${ID}`]: '1' }))),
      await wywolaj(
        ENV_ON(kvZAudytem({ [kluczBudzetu(new Date())]: String(PLACES_DZIENNY_BUDZET) })),
      ),
    ];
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

  it('błąd KV przy dowodzie audytu → 503, 0 żądań', async () => {
    const kv = kvZAudytem();
    kv.get.mockRejectedValue(new Error('kv down'));
    const res = await wywolaj(ENV_ON(kv));
    expect(res.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('K2: dzienny budżet Places (fail-closed)', () => {
  const LIMIT = 5;
  const T = new Date('2026-12-01T12:00:00Z');

  it('limit-1 zużyte → zapytanie dozwolone; limit zużyty → odmowa', async () => {
    const kv = kvPamiec({ [kluczBudzetu(T)]: String(LIMIT - 1) });
    expect(await zarezerwujBudzet(kv, 1, LIMIT, T)).toBe(true);
    expect(kv.m.get(kluczBudzetu(T))).toBe(String(LIMIT));
    expect(await zarezerwujBudzet(kv, 1, LIMIT, T)).toBe(false);
    expect(kv.m.get(kluczBudzetu(T))).toBe(String(LIMIT));
  });

  it('błąd odczytu licznika → odmowa; uszkodzony licznik → odmowa; brak KV → odmowa', async () => {
    const kv = kvPamiec();
    kv.get.mockRejectedValue(new Error('kv down'));
    expect(await zarezerwujBudzet(kv, 1, LIMIT, T)).toBe(false);
    expect(await zarezerwujBudzet(kvPamiec({ [kluczBudzetu(T)]: '5abc' }), 1, LIMIT, T)).toBe(
      false,
    );
    expect(await zarezerwujBudzet(undefined, 1, LIMIT, T)).toBe(false);
  });

  it('następna doba (UTC) = nowy licznik', async () => {
    const kv = kvPamiec({ [kluczBudzetu(T)]: String(LIMIT) });
    expect(await zarezerwujBudzet(kv, 1, LIMIT, T)).toBe(false);
    const jutro = new Date('2026-12-02T00:00:01Z');
    expect(kluczBudzetu(jutro)).not.toBe(kluczBudzetu(T));
    expect(await zarezerwujBudzet(kv, 1, LIMIT, jutro)).toBe(true);
  });

  it('endpoint: budżet na 2 zapytania, 3 hasła → 429 i 0 żądań', async () => {
    const kv = kvZAudytem();
    const res = await wywolaj(ENV_ON(kv, { AUDIT_PLACES_DAILY_BUDGET: '2' }));
    expect(res.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('endpoint: licznik nieczytelny → 429 (odmowa) i 0 żądań', async () => {
    const kv = kvZAudytem({ [kluczBudzetu(new Date())]: 'zepsuty' });
    const res = await wywolaj(ENV_ON(kv));
    expect(res.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('endpoint: budżet dokładnie na 3 zapytania → 200, licznik = 3', async () => {
    const kv = kvZAudytem();
    const res = await wywolaj(ENV_ON(kv, { AUDIT_PLACES_DAILY_BUDGET: '3' }));
    expect(res.status).toBe(200);
    expect(kv.m.get(kluczBudzetu(new Date()))).toBe('3');
  });

  it('run_audit (ocena firmy) przy włączonym AUDIT_PLACES liczy się do budżetu; wyczerpany = 0 żądań Places', async () => {
    const pelny = kvPamiec({ [kluczBudzetu(new Date())]: String(PLACES_DZIENNY_BUDZET) });
    const env = { AUDIT_PLACES: '1', GOOGLE_BACKEND_KEY: 'k', CACHE: pelny } as never;
    await expect(reputacjaWBudzecie(env, undefined, 'Mixture')).rejects.toThrow(/budżet/);
    expect(fetchSpy).not.toHaveBeenCalled();

    const pusty = kvPamiec();
    await reputacjaWBudzecie(
      { AUDIT_PLACES: '1', GOOGLE_BACKEND_KEY: 'k', CACHE: pusty } as never,
      undefined,
      'Mixture',
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(pusty.m.get(kluczBudzetu(new Date()))).toBe('1');
  });

  it('run_audit przy wyłączonym AUDIT_PLACES: bez licznika (zachowanie sprzed Z13)', async () => {
    const kv = kvPamiec({ [kluczBudzetu(new Date())]: String(PLACES_DZIENNY_BUDZET) });
    await reputacjaWBudzecie({ GOOGLE_BACKEND_KEY: 'k', CACHE: kv } as never, undefined, 'Mixture');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(kv.get).not.toHaveBeenCalled();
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
    const klucz = await kluczCache('hydraulik Rzeszów');
    const lista: Miejsce[] = [{ id: 'p1', nazwa: 'Hydro', ocena: 4.5, opinie: 12 }];
    await zapiszCache(kv, klucz, lista, T0);
    expect(await czytajCache(kv, klucz, T0 + 23 * H)).toEqual(lista);
    expect(await czytajCache(kv, klucz, T0 + 25 * H)).toBeNull();

    const z = { kv, klucz: KLUCZ, budzet: 10, fetchImpl: fetchSpy as never };
    const wej = { firma: 'Hydro', miasto: 'Rzeszów', hasla: ['hydraulik'] };
    const hit = await gdzieWGoogle(wej, { ...z, now: new Date(T0 + 23 * H) });
    expect(hit).toEqual({
      ok: true,
      hasla: [{ haslo: 'hydraulik', pozycja: 1, konkurenci: [] }],
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(kv.m.has(kluczBudzetu(new Date(T0 + 23 * H)))).toBe(false);

    await gdzieWGoogle(wej, { ...z, now: new Date(T0 + 25 * H) });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('wpis z przyszłości albo uszkodzony = pudło', async () => {
    const kv = kvPamiec();
    const klucz = await kluczCache('x');
    await zapiszCache(kv, klucz, [], T0 + H);
    expect(await czytajCache(kv, klucz, T0)).toBeNull();
    kv.m.set(klucz, JSON.stringify({ zapisano: 'wczoraj', miejsca: [] }));
    expect(await czytajCache(kv, klucz, T0)).toBeNull();
  });
});
