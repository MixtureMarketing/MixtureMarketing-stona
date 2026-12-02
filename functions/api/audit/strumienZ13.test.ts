import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from './run_audit';
import { PLACES_DZIENNY_BUDZET, PREFIKS_BUDZETU, kluczBudzetu } from './_gdzieWGoogle';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

/**
 * MIX-2532 r2 (R1): Z13 na drodze strumienia Z7 (NDJSON) i JSON. Jedyny ślad Z13 w `run_audit`
 * to budżet Places (A15) przy ocenie firmy, czyli krok `maps` (spec E2 „Szukam firmy w Mapach
 * Google”). Przełącznik wyłączony: kroki dokładnie jak w Z7, licznik budżetu nietknięty, żadnych
 * żądań poza tymi sprzed Z13 (0 do „Gdzie jesteś w Google”). Włączony: krok `maps` zużywa 1 z
 * budżetu; budżet wyczerpany albo licznik nieczytelny = linia `maps:error` i 0 żądań do Places.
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

let fetchMock: ReturnType<typeof vi.fn>;
const adresy = () => fetchMock.mock.calls.map((c) => String(c[0]));
const placesZadania = () => adresy().filter((u) => u.includes('places.googleapis.com'));

beforeEach(() => {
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
      DB: {},
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      AUDIT_NA_ZYWO: '1',
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      ...opts.env,
    },
    body: { url: 'https://firma.pl', companyName: 'Firma', captcha_token: 'good' },
    headers,
  });
  return (onRequestPost as unknown as Handler)(ctx as never);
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
const kluczeBudzetu = (kv: KV) => [...kv.store.keys()].filter((k) => k.startsWith(PREFIKS_BUDZETU));
const DZIS = () => kluczBudzetu(new Date());

describe('R1: przełącznik AUDIT_PLACES wyłączony — strumień bez śladu Z13', () => {
  it.each([undefined, '', '0', 'true'])(
    'AUDIT_PLACES=%j: kroki dokładnie jak w Z7, licznik budżetu nietknięty, 1 żądanie Places (ocena sprzed Z13)',
    async (v) => {
      const kv = createFakeKV();
      // Pełny budżet: gdyby wyłączony przełącznik czytał licznik, ocena firmy by przepadła.
      kv.store.set(DZIS(), String(PLACES_DZIENNY_BUDZET));
      const ls = await linie(await start(kv, { strumien: true, env: { AUDIT_PLACES: v } }));
      expect(kroki(ls).sort()).toEqual(
        ['html:ok', 'maps:ok', 'pre_psi:ok', 'psi:ok', 'score:ok'].sort(),
      );
      expect(koncowa(ls).type).toBe('result');
      expect(koncowa(ls).data.client.partial).toBeUndefined();
      expect(kv.store.get(DZIS())).toBe(String(PLACES_DZIENNY_BUDZET));
      expect(kluczeBudzetu(kv)).toEqual([DZIS()]);
      expect(placesZadania()).toEqual(['https://places.googleapis.com/v1/places:searchText']);
      // Ani jednego żądania z hasłami „Gdzie jesteś w Google” (to osobny endpoint, wyłączony).
      for (const c of fetchMock.mock.calls) {
        expect(String(c[1]?.body ?? '')).not.toMatch(/Rzesz|hydraulik/);
      }
    },
  );
});

describe('R1: przełącznik AUDIT_PLACES=1 — krok maps w budżecie A15 (strumień i JSON)', () => {
  it.each([true, false])('strumień=%s: budżet wolny → maps ok, licznik +1', async (strumien) => {
    const kv = createFakeKV();
    const res = await start(kv, { strumien, env: { AUDIT_PLACES: '1' } });
    expect(res.status).toBe(200);
    if (strumien) {
      const ls = await linie(res);
      expect(kroki(ls)).toContain('maps:ok');
      expect(koncowa(ls).data.client.partial).toBeUndefined();
    } else {
      const j = (await res.json()) as { data: { client: Record<string, unknown> } };
      expect(j.data.client.partial).toBeUndefined();
    }
    expect(kv.store.get(DZIS())).toBe('1');
    expect(placesZadania()).toHaveLength(1);
  });

  it.each([
    ['budżet wyczerpany (limit)', String(PLACES_DZIENNY_BUDZET)],
    ['licznik nieczytelny', 'nie-liczba'],
  ])('%s → strumień: maps:error, wynik częściowy, 0 żądań Places', async (_n, licznik) => {
    const kv = createFakeKV();
    kv.store.set(DZIS(), licznik);
    const ls = await linie(await start(kv, { strumien: true, env: { AUDIT_PLACES: '1' } }));
    expect(kroki(ls)).toContain('maps:error');
    expect(kroki(ls)).not.toContain('maps:ok');
    const k = koncowa(ls);
    expect(k.type).toBe('result');
    expect(k.data.client.partial).toBe(true);
    expect(k.data.client.unavailable).toEqual(['reputation']);
    expect(placesZadania()).toEqual([]);
    expect(kv.store.get(DZIS())).toBe(licznik);
  });

  it('limit−1 zużyte → strumień: maps:ok i licznik = limit', async () => {
    const kv = createFakeKV();
    kv.store.set(DZIS(), String(PLACES_DZIENNY_BUDZET - 1));
    const ls = await linie(await start(kv, { strumien: true, env: { AUDIT_PLACES: '1' } }));
    expect(kroki(ls)).toContain('maps:ok');
    expect(kv.store.get(DZIS())).toBe(String(PLACES_DZIENNY_BUDZET));
    expect(placesZadania()).toHaveLength(1);
  });

  it('budżet wyczerpany → JSON: wynik częściowy, 0 żądań Places', async () => {
    const kv = createFakeKV();
    kv.store.set(DZIS(), String(PLACES_DZIENNY_BUDZET));
    const res = await start(kv, { strumien: false, env: { AUDIT_PLACES: '1' } });
    expect(res.status).toBe(200);
    const j = (await res.json()) as { data: { client: Record<string, unknown> } };
    expect(j.data.client.partial).toBe(true);
    expect(j.data.client.unavailable).toEqual(['reputation']);
    expect(placesZadania()).toEqual([]);
  });
});
