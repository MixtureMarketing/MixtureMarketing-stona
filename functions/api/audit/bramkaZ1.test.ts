// MIX-2409 (SPEC-MIX-1315 Z1): formy ataku A7 (własne hosty) i A13 (warianty adresu a klucz
// cache) na publicznym endpointcie audytu. Każda forma ma test ataku i dozwolonego bliźniaka;
// przy odmowie liczymy WSZYSTKIE wywołania fetch (szpieg na globalnym fetch) — ma być 0.
// Runda 2 / MIX-2424: opcjonalna lista dodatkowa AUDYT_HOSTY_WLASNE_DOD (brak = bez 503),
// niepoprawny wpis = 503 (fail-closed), lista tylko z ownHostsFor (bez wartości domyślnej).
// Tu tylko neutralne hosty przykładowe; prawdziwa lista z config/audytHostyWlasne.json (także
// w paczce esbuild): tests/audit/hostyWlasneDod.test.ts.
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
  normalizeOwnHost,
  ownHostsFor,
  safePublicFetch,
} from '../_shared/publicUrl';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

/** Pełna lista (OWN_HOSTS + plik + zmienna); błąd konfiguracji = wyjątek w teście. */
const full = (envRaw?: unknown) => {
  const r = ownHostsFor(envRaw);
  if (!r.ok) throw new Error(r.error);
  return r.hosts;
};
const OWN = full();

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
// Odpowiedzi scrape per URL (przekierowania); brak wpisu = strona HTML 200.
let pages: Record<string, { status: number; location?: string }>;

beforeEach(() => {
  pages = {};
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      // MIX-2410 (A17): siteverify zwraca host i akcję; audyt sprawdza je ściśle.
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
    const p = pages[u];
    if (p) {
      return new Response('', {
        status: p.status,
        headers: p.location ? { location: p.location } : {},
      });
    }
    return new Response('<html><title>Firma</title></html>', { status: 200, headers: HTML_CT });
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

// Dodatkowe własne hosty (neutralne przykłady) — w środowisku jak w panelu Pages.
const EXTRA = 'wlasny-przyklad.example,drugi.wlasny.test';

async function run(kv: KV, url: string, envOver: Record<string, unknown> = {}) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: EXTRA,
      ...envOver,
    },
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
          assertNotOwnHost(new URL(url), OWN);
        } catch (e) {
          expect(e).toBeInstanceOf(UnsafeUrlError);
          reason = (e as UnsafeUrlError).reason;
        }
        expect(reason).toBe('własny host');
      }
    }
    expect(isOwnHost('firma.pl', OWN)).toBe(false);
    expect(isOwnHost('pages.dev', OWN)).toBe(false);
    expect(() => assertNotOwnHost(new URL('https://firma.pl/'), OWN)).not.toThrow();
  });

  it('assertPublicUrl (każdy skok): własny host → odmowa bez DNS; assertUrlShape zostaje kontrolą kształtu', async () => {
    const f = vi.fn();
    await expect(
      assertPublicUrl('https://dev.mixturemarketing-stona.pages.dev/', f, OWN),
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
    // PSI dostaje adres w parametrze `url=` ZAKODOWANYM (utm_source%3D…): sprawdzamy obie formy.
    const psi = calledUrls().filter((u) => u.includes('pagespeedonline'));
    expect(psi.length).toBeGreaterThan(0);
    for (const u of psi) {
      expect(u).not.toContain('utm_source%3D');
      expect(new URL(u).searchParams.get('url')).toBe('https://firma.pl/oferta');
    }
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

describe('A7 r2: dodatkowe własne hosty z AUDYT_HOSTY_WLASNE_DOD (MIX-2409)', () => {
  it.each([
    ['host z listy', 'https://wlasny-przyklad.example/'],
    ['wielkie litery i kropka końcowa', 'HTTPS://WLASNY-PRZYKLAD.EXAMPLE./api/'],
    ['poddomena', 'https://panel.wlasny-przyklad.example/'],
    ['drugi wpis listy', 'https://drugi.wlasny.test/x'],
    ['poddomena drugiego wpisu', 'https://a.b.drugi.wlasny.test/'],
    ['host z kodu nadal odrzucony (scalenie, nie zamiana)', 'https://mixturemarketing.pl/'],
  ])('atak: %s → 400, 0 żądań, 0 operacji KV', async (_n, url) => {
    const kv = createFakeKV();
    const { res, json } = await run(kv, url);
    expect(res.status).toBe(400);
    expect(json.reason).toBe('url');
    expect(fetchMock).toHaveBeenCalledTimes(0);
    expect(kv.ops).toEqual({ get: 0, put: 0, delete: 0 });
  });

  it.each([
    ['rodzic wpisu (wpis to poddomena)', 'https://wlasny.test/'],
    ['nazwa z wpisem jako przedrostkiem', 'https://wlasny-przyklad.example.firma.pl/'],
    ['sufiks bez kropki', 'https://niewlasny-przyklad.example/'],
  ])('bliźniak: %s → 200 (pomiar idzie)', async (_n, url) => {
    const { res } = await run(createFakeKV(), url);
    expect(res.status).toBe(200);
    expect(googleCalls().length).toBeGreaterThan(0);
  });

  it.each([
    ['host z listy', 'https://wlasny-przyklad.example/api/admin'],
    ['poddomena, wielkie litery, kropka', 'https://A.WLASNY-PRZYKLAD.EXAMPLE./x'],
  ])('atak: przekierowanie na %s → scrape tam nie idzie', async (_n, location) => {
    pages['https://firma.pl/'] = { status: 302, location };
    const { res, json } = await run(createFakeKV(), 'https://firma.pl/');
    expect(res.status).toBe(200);
    expect(json.partial).toBe(true);
    expect(calledUrls()).toContain('https://firma.pl/');
    expect(calledUrls().some((u) => u.toLowerCase().includes('wlasny-przyklad.example'))).toBe(
      false,
    );
  });

  it('bliźniak: przekierowanie na cudzy host → scrape idzie dalej', async () => {
    pages['https://firma.pl/'] = { status: 302, location: 'https://www.firma.pl/' };
    const { json } = await run(createFakeKV(), 'https://firma.pl/');
    expect(json.partial).toBeFalsy();
    expect(calledUrls()).toContain('https://www.firma.pl/');
  });

  it('normalizacja wpisów zmiennej: wielkie litery, kropka końcowa, spacje, IDN → punycode', async () => {
    const raw = ' WLASNY-PRZYKLAD.EXAMPLE. , żabka-własna.example';
    const own = full(raw);
    // Początek: lista z kodu; koniec: wpisy zmiennej (środek to plik config, sprawdzany w tests/).
    expect(own.slice(0, OWN_HOSTS.length)).toEqual([...OWN_HOSTS]);
    expect(own.slice(-2)).toEqual([
      'wlasny-przyklad.example',
      new URL('https://żabka-własna.example/').hostname,
    ]);
    expect(own.length).toBe(OWN.length + 2);
    const env = { AUDYT_HOSTY_WLASNE_DOD: raw };
    for (const url of ['https://wlasny-przyklad.example/', 'https://żabka-własna.example/']) {
      const { res } = await run(createFakeKV(), url, env);
      expect(res.status).toBe(400);
    }
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it.each([
    ['gwiazdka', '*.a.example'],
    ['schemat', 'https://a.example'],
    ['port', 'a.example:443'],
    ['ścieżka', 'a.example/x'],
    ['dane logowania', 'u@a.example'],
    ['jedna etykieta', 'example'],
    ['pusta etykieta', 'a..example'],
    ['pusty', '  '],
    ['IPv6', '[::1]'],
  ])('normalizeOwnHost: %s → null', (_n, entry) => {
    expect(normalizeOwnHost(entry)).toBeNull();
  });

  it('normalizeOwnHost: postać jak checkedHostname (małe litery, bez kropki, punycode)', () => {
    expect(normalizeOwnHost(' Panel.Example. ')).toBe('panel.example');
    expect(normalizeOwnHost('żabka.example')).toBe('xn--abka-99a.example');
    expect(normalizeOwnHost('ｐａｎｅｌ.example')).toBe('panel.example');
  });

  it('assertPublicUrl i safePublicFetch z listą: host z listy = odmowa przed DNS i fetch', async () => {
    const own = full(EXTRA);
    const f = vi.fn();
    await expect(assertPublicUrl('https://x.drugi.wlasny.test/', f, own)).rejects.toThrow(
      'własny host',
    );
    await expect(safePublicFetch('https://WLASNY-PRZYKLAD.EXAMPLE./', {}, f, own)).rejects.toThrow(
      'własny host',
    );
    expect(f).toHaveBeenCalledTimes(0);
    expect(isOwnHost('panel.wlasny-przyklad.example', own)).toBe(true);
    expect(isOwnHost('panel.wlasny-przyklad.example', OWN)).toBe(false);
  });
});

describe('MIX-2424 K1: brak AUDYT_HOSTY_WLASNE_DOD to NIE 503 (lista z pliku w paczce)', () => {
  it.each([
    ['brak zmiennej', undefined],
    ['null', null],
    ['pusta', ''],
    ['same spacje', '   '],
  ])('%s → 200, pomiar idzie', async (_n, v) => {
    const { res } = await run(createFakeKV(), 'https://firma.pl/', { AUDYT_HOSTY_WLASNE_DOD: v });
    expect(res.status).toBe(200);
    expect(googleCalls().length).toBeGreaterThan(0);
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('odmowa 503'));
  });

  it('brak zmiennej: host z kodu nadal 400, 0 żądań, 0 KV', async () => {
    const kv = createFakeKV();
    const { res } = await run(kv, 'https://panel.mixturemarketing.pl/', {
      AUDYT_HOSTY_WLASNE_DOD: undefined,
    });
    expect(res.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(0);
    expect(kv.ops).toEqual({ get: 0, put: 0, delete: 0 });
  });

  it('ownHostsFor: brak/pusta zmienna = kod + plik; zmienna dokleja wpisy bez powtórzeń', () => {
    for (const v of [undefined, null, '', ' ']) expect(full(v)).toEqual(OWN);
    expect(OWN.slice(0, OWN_HOSTS.length)).toEqual([...OWN_HOSTS]);
    expect(OWN.length).toBeGreaterThan(OWN_HOSTS.length); // plik config niepusty
    expect(full('a.example,A.EXAMPLE.,mixturemarketing.pl')).toEqual([...OWN, 'a.example']);
  });
});

describe('MIX-2424 K2: niepoprawny wpis w zmiennej = 503 (fail-closed), nie pominięty', () => {
  it.each([
    ['jeden zły wśród dobrych (gwiazdka)', '*.zly.example, ok.example'],
    ['schemat', 'ok.example,https://b.example'],
    ['port', 'c.example:8443'],
    ['ścieżka', 'ok.example,d.example/x'],
    ['dane logowania', 'u@e.example'],
    ['jedna etykieta', 'zly6'],
    ['pusty wpis w środku', 'a.example,,b.example'],
    ['przecinek na końcu', 'a.example,'],
    ['same spacje i przecinki', ' , ,'],
    ['nie-tekst', 42],
    ['tablica zamiast tekstu', ['a.example']],
  ])('%s → 503, 0 żądań (Turnstile, DNS, scrape, PSI), 0 KV', async (_n, v) => {
    const kv = createFakeKV();
    const { res, json } = await run(kv, 'https://firma.pl/', { AUDYT_HOSTY_WLASNE_DOD: v });
    expect(res.status).toBe(503);
    expect(json).toEqual({
      status: 'error',
      message: 'Audyt jest chwilowo niedostępny. Spróbuj później.',
    });
    expect(fetchMock).toHaveBeenCalledTimes(0);
    expect(kv.ops).toEqual({ get: 0, put: 0, delete: 0 });
    expect(kv.store.size).toBe(0);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\[gate:audit-run\] odmowa 503: lista własnych hostów: AUDYT_HOSTY_WLASNE_DOD: /,
      ),
    );
  });

  it('ownHostsFor: komunikat wskazuje źródło i wpis', () => {
    expect(ownHostsFor('ok.example,*.zly.example')).toEqual({
      ok: false,
      error: 'AUDYT_HOSTY_WLASNE_DOD: niepoprawny wpis "*.zly.example"',
    });
    expect(ownHostsFor(7)).toEqual({
      ok: false,
      error: 'AUDYT_HOSTY_WLASNE_DOD: nie jest tekstem',
    });
  });
});

describe('MIX-2424 K3: bez listy domyślnej — tylko lista z ownHostsFor', () => {
  const OBCE: [string, unknown][] = [
    ['brak listy', undefined],
    ['same OWN_HOSTS', OWN_HOSTS],
    ['kopia pełnej listy (nie z ownHostsFor)', [...OWN]],
    ['pusta tablica', []],
  ];

  it.each(OBCE)(
    '%s → UnsafeUrlError przed DNS i fetch (każda funkcja kontroli)',
    async (_n, own) => {
      const f = vi.fn();
      const o = own as typeof OWN;
      const komunikat = 'brak pełnej listy własnych hostów';
      expect(() => isOwnHost('firma.pl', o)).toThrow(komunikat);
      expect(() => assertNotOwnHost(new URL('https://firma.pl/'), o)).toThrow(komunikat);
      await expect(assertPublicUrl('https://firma.pl/', f, o)).rejects.toThrow(komunikat);
      await expect(safePublicFetch('https://firma.pl/', {}, f, o)).rejects.toThrow(komunikat);
      expect(f).toHaveBeenCalledTimes(0);
    },
  );

  it('żadna funkcja kontroli nie ma parametru domyślnego (Function.length = liczba parametrów)', () => {
    expect(isOwnHost.length).toBe(2);
    expect(assertNotOwnHost.length).toBe(2);
    expect(assertPublicUrl.length).toBe(3);
    expect(safePublicFetch.length).toBe(4);
  });
});
