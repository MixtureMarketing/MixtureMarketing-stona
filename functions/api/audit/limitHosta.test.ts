// MIX-2411 (SPEC-MIX-1315 Z5, forma A12): limit audytów na żywo na HOST CELU (ofiarę),
// niezależnie od IP. Próg: limit przechodzi, limit+1 = 429 z komunikatem; host liczony z
// adresu kanonicznego jak klucz cache (A13); awaria/uszkodzenie licznika = 503 (fail-closed).
// Każda forma ataku ma test i dozwolonego bliźniaka. Testy MIX-1324 zostają bez zmian.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost, LIVE_AUDITS_PER_HOST_PER_HOUR } from './run_audit';
import { AUDIT_CACHE_PREFIX, auditTargetHost } from '../_shared/auditCache';
import { HOST_LIMIT_MESSAGE, gateLimits, type GateStore } from '../_shared/publicGate';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

type Handler = (ctx: never) => Promise<Response>;
type KV = ReturnType<typeof createFakeKV>;

// MIX-2437 (A10): scrape przyjmuje tylko text/html — atrapa strony wysyła ten nagłówek jak prawdziwa strona.
const HTML_CT = { 'content-type': 'text/html; charset=utf-8' };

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
    categories: { performance: { score: 0.91 } },
  },
};

let fetchMock: ReturnType<typeof vi.fn>;
let errors: string[];

beforeEach(() => {
  errors = [];
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      // MIX-2441 (scalenie z Z4, A17): siteverify zwraca host i akcję; audyt sprawdza je ściśle.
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
      const Answer = type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [];
      return new Response(JSON.stringify({ Status: 0, Answer }));
    }
    if (u.includes('pagespeedonline')) return new Response(JSON.stringify(PSI_OK));
    if (u.includes('places.googleapis')) return new Response(JSON.stringify({ places: [] }));
    return new Response('<html><title>Firma</title></html>', { status: 200, headers: HTML_CT });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
    errors.push(a.map(String).join(' '));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type AuditJson = { status?: string; reason?: string; message?: string; source?: string };

async function run(
  kv: KV | undefined,
  url: string,
  ip: string,
  envOver: Record<string, unknown> = {},
) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      ...envOver,
    },
    body: { url, captcha_token: 'good' },
    headers: { 'cf-connecting-ip': ip },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as Handler)(ctx as never);
  await Promise.all(ctx._waitUntil);
  return { res, json: (await res.json()) as AuditJson };
}

/** Usuwa wpisy cache wyników — każde kolejne żądanie musi iść „na żywo” (przez liczniki). */
const dropCache = (kv: KV) => {
  for (const k of [...kv.store.keys()]) if (k.startsWith(AUDIT_CACHE_PREFIX)) kv.store.delete(k);
};
const psiCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('pagespeedonline'));
const hostKeys = (kv: KV) =>
  [...kv.store.keys()].filter((k) => k.startsWith('gate:audit-run:host:'));

/** Seria audytów tego samego celu z RÓŻNYCH IP (rotacja IP), bez cache między nimi. */
async function flood(kv: KV, urls: string[], envOver: Record<string, unknown> = {}) {
  const out: number[] = [];
  for (let i = 0; i < urls.length; i++) {
    out.push((await run(kv, urls[i], `5.6.7.${i + 1}`, envOver)).res.status);
    dropCache(kv);
  }
  return out;
}

describe('A12: limit na host celu — próg (run_audit)', () => {
  it('domyślny limit to 3 na godzinę', () => {
    expect(LIVE_AUDITS_PER_HOST_PER_HOUR).toBe(3);
  });

  it('atak: 4. audyt tej samej ofiary z 4. IP → 429 z komunikatem; 3 pierwsze → 200', async () => {
    const kv = createFakeKV();
    const s = await flood(kv, Array(3).fill('https://ofiara.pl/'));
    expect(s).toEqual([200, 200, 200]);
    const psiBefore = psiCalls().length;
    const fourth = await run(kv, 'https://ofiara.pl/', '5.6.7.99');
    expect(fourth.res.status).toBe(429);
    expect(fourth.json).toEqual({
      status: 'error',
      reason: 'limit hosta',
      message: HOST_LIMIT_MESSAGE,
    });
    expect(psiCalls().length).toBe(psiBefore); // 0 zapytań do Google przy odmowie
    expect(errors).toContain('[gate:audit-run] odmowa 429: limit hosta');
  });

  it('bliźniak: inny host po wyczerpaniu limitu ofiary → 200', async () => {
    const kv = createFakeKV();
    await flood(kv, Array(4).fill('https://ofiara.pl/'));
    expect((await run(kv, 'https://inna-firma.pl/', '5.6.7.50')).res.status).toBe(200);
  });

  it('4. żądanie o ten sam host, gdy wynik jest w cache → 200 z cache (bez licznika)', async () => {
    const kv = createFakeKV();
    await flood(kv, Array(2).fill('https://ofiara.pl/'));
    await run(kv, 'https://ofiara.pl/', '5.6.7.30'); // 3. audyt, wynik zostaje w cache
    const r = await run(kv, 'https://ofiara.pl/', '5.6.7.31');
    expect(r.res.status).toBe(200);
    expect(r.json.source).toBe('cache');
  });

  it('próg z env: AUDIT_HOST_LIMIT=1 → 1 przechodzi, 2. = 429; =2 → [200, 200, 429]', async () => {
    expect(
      await flood(createFakeKV(), Array(2).fill('https://a.pl/'), { AUDIT_HOST_LIMIT: '1' }),
    ).toEqual([200, 429]);
    expect(
      await flood(createFakeKV(), Array(3).fill('https://a.pl/'), { AUDIT_HOST_LIMIT: '2' }),
    ).toEqual([200, 200, 429]);
  });

  it('okno licznika hosta = 1 h: zapis z expirationTtl 3600 (zła wartość = czerwony)', async () => {
    const kv = createFakeKV();
    const ttl = new Map<string, unknown>();
    const { put } = kv;
    (kv as { put: unknown }).put = async (k: string, v: string, o?: unknown) => {
      ttl.set(k, o);
      return put(k, v);
    };
    await run(kv, 'https://ofiara.pl/', '5.6.7.1');
    expect(ttl.get('gate:audit-run:host:ofiara.pl')).toEqual({ expirationTtl: 3600 });
  });

  it('odmowa za host nie zjada budżetu dziennego (kolejność IP → host → doba)', async () => {
    const kv = createFakeKV();
    const env = { AUDIT_DAILY_BUDGET: '4' };
    expect(await flood(kv, Array(5).fill('https://ofiara.pl/'), env)).toEqual([
      200, 200, 200, 429, 429,
    ]);
    // 3 audyty zużyte, 4. slot budżetu wolny dla innego hosta.
    expect((await run(kv, 'https://inna.pl/', '5.6.8.1', env)).res.status).toBe(200);
    expect((await run(kv, 'https://trzecia.pl/', '5.6.8.2', env)).json.reason).toBe(
      'budżet dzienny',
    );
  });
});

describe('A12 × A13: warianty adresu nie omijają limitu hosta', () => {
  it.each([
    ['wielkie litery hosta', 'https://OFIARA.pl/'],
    ['kropka końcowa', 'https://ofiara.pl./'],
    ['port domyślny', 'https://ofiara.pl:443/'],
    ['parametr zapytania', 'https://ofiara.pl/?x=1'],
    ['fragment', 'https://ofiara.pl/#a'],
    ['inna ścieżka', 'https://ofiara.pl/oferta/'],
    ['http zamiast https', 'http://ofiara.pl/'],
  ])('atak: 3 audyty ofiara.pl, potem wariant (%s) → 429', async (_n, variant) => {
    const kv = createFakeKV();
    await flood(kv, ['https://ofiara.pl/', 'https://ofiara.pl/?x=2', 'https://Ofiara.PL/kontakt']);
    const r = await run(kv, variant, '5.6.7.200');
    expect(r.res.status).toBe(429);
    expect(r.json.reason).toBe('limit hosta');
    expect(hostKeys(kv)).toEqual(['gate:audit-run:host:ofiara.pl']);
  });

  it('bliźniak: subdomena www to osobny host (jak w kluczu cache) → 200', async () => {
    const kv = createFakeKV();
    await flood(kv, Array(3).fill('https://ofiara.pl/'));
    expect((await run(kv, 'https://www.ofiara.pl/', '5.6.7.201')).res.status).toBe(200);
  });
});

describe('A12: awaria licznika hosta = odmowa (fail-closed)', () => {
  it.each([
    ['tekst', 'abc'],
    ['ujemny', '-3'],
    ['ułamek', '1.5'],
  ])(
    'atak: uszkodzony licznik hosta (%s) → 503; bliźniak: liczba < limitu → 200',
    async (_n, bad) => {
      const kv = createFakeKV();
      kv.store.set('gate:audit-run:host:ofiara.pl', bad);
      const denied = await run(kv, 'https://ofiara.pl/', '5.6.7.1');
      expect(denied.res.status).toBe(503);
      expect(denied.json.reason).toBe('licznik: uszkodzony licznik');
      expect(psiCalls()).toHaveLength(0);
      kv.store.set('gate:audit-run:host:ofiara.pl', '2');
      expect((await run(kv, 'https://ofiara.pl/', '5.6.7.2')).res.status).toBe(200);
    },
  );

  it('atak: odczyt licznika hosta pada (KV) → 503, 0 zapytań Google', async () => {
    const kv = createFakeKV();
    const { get } = kv;
    kv.get = async (k: string, t?: 'json' | 'text') => {
      if (k.startsWith('gate:audit-run:host:')) throw new Error('KV GET failed');
      return get(k, t);
    };
    const r = await run(kv, 'https://ofiara.pl/', '5.6.7.1');
    expect(r.res.status).toBe(503);
    expect(r.json.reason).toBe('licznik: KV GET failed');
    expect(psiCalls()).toHaveLength(0);
  });

  it('atak: zapis licznika hosta pada (KV) → 503, 0 zapytań Google', async () => {
    const kv = createFakeKV();
    const { put } = kv;
    kv.put = async (k: string, v: string) => {
      if (k.startsWith('gate:audit-run:host:')) throw new Error('KV PUT failed: 429');
      return put(k, v);
    };
    const r = await run(kv, 'https://ofiara.pl/', '5.6.7.1');
    expect(r.res.status).toBe(503);
    expect(r.json.reason).toMatch(/^licznik: /);
    expect(psiCalls()).toHaveLength(0);
  });
});

describe('gateLimits: targetHost (jednostkowo)', () => {
  function memKv() {
    const store = new Map<string, string>();
    const ttl = new Map<string, unknown>();
    const kv: GateStore = {
      get: async (k) => store.get(k) ?? null,
      put: async (k, v, o) => {
        store.set(k, v);
        ttl.set(k, o);
      },
    };
    return { kv, store, ttl };
  }
  const req = (ip: string) =>
    new Request('https://mixturemarketing.pl/api/audit/run_audit', {
      method: 'POST',
      headers: { 'cf-connecting-ip': ip },
    });
  const limits = (key: string | null, limit = 3) => ({
    name: 't',
    ipLimit: 100,
    ipSalt: 'sol-testowa-skrotu-ip-0123456789abcdef',
    ipWindowSec: 3600,
    dailyBudget: 100,
    targetHost: { key, limit, windowSec: 3600 },
  });

  it('próg: limit=3 → 3× ok, 4. → 429 „limit hosta” (z różnych IP)', async () => {
    const { kv, store } = memKv();
    const r: unknown[] = [];
    for (let i = 0; i < 4; i++) r.push(await gateLimits(kv, req(`1.1.1.${i}`), limits('cel.pl')));
    expect(r.slice(0, 3)).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(r[3]).toEqual({
      ok: false,
      status: 429,
      reason: 'limit hosta',
      message: HOST_LIMIT_MESSAGE,
    });
    expect(store.get('gate:t:host:cel.pl')).toBe('3');
  });

  it('okno targetHost.windowSec trafia do TTL licznika hosta', async () => {
    const { kv, ttl } = memKv();
    await gateLimits(kv, req('1.1.1.1'), {
      ...limits('cel.pl'),
      targetHost: { key: 'cel.pl', limit: 3, windowSec: 1234 },
    });
    expect(ttl.get('gate:t:host:cel.pl')).toEqual({ expirationTtl: 1234 });
  });

  it('atak: host nieczytelny (null) → 503, licznik dzienny nietknięty', async () => {
    const { kv, store } = memKv();
    const r = await gateLimits(kv, req('1.1.1.1'), limits(null));
    expect(r).toMatchObject({ ok: false, status: 503, reason: 'licznik: host celu nieczytelny' });
    expect([...store.keys()].some((k) => k.includes(':day:'))).toBe(false);
  });

  it('bez targetHost zachowanie jak w MIX-1324 (brak klucza hosta)', async () => {
    const { kv, store } = memKv();
    const { targetHost: _t, ...plain } = limits('cel.pl');
    expect(await gateLimits(kv, req('1.1.1.1'), plain)).toEqual({ ok: true });
    expect([...store.keys()].some((k) => k.includes(':host:'))).toBe(false);
  });
});

describe('auditTargetHost: normalizacja jak w kluczu cache', () => {
  it.each([
    ['https://FIRMA.pl/', 'firma.pl'],
    ['https://firma.pl./', 'firma.pl'],
    ['https://firma.pl:443/a?x=1#b', 'firma.pl'],
    ['http://firma.pl', 'firma.pl'],
    ['https://www.firma.pl/', 'www.firma.pl'],
    ['https://żółw.pl/', 'xn--w-uga1v8h.pl'],
    ['https://[2606:4700::1111]/', '[2606:4700::1111]'],
  ])('%s → %s', (url, host) => {
    expect(auditTargetHost(url)).toBe(host);
  });

  it.each([
    ['nie-URL', 'nie adres'],
    ['pusta etykieta', 'https://a..pl/'],
    ['za długi host', `https://${'a.'.repeat(130)}pl/`],
  ])('atak: %s → null (wołający odmawia)', (_n, url) => {
    expect(auditTargetHost(url)).toBeNull();
  });

  // Granica długości: 253 znaki = host, 254 = null (nie parser, tylko allowlista długości).
  const h253 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;
  const h254 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}`;
  it('granica: host 253 znaki → host; 254 znaki → null', () => {
    expect(h253).toHaveLength(253);
    expect(h254).toHaveLength(254);
    expect(new URL(`https://${h254}/`).hostname).toBe(h254);
    expect(auditTargetHost(`https://${h253}/`)).toBe(h253);
    expect(auditTargetHost(`https://${h254}/`)).toBeNull();
  });
});
