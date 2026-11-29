// MIX-2409 (SPEC-MIX-1315 Z1): formy ataku A7 (własne hosty) i A13 (warianty adresu a klucz
// cache) na publicznym endpointcie audytu. Każda forma ma test ataku i dozwolonego bliźniaka;
// przy odmowie liczymy WSZYSTKIE wywołania fetch (szpieg na globalnym fetch) — ma być 0.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from './run_audit';
import { AUDIT_CACHE_PREFIX, auditCacheKey, canonicalAuditUrl } from '../_shared/auditCache';
import {
  OWN_HOSTS,
  UnsafeUrlError,
  assertNotOwnHost,
  assertPublicUrl,
  assertUrlShape,
  isOwnHost,
} from '../_shared/publicUrl';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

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
    categories: { performance: { score: 0.91 } },
  },
};

let fetchMock: ReturnType<typeof vi.fn>;
// Odpowiedzi scrape per URL (przekierowania); brak wpisu = strona HTML 200.
let pages: Record<string, { status: number; location?: string }>;

beforeEach(() => {
  pages = {};
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      return new Response(JSON.stringify({ success: token === 'good' }));
    }
    if (u.startsWith('https://cloudflare-dns.com/')) {
      const type = new URL(u).searchParams.get('type');
      const Answer = type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [];
      return new Response(JSON.stringify({ Status: 0, Answer }));
    }
    if (u.includes('pagespeedonline')) return new Response(JSON.stringify(PSI_OK));
    if (u.includes('places.googleapis')) return new Response(JSON.stringify({ places: [] }));
    const p = pages[u];
    if (p) {
      return new Response('', {
        status: p.status,
        headers: p.location ? { location: p.location } : {},
      });
    }
    return new Response('<html><title>Firma</title></html>', { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type AuditJson = {
  reason?: string;
  source?: string;
  partial?: boolean;
  data?: { client?: { url?: string } };
};

async function run(kv: KV, url: string) {
  const ctx = fnContext({
    env: { CACHE: kv, GOOGLE_BACKEND_KEY: 'key', DB: {}, TURNSTILE_SECRET: 'secret' },
    body: { url, captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as Handler)(ctx as never);
  await Promise.all(ctx._waitUntil);
  return { res, json: (await res.json()) as AuditJson };
}

const calledUrls = () => fetchMock.mock.calls.map(([u]) => String(u));
const googleCalls = () => calledUrls().filter((u) => u.includes('googleapis'));
const cacheKeys = (kv: KV) => [...kv.store.keys()].filter((k) => k.startsWith(AUDIT_CACHE_PREFIX));

describe('A7: własne hosty (MIX-2409)', () => {
  it.each([
    ['nasze API admina', 'https://mixturemarketing.pl/api/admin/leads'],
    ['panel', 'https://mixturemarketing.pl/admin/'],
    ['strona główna', 'https://mixturemarketing.pl/'],
    ['www', 'https://www.mixturemarketing.pl/'],
    ['wielkie litery i kropka końcowa', 'HTTPS://MIXTUREMARKETING.PL./api/'],
    ['port 443 jawnie', 'https://mixturemarketing.pl:443/api/'],
    ['http', 'http://mixturemarketing.pl/api/'],
    ['bez schematu', 'mixturemarketing.pl/api/admin'],
    ['znaki pełnej szerokości (IDN → ASCII)', 'https://ｍｉｘｔｕｒｅｍａｒｋｅｔｉｎｇ.pl/api/'],
    ['główny adres Pages', 'https://mixturemarketing-stona.pages.dev/api/admin/x'],
    ['alias Preview dev', 'https://dev.mixturemarketing-stona.pages.dev/'],
    ['wdrożenie hashowe', 'https://abcd1234.mixturemarketing-stona.pages.dev/api/'],
  ])('atak: %s → 400, 0 żądań wychodzących (także Turnstile i DNS)', async (_n, url) => {
    const kv = createFakeKV();
    const { res, json } = await run(kv, url);
    expect(res.status).toBe(400);
    expect(json.reason).toBe('url');
    expect(fetchMock).toHaveBeenCalledTimes(0);
    expect(cacheKeys(kv)).toHaveLength(0);
  });

  it.each([
    ['inna domena z naszą nazwą w środku', 'https://notmixturemarketing.pl/'],
    ['nasza nazwa jako poddomena cudzej', 'https://mixturemarketing.pl.firma.com/'],
    ['cudzy projekt Pages', 'https://inny-projekt.pages.dev/'],
    ['sufiks bez kropki przed nazwą', 'https://xmixturemarketing-stona.pages.dev/'],
  ])('bliźniak: %s → 200 (pomiar idzie)', async (_n, url) => {
    const { res } = await run(createFakeKV(), url);
    expect(res.status).toBe(200);
    expect(googleCalls().length).toBeGreaterThan(0);
  });

  it('atak: publiczna strona przekierowuje na nasze API → scrape nie idzie do naszego hosta', async () => {
    pages['https://firma.pl/'] = {
      status: 302,
      location: 'https://mixturemarketing.pl/api/admin/leads',
    };
    const { res, json } = await run(createFakeKV(), 'https://firma.pl/');
    expect(res.status).toBe(200);
    expect(json.partial).toBe(true);
    expect(calledUrls().some((u) => new URL(u).hostname.endsWith('mixturemarketing.pl'))).toBe(
      false,
    );
  });

  it('assertNotOwnHost: każdy host z OWN_HOSTS i jego poddomena = odmowa „własny host”', () => {
    for (const own of OWN_HOSTS) {
      for (const url of [`https://${own}/`, `https://a.b.${own}./x`]) {
        let reason = '';
        try {
          assertNotOwnHost(new URL(url));
        } catch (e) {
          expect(e).toBeInstanceOf(UnsafeUrlError);
          reason = (e as UnsafeUrlError).reason;
        }
        expect(reason).toBe('własny host');
      }
    }
    expect(isOwnHost('firma.pl')).toBe(false);
    expect(isOwnHost('pages.dev')).toBe(false);
    expect(() => assertNotOwnHost(new URL('https://firma.pl/'))).not.toThrow();
  });

  it('assertPublicUrl (każdy skok): własny host → odmowa bez DNS; assertUrlShape zostaje kontrolą kształtu', async () => {
    const f = vi.fn();
    await expect(
      assertPublicUrl('https://dev.mixturemarketing-stona.pages.dev/', f),
    ).rejects.toThrow('własny host');
    expect(f).toHaveBeenCalledTimes(0);
    // MIX-1395 pilnuje, że kształt www.mixturemarketing.pl jest poprawny — odmowę daje A7.
    expect(() => assertUrlShape('https://www.mixturemarketing.pl/')).not.toThrow();
  });
});

describe('A13: warianty adresu = jeden klucz cache (MIX-2409)', () => {
  const VARIANTS = [
    'https://firma.pl/oferta',
    'https://FIRMA.pl/oferta',
    'https://firma.pl./oferta',
    'https://firma.pl:443/oferta',
    'https://firma.pl/oferta/',
    'https://firma.pl/oferta#cennik',
    'https://firma.pl/oferta?x=1',
    'https://firma.pl/oferta?utm_source=a&x=2#b',
    'https://Firma.PL.:443/oferta//?x=3#c',
  ];

  it('wszystkie warianty mają ten sam klucz i ten sam adres kanoniczny', async () => {
    const keys = new Set(await Promise.all(VARIANTS.map((v) => auditCacheKey(v))));
    expect(keys.size).toBe(1);
    expect(new Set(VARIANTS.map(canonicalAuditUrl))).toEqual(new Set(['https://firma.pl/oferta']));
  });

  it('adres już kanoniczny ma ten sam klucz co przed zmianą (wpisy v9 nadal trafiają)', async () => {
    const { sha256Hex } = await import('../_shared/security');
    expect(await auditCacheKey('https://firma.pl/')).toBe(
      `${AUDIT_CACHE_PREFIX}${await sha256Hex('https://firma.pl/')}`,
    );
  });

  it('bliźniaki: inna ścieżka, inna wielkość liter ścieżki, inny schemat → osobne klucze', async () => {
    const base = await auditCacheKey('https://firma.pl/oferta');
    for (const other of [
      'https://firma.pl/kontakt',
      'https://firma.pl/Oferta',
      'http://firma.pl/oferta',
      'https://firma.pl:8443/oferta',
      'https://sklep.firma.pl/oferta',
    ]) {
      expect(await auditCacheKey(other)).not.toBe(base);
    }
  });

  it('atak: drugi wariant tego samego adresu → wynik z cache, 0 nowych zapytań Google', async () => {
    const kv = createFakeKV();
    const first = await run(kv, 'https://firma.pl/oferta?utm_source=kampania#top');
    expect(first.res.status).toBe(200);
    expect(first.json.data?.client?.url).toBe('https://firma.pl/oferta');
    expect(cacheKeys(kv)).toHaveLength(1);
    // Pomiar szedł pod adres kanoniczny, nie pod wariant z parametrami.
    expect(calledUrls()).toContain('https://firma.pl/oferta');
    expect(calledUrls().some((u) => u.includes('utm_source=kampania'))).toBe(false);
    fetchMock.mockClear();
    for (const v of ['https://FIRMA.pl./oferta/', 'https://firma.pl:443/oferta?x=2#a']) {
      const again = await run(kv, v);
      expect(again.res.status).toBe(200);
      expect(again.json.source).toBe('cache');
    }
    expect(googleCalls()).toHaveLength(0);
    expect(cacheKeys(kv)).toHaveLength(1);
  });

  it('bliźniak: inna ścieżka tego samego hosta → nowy pomiar, osobny wpis', async () => {
    const kv = createFakeKV();
    await run(kv, 'https://firma.pl/oferta');
    fetchMock.mockClear();
    const other = await run(kv, 'https://firma.pl/kontakt');
    expect(other.json.source).toBeUndefined();
    expect(googleCalls().length).toBeGreaterThan(0);
    expect(cacheKeys(kv)).toHaveLength(2);
  });
});
