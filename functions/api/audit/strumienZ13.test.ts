import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from './run_audit';
import { PLACES_DZIENNY_BUDZET, kluczBudzetu } from './_gdzieWGoogle';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';
import { kosztUsd } from './_zdrowie';

/**
 * MIX-2532 r2 (R1): Z13 na drodze strumienia Z7 (NDJSON) i JSON. Jedyny ślad Z13 w `run_audit`
 * to budżet Places (A15) przy ocenie firmy, czyli krok `maps` (spec E2 „Szukam firmy w Mapach
 * Google”). Przełącznik wyłączony: kroki dokładnie jak w Z7, licznik budżetu nietknięty, żadnych
 * żądań poza tymi sprzed Z13 (0 do „Gdzie jesteś w Google”). Włączony: krok `maps` zużywa 1 z
 * budżetu; budżet wyczerpany albo licznik nieczytelny = linia `maps:error` i 0 żądań do Places.
 * MIX-2586 (K1, R1 dosłownie): przełącznik wyłączony na strumieniu = BRAK linii `maps` i 0 żądań
 * do Places (liczba wywołań, nie tylko brak pól); droga JSON (stary kreator) bez zmian. Budżet
 * w D1 `rate_counters` (K3), zdarzenie zdrowia Z11 z liczbą wywołań Places (K2).
 */

type Handler = (ctx: never) => Promise<Response>;
type KV = ReturnType<typeof createFakeKV>;

class HTMLRewriterStub {
  on() {
    return this;
  }
  transform(res: Response) {
    return res;
  }
}

const PSI_OK = {
  lighthouseResult: {
    audits: { 'largest-contentful-paint': { numericValue: 1800 } },
    categories: {
      performance: { score: 0.91 },
      accessibility: { score: 0.77 },
      seo: { score: 0.88 },
      'best-practices': { score: 0.6 },
    },
  },
};

let B: ReturnType<typeof d1Sqlite>;
const licznik = (k: string): unknown =>
  (B.db.prepare('SELECT n FROM rate_counters WHERE k = ?').get(k) as { n: unknown } | undefined)
    ?.n ?? null;
const ustawLicznik = (k: string, n: unknown) =>
  B.db
    .prepare('INSERT OR REPLACE INTO rate_counters (k, n, win, exp) VALUES (?, ?, 0, 9999999999)')
    .run(k, n as never);
const zdarzenia = () =>
  B.db.prepare('SELECT psi_wywolania, places_wywolania FROM audyt_zdrowie').all() as Array<{
    psi_wywolania: number;
    places_wywolania: number;
  }>;

let fetchMock: ReturnType<typeof vi.fn>;
const adresy = () => fetchMock.mock.calls.map((c) => String(c[0]));
const placesZadania = () => adresy().filter((u) => u.includes('places.googleapis.com'));

beforeEach(() => {
  B = d1Sqlite([
    '0010_rate_counters.sql',
    '0012_audyt_zdrowie.sql',
    '0013_audyt_zdrowie_places.sql',
  ]);
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      return new Response(
        JSON.stringify({
          success: token === 'good',
          hostname: 'mixturemarketing.pl',
          action: 'audit_run',
        }),
      );
    }
    if (u.startsWith('https://cloudflare-dns.com/')) {
      const type = new URL(u).searchParams.get('type');
      const answer = type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [];
      return new Response(JSON.stringify({ Status: 0, Answer: answer }), { status: 200 });
    }
    if (u.includes('pagespeedonline')) return new Response(JSON.stringify(PSI_OK));
    if (u.includes('places.googleapis')) {
      return new Response(JSON.stringify({ places: [{ rating: 4.8, userRatingCount: 120 }] }));
    }
    return new Response('<html><title>Firma</title></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function start(kv: KV, opts: { strumien: boolean; env?: Record<string, unknown> }) {
  const headers: Record<string, string> = { 'cf-connecting-ip': '9.9.9.9' };
  if (opts.strumien) headers.Accept = 'application/x-ndjson';
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: B.DB,
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      AUDIT_NA_ZYWO: '1',
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      ...opts.env,
    },
    body: { url: 'https://firma.pl', companyName: 'Firma', captcha_token: 'good' },
    headers,
  });
  return { ctx, p: (onRequestPost as unknown as Handler)(ctx as never) };
}

async function linie(res: Response): Promise<Record<string, unknown>[]> {
  const tekst = await res.text();
  return tekst
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}
const kroki = (ls: Record<string, unknown>[]) =>
  ls.filter((l) => l.type === 'step').map((l) => `${l.step}:${l.status}`);
const koncowa = (ls: Record<string, unknown>[]) =>
  ls[ls.length - 1] as { type: string; data: { client: Record<string, unknown> } };
const DZIS = () => kluczBudzetu(new Date());
/** Strumień i zapis zdarzenia zdrowia (waitUntil) do końca. */
async function doKonca(ctx: { _waitUntil?: Promise<unknown>[] }) {
  await Promise.all(ctx._waitUntil ?? []);
}

describe('MIX-2586 K1: przełącznik AUDIT_PLACES wyłączony — strumień bez kroku maps i 0 żądań Places', () => {
  it.each([undefined, '', '0', 'true', ' 1', '1 '])(
    'AUDIT_PLACES=%j: brak linii maps, 0 wywołań Places, licznik budżetu nietknięty, koszt Z11 = 0',
    async (v) => {
      const kv = createFakeKV();
      const s0 = start(kv, { strumien: true, env: { AUDIT_PLACES: v } });
      const ls = await linie(await s0.p);
      await doKonca(s0.ctx as never);
      expect(kroki(ls).sort()).toEqual(['html:ok', 'pre_psi:ok', 'psi:ok', 'score:ok']);
      expect(ls.some((l) => l.step === 'maps')).toBe(false);
      expect(koncowa(ls).type).toBe('result');
      expect(koncowa(ls).data.client.partial).toBeUndefined();
      // Liczba wywołań, nie tylko brak pól.
      expect(placesZadania()).toHaveLength(0);
      expect(
        fetchMock.mock.calls.filter((c) => String(c[0]).includes('googleapis.com/v1/places')),
      ).toHaveLength(0);
      expect(licznik(DZIS())).toBeNull();
      // K2: zdarzenie Z11 tego przebiegu: 0 wywołań Places, koszt 0.
      expect(zdarzenia()).toEqual([{ psi_wywolania: 1, places_wywolania: 0 }]);
      expect(kosztUsd(1, 0)).toBe(0);
    },
  );

  it('wyłączony, nazwa firmy pusta → też brak linii maps (nie „skipped”)', async () => {
    const s0 = start(createFakeKV(), { strumien: true });
    const ls = await linie(await s0.p);
    expect(ls.some((l) => l.step === 'maps')).toBe(false);
    expect(placesZadania()).toHaveLength(0);
  });

  it('droga JSON (stary kreator) przy wyłączonym: ocena firmy jak przed Z13 (1 żądanie, bez licznika)', async () => {
    const res = await start(createFakeKV(), { strumien: false }).p;
    expect(res.status).toBe(200);
    expect(placesZadania()).toHaveLength(1);
    expect(licznik(DZIS())).toBeNull();
  });
});

describe('R1: przełącznik AUDIT_PLACES=1 — krok maps w budżecie A15 (strumień i JSON)', () => {
  it.each([true, false])(
    'strumień=%s: budżet wolny → maps ok, licznik +1, koszt Z11 = 1 wywołanie',
    async (strumien) => {
      const kv = createFakeKV();
      const s0 = start(kv, { strumien, env: { AUDIT_PLACES: '1' } });
      const res = await s0.p;
      expect(res.status).toBe(200);
      if (strumien) {
        const ls = await linie(res);
        expect(kroki(ls)).toContain('maps:ok');
        expect(koncowa(ls).data.client.partial).toBeUndefined();
      } else {
        const j = (await res.json()) as { data: { client: Record<string, unknown> } };
        expect(j.data.client.partial).toBeUndefined();
      }
      await doKonca(s0.ctx as never);
      expect(licznik(DZIS())).toBe(1);
      expect(placesZadania()).toHaveLength(1);
      expect(zdarzenia()).toEqual([{ psi_wywolania: 1, places_wywolania: 1 }]);
      expect(kosztUsd(0, 1)).toBeGreaterThan(0);
    },
  );

  it.each([
    ['budżet wyczerpany (limit)', PLACES_DZIENNY_BUDZET],
    ['licznik nieczytelny', 'nie-liczba'],
  ])('%s → strumień: maps:error, wynik częściowy, 0 żądań Places', async (_n, wartosc) => {
    ustawLicznik(DZIS(), wartosc);
    const ls = await linie(
      await start(createFakeKV(), { strumien: true, env: { AUDIT_PLACES: '1' } }).p,
    );
    expect(kroki(ls)).toContain('maps:error');
    expect(kroki(ls)).not.toContain('maps:ok');
    const k = koncowa(ls);
    expect(k.type).toBe('result');
    expect(k.data.client.partial).toBe(true);
    expect(k.data.client.unavailable).toEqual(['reputation']);
    expect(placesZadania()).toEqual([]);
    expect(licznik(DZIS())).toBe(wartosc);
  });

  it('limit−1 zużyte → strumień: maps:ok i licznik = limit', async () => {
    ustawLicznik(DZIS(), PLACES_DZIENNY_BUDZET - 1);
    const ls = await linie(
      await start(createFakeKV(), { strumien: true, env: { AUDIT_PLACES: '1' } }).p,
    );
    expect(kroki(ls)).toContain('maps:ok');
    expect(licznik(DZIS())).toBe(PLACES_DZIENNY_BUDZET);
    expect(placesZadania()).toHaveLength(1);
  });

  it('budżet wyczerpany → JSON: wynik częściowy, 0 żądań Places', async () => {
    ustawLicznik(DZIS(), PLACES_DZIENNY_BUDZET);
    const res = await start(createFakeKV(), { strumien: false, env: { AUDIT_PLACES: '1' } }).p;
    expect(res.status).toBe(200);
    const j = (await res.json()) as { data: { client: Record<string, unknown> } };
    expect(j.data.client.partial).toBe(true);
    expect(j.data.client.unavailable).toEqual(['reputation']);
    expect(placesZadania()).toEqual([]);
  });
});
