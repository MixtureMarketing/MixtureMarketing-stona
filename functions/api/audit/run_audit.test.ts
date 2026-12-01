import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  onRequestPost,
  TIMEOUTS_MS,
  PSI_RETRY_DELAY_MS,
  PSI_DIAG_KEY,
  PSI_DIAG_OK_KEY,
  PSI_DIAG_TTL,
  psiErrorReason,
  psiReasonCode,
  recordPsiDiag,
  isMissingAlt,
  isStructuredDataType,
} from './run_audit';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { safeHttpUrl, sha256Hex } from '../_shared/security';
import { AUDIT_CACHE_PREFIX, auditCacheKey } from '../_shared/auditCache';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';
import { zeSzczegolami } from '../../../tests/helpers/szczegolyAudytu';

type Handler = (ctx: never) => Promise<Response>;

// HTMLRewriter istnieje tylko w runtime Workers — w teście przepuszczamy HTML bez zmian
// (scrape „się udaje”, ale bez wykrytych elementów).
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
// places:searchText (wyszukiwanie po nazwie firmy) zwraca listę
const PLACES_OK = { places: [{ rating: 4.8, userRatingCount: 120 }] };

type Behaviour = 'ok' | 'reject' | 'hang' | 'http500' | 'http403';
let behaviour: Record<'scrape' | 'psi' | 'places', Behaviour>;
let fetchMock: ReturnType<typeof vi.fn>;
// DNS (DoH): host → adresy; brak wpisu = publiczny 93.184.216.34. 'FAIL' = awaria DNS.
let dns: Record<string, string[] | 'FAIL'>;
// Odpowiedzi scrape per URL (przekierowania); brak wpisu = strona HTML 200.
let pages: Record<string, { status: number; location?: string }>;
// Treść strony zwracana przez scrape (MIX-2200: fragmenty prawdziwych stron).
const DEFAULT_HTML = '<html><title>Firma</title></html>';
let scrapeHtml = DEFAULT_HTML;

function respond(kind: 'scrape' | 'psi' | 'places', init?: RequestInit): Promise<Response> {
  const b = behaviour[kind];
  if (b === 'reject') return Promise.reject(new TypeError('network error (DNS/TLS)'));
  if (b === 'http500') return Promise.resolve(new Response('err', { status: 500 }));
  if (b === 'http403') return Promise.resolve(new Response('forbidden', { status: 403 }));
  if (b === 'hang') {
    // Odpowiada dopiero na abort z AbortSignal.timeout — bez timeoutu wisiałby wiecznie.
    return new Promise((_, rej) => {
      const s = init?.signal;
      if (s?.aborted) return rej(s.reason);
      s?.addEventListener('abort', () => rej(s.reason));
    });
  }
  const body = kind === 'scrape' ? scrapeHtml : JSON.stringify(kind === 'psi' ? PSI_OK : PLACES_OK);
  // MIX-2437 (A10): scrape przyjmuje tylko text/html — strona odpowiada jak prawdziwa.
  const headers = kind === 'scrape' ? { 'content-type': 'text/html; charset=utf-8' } : undefined;
  return Promise.resolve(new Response(body, { status: 200, headers }));
}

function doh(u: URL): Response {
  const name = u.searchParams.get('name') ?? '';
  const type = u.searchParams.get('type');
  const entry = dns[name];
  if (entry === 'FAIL') return new Response('fail', { status: 502 });
  const addrs = entry ?? ['93.184.216.34'];
  const want = type === 'A' ? 1 : 28;
  const isV6 = (a: string) => a.includes(':');
  const answer = addrs
    .filter((a) => (want === 28 ? isV6(a) : !isV6(a)))
    .map((data) => ({ type: want, data }));
  return new Response(JSON.stringify({ Status: 0, Answer: answer }), { status: 200 });
}

const isGate = (u: string) =>
  u.includes('cloudflare-dns.com') || u.includes('challenges.cloudflare');
const sourceCalls = () => fetchMock.mock.calls.filter(([u]) => !isGate(String(u)));
const scrapedUrls = () =>
  sourceCalls()
    .map(([u]) => String(u))
    .filter((u) => !u.includes('googleapis'));
const googleCalls = () => sourceCalls().filter(([u]) => String(u).includes('googleapis'));

beforeEach(() => {
  behaviour = { scrape: 'ok', psi: 'ok', places: 'ok' };
  dns = {};
  pages = {};
  scrapeHtml = DEFAULT_HTML;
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
    if (u.startsWith('https://cloudflare-dns.com/')) return doh(new URL(u));
    if (u.includes('pagespeedonline')) return respond('psi', init);
    if (u.includes('places.googleapis')) return respond('places', init);
    const p = pages[u];
    if (p) {
      return new Response('', {
        status: p.status,
        headers: p.location ? { location: p.location } : {},
      });
    }
    return respond('scrape', init);
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type KV = ReturnType<typeof createFakeKV>;

/** R2 (MIX-2447): domyślnie flaga serwerowa wyłączona (produkcja); blok Z2 ustawia AUDIT_NA_ZYWO=1. */
let envFlagi: Record<string, unknown> = {};

async function run(
  kv: KV = createFakeKV(),
  body: Record<string, unknown> = {},
  opts: { ip?: string; env?: Record<string, unknown> } = {},
) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      ...envFlagi,
      ...opts.env,
    },
    body: { url: 'https://firma.pl', companyName: 'Firma', captcha_token: 'good', ...body },
    headers: { 'cf-connecting-ip': opts.ip ?? '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as Handler)(ctx as never);
  await Promise.all(ctx._waitUntil);
  // MIX-2447: ciało = wynik ogólny + audit_id; szczegóły pomiaru testy czytają z KV.
  const cialo = await res.json();
  return { res, json: zeSzczegolami(cialo, kv), cialo, kv };
}

const cachedKeys = (kv: KV) => [...kv.store.keys()].filter((k) => k.startsWith(AUDIT_CACHE_PREFIX));

/** KV, w którym padają tylko zapisy/odczyty cache wyników (liczniki bramki działają). */
function kvCacheFails(mode: 'put' | 'get'): KV {
  const kv = createFakeKV();
  const { get, put } = kv;
  kv.get = async (k: string, t?: 'json' | 'text') => {
    if (mode === 'get' && k.startsWith(AUDIT_CACHE_PREFIX)) throw new Error('KV GET failed');
    return get(k, t);
  };
  kv.put = async (k: string, v: string) => {
    if (mode === 'put' && k.startsWith(AUDIT_CACHE_PREFIX)) throw new Error('KV PUT failed: 429');
    return put(k, v);
  };
  return kv;
}

describe('audit/run_audit — odporność na awarie źródeł', () => {
  it('wszystkie źródła OK → pełny wynik, zapis do cache', async () => {
    const { res, json, kv } = await run();
    expect(res.status).toBe(200);
    expect(json.partial).toBeUndefined();
    expect(json.data.client.partial).toBeUndefined();
    expect(json.data.client.reputation.rating).toBe(4.8);
    expect(cachedKeys(kv)).toHaveLength(1);
  });

  it('każdy fetch źródła audytu ma AbortSignal (timeout), także DNS', async () => {
    await run();
    expect(sourceCalls()).toHaveLength(3);
    for (const [u, init] of fetchMock.mock.calls) {
      if (String(u).includes('challenges.cloudflare')) continue;
      expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('padnięty scrape (DNS/TLS) → wynik częściowy z PSI, bez zmyślonych kar, bez cache', async () => {
    behaviour.scrape = 'reject';
    const { res, json, kv } = await run();
    expect(res.status).toBe(200);
    expect(json.partial).toBe(true);
    expect(json.data.client.partial).toBe(true);
    expect(json.data.client.unavailable).toEqual(['scrape']);
    expect(json.data.client.metrics.speed_score).toBe(91);
    // brak treści strony ≠ brak piksela/H1/ALT/analityki
    expect(json.data.client.audit_results).toEqual({});
    expect(cachedKeys(kv)).toHaveLength(0);
  });

  it('strona błędu (HTTP 500/403) traktowana jak niedostępna treść', async () => {
    behaviour.scrape = 'http500';
    const { json } = await run();
    expect(json.data.client.unavailable).toEqual(['scrape']);
  });

  it('wiszący scrape i Places są ucinane timeoutem → wynik częściowy zamiast wiecznego czekania', async () => {
    behaviour.scrape = 'hang';
    behaviour.places = 'hang';
    // Natychmiastowy abort dla limitów scrape/Places (8 s); DNS (3 s) i PSI działają normalnie.
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) =>
      ms > 3_000 && ms <= 10_000
        ? AbortSignal.abort(new DOMException('timeout', 'TimeoutError'))
        : realTimeout(ms),
    );
    const { res, json } = await run();
    expect(res.status).toBe(200);
    expect(json.data.client.unavailable).toEqual(['scrape', 'reputation']);
  });

  it('awaria Places → wynik częściowy, reputacja 0', async () => {
    behaviour.places = 'http500';
    const { json } = await run();
    expect(json.data.client.unavailable).toEqual(['reputation']);
    expect(json.data.client.reputation).toEqual({ rating: 0, reviews_count: 0, score: 0 });
  });

  it('bez nazwy firmy i placeId Places nie jest pytane i wynik nie jest częściowy', async () => {
    const { json } = await run(createFakeKV(), { companyName: '' });
    expect(json.data.client.partial).toBeUndefined();
    expect(sourceCalls()).toHaveLength(2);
  });

  it('PSI niedostępne → 503 (jak wcześniej — bez pomiaru nie ma uczciwego wyniku)', async () => {
    behaviour.psi = 'reject';
    const { res, json } = await run();
    expect(res.status).toBe(503);
    expect(json.status).toBe('error');
  });

  it('padnięty zapis cache wyniku nie zamienia gotowego wyniku w 500', async () => {
    const { res, json } = await run(kvCacheFails('put'));
    expect(res.status).toBe(200);
    expect(json.status).toBe('success');
  });

  it('niedziałający odczyt cache → liczymy na żywo', async () => {
    const { res } = await run(kvCacheFails('get'));
    expect(res.status).toBe(200);
  });
});

const TEST_URL = 'https://firma.pl';
async function seedCache(kv: KV, value: unknown) {
  const normalized = safeHttpUrl(TEST_URL) as string;
  kv.store.set(await auditCacheKey(normalized), JSON.stringify(value));
}
const CACHED = {
  client: {
    url: TEST_URL,
    generated_at: '2026-11-03T10:15:00.000Z',
    total_score: 77,
    metrics: { speed_score: 66 },
  },
};
/** Każdy AbortSignal.timeout od razu przerwany = PSI „nie zdążyło” w limicie. */
function abortAllTimeouts() {
  return vi
    .spyOn(AbortSignal, 'timeout')
    .mockImplementation(() => AbortSignal.abort(new DOMException('timeout', 'TimeoutError')));
}
/**
 * Po MIX-1324 (bez `force`) wpis w cache wraca od razu jako source:'cache', więc wynik
 * „stale” (MIX-893) powstaje tylko, gdy pierwszy odczyt cache zawiódł (błąd KV = brak
 * trafienia), a przy awarii PSI wpis jest już czytelny. Ten KV odtwarza tę drogę.
 */
async function kvStale(value: unknown): Promise<KV> {
  const kv = createFakeKV();
  await seedCache(kv, value);
  const { get } = kv;
  // Pierwszy odczyt KAŻDEGO klucza cache zawodzi (dla każdego adresu osobno).
  const seen = new Set<string>();
  kv.get = async (k: string, t?: 'json' | 'text') => {
    if (k.startsWith(AUDIT_CACHE_PREFIX) && !seen.has(k)) {
      seen.add(k);
      throw new Error('KV GET failed');
    }
    return get(k, t);
  };
  return kv;
}

describe('audit/run_audit — limit PSI i wynik z cache (MIX-893)', () => {
  it('limit PSI wynosi 110 s (55 s uciął pomiar 29.11, MIX-2386), a Places/scrape zostają krótkie', () => {
    expect(TIMEOUTS_MS.psi === 110_000).toBe(true);
    expect(TIMEOUTS_MS.psi).toBe(110_000);
    expect(TIMEOUTS_MS.scrape).toBe(8_000);
    expect(TIMEOUTS_MS.places).toBe(8_000);
  });

  it('fetch PSI dostaje AbortSignal.timeout z limitem PSI', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    await run();
    expect(spy).toHaveBeenCalledWith(110_000);
  });

  it('timeout PSI + wcześniejszy wynik w KV → 200 z oznaczeniem daty i danymi z cache', async () => {
    behaviour.psi = 'hang';
    abortAllTimeouts();
    const { res, json } = await run(await kvStale(CACHED));
    expect(res.status).toBe(200);
    expect(json.status).toBe('success');
    expect(json.stale).toBe(true);
    expect(json.source).toBe('cache_stale');
    expect(json.notice).toMatch(/^Wynik z 03\.11\.2026.*pomiar na żywo nie zdążył\.$/);
    expect(json.data.client.total_score).toBe(77);
  });

  it('wpis zapisany przez równoległe żądanie w trakcie pomiaru + awaria PSI → wynik z cache', async () => {
    const kv = createFakeKV();
    const inner = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('pagespeedonline')) {
        await seedCache(kv, CACHED);
        return new Response('err', { status: 500 });
      }
      return inner(url, init);
    });
    const { res, json } = await run(kv);
    expect(res.status).toBe(200);
    expect(json.source).toBe('cache_stale');
  });

  it('błąd HTTP PSI (500) + wynik w KV → też wynik z cache', async () => {
    behaviour.psi = 'http500';
    const { res, json } = await run(await kvStale(CACHED));
    expect(res.status).toBe(200);
    expect(json.stale).toBe(true);
    expect(json.data.client.url).toBe(TEST_URL);
  });

  it('wynik z cache bez daty (stary wpis) → oznaczenie bez zmyślonej daty', async () => {
    behaviour.psi = 'reject';
    const { res, json } = await run(await kvStale({ client: { url: TEST_URL, total_score: 50 } }));
    expect(res.status).toBe(200);
    expect(json.notice).toBe(
      'Wynik z wcześniejszego pomiaru (do 24 h temu), pomiar na żywo nie zdążył.',
    );
  });

  it('timeout PSI bez wyniku w KV → 503 z komunikatem, bez fabrykowania liczb', async () => {
    behaviour.psi = 'hang';
    abortAllTimeouts();
    const { res, json } = await run();
    expect(res.status).toBe(503);
    expect(json.status).toBe('error');
    expect(json.message).toContain('Pomiar wydajności (PageSpeed Insights) chwilowo niedostępny');
    expect(json.data).toBeUndefined();
    expect(json.stale).toBeUndefined();
  });

  it('wpis KV bez pola client (uszkodzony) → 503, nie zwracamy śmieci', async () => {
    behaviour.psi = 'http500';
    const { res, json } = await run(await kvStale({ foo: 1 }));
    expect(res.status).toBe(503);
    expect(json.stale).toBeUndefined();
  });

  it('PSI padło i odczyt cache nie działa → 503 (fail-closed, bez wyjątku)', async () => {
    behaviour.psi = 'reject';
    const { res, json } = await run(kvCacheFails('get'));
    expect(res.status).toBe(503);
    expect(json.message).toContain('PageSpeed Insights');
  });

  it('PSI działa, a stary wpis jest czytelny dopiero po pomiarze → pomiar na żywo, nie stary', async () => {
    const { res, json } = await run(await kvStale(CACHED));
    expect(res.status).toBe(200);
    expect(json.stale).toBeUndefined();
    expect(json.notice).toBeUndefined();
    expect(json.data.client.metrics.speed_score).toBe(91);
  });

  it('wynik na żywo niesie generated_at (data pomiaru dla późniejszego oznaczenia)', async () => {
    const { json } = await run();
    expect(new Date(json.data.client.generated_at).getTime()).toBeGreaterThan(0);
  });

  it('zły adres → 400 Invalid URL, brak fetchy i brak wyniku z cache', async () => {
    const kv = createFakeKV();
    const { res, json } = await run(kv, { url: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
    expect(json).toEqual({ status: 'error', message: 'Invalid URL' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('brak url → 400 URL is required', async () => {
    const { res, json } = await run(createFakeKV(), { url: '' });
    expect(res.status).toBe(400);
    expect(json.message).toBe('URL is required');
  });
});

// Scalenie MIX-1324 + MIX-893: bramka stoi PRZED każdą drogą do wyniku z cache, także
// przed wynikiem „stale” po awarii PSI. Każda odmowa ma dozwolonego bliźniaka.
describe('audit/run_audit — bramka przed wynikiem „stale” (MIX-1324 × MIX-893)', () => {
  const noStale = (json: Record<string, unknown>) => {
    expect(json.stale).toBeUndefined();
    expect(json.data).toBeUndefined();
  };

  it('atak: brak tokenu Turnstile przy awarii PSI i wpisie w KV → 403 captcha, 0 Google', async () => {
    behaviour.psi = 'http500';
    const { res, json } = await run(await kvStale(CACHED), { captcha_token: undefined });
    expect(res.status).toBe(403);
    expect(json).toEqual({
      status: 'error',
      reason: 'captcha',
      message: 'Weryfikacja captcha nieudana',
    });
    noStale(json);
    expect(googleCalls()).toHaveLength(0);
  });

  it('atak: zły/zużyty token przy awarii PSI → 403; bliźniak: dobry token → 200 stale', async () => {
    behaviour.psi = 'http500';
    const bad = await run(await kvStale(CACHED), { captcha_token: 'zuzyty' });
    expect(bad.res.status).toBe(403);
    expect(bad.json.reason).toBe('captcha');
    noStale(bad.json);
    const ok = await run(await kvStale(CACHED));
    expect(ok.res.status).toBe(200);
    expect(ok.json.source).toBe('cache_stale');
  });

  it('atak: budżet dzienny wyczerpany, potem awaria PSI z wpisem w KV → 429, bez wyniku', async () => {
    behaviour.psi = 'http500';
    const kv = await kvStale(CACHED);
    const env = { AUDIT_DAILY_BUDGET: '1' };
    await run(kv, { url: 'https://inna.pl/' }, { ip: '5.5.5.1', env });
    const { res, json } = await run(kv, {}, { ip: '5.5.5.2', env });
    expect(res.status).toBe(429);
    expect(json.reason).toBe('budżet dzienny');
    expect(json.message).toBe('Dzienny limit wyczerpany. Spróbuj jutro.');
    noStale(json);
  });

  it('bliźniak: budżet niewyczerpany → ta sama awaria PSI daje 200 stale', async () => {
    behaviour.psi = 'http500';
    const kv = await kvStale(CACHED);
    const env = { AUDIT_DAILY_BUDGET: '2' };
    await run(kv, { url: 'https://inna.pl/' }, { ip: '5.5.5.1', env });
    const { res, json } = await run(kv, {}, { ip: '5.5.5.2', env });
    expect(res.status).toBe(200);
    expect(json.stale).toBe(true);
  });

  it('atak: limit IP tej samej /64 wyczerpany → stale nie wychodzi (429 limit IP)', async () => {
    // 403 (bez ponowienia, MIX-1826): 11 audytów × przerwa 1 s przekroczyłoby limit testu.
    behaviour.psi = 'http403';
    const kv = await kvStale(CACHED);
    for (let i = 0; i < 10; i++) {
      await run(kv, { url: `https://h${i}.pl/` }, { ip: `2a01:db9:7:7::${i + 1}` });
    }
    const { res, json } = await run(kv, {}, { ip: '2a01:db9:7:7::ff' });
    expect(res.status).toBe(429);
    expect(json.reason).toBe('limit IP');
    noStale(json);
    const other = await run(kv, { url: 'https://h99.pl/' }, { ip: '2a01:db9:7:8::1' });
    expect(other.res.status).not.toBe(429);
  });

  it('atak: licznik nie zapisuje się (KV) przy awarii PSI → 503 licznik, nie wynik stale', async () => {
    behaviour.psi = 'http500';
    const kv = await kvStale(CACHED);
    const { put } = kv;
    kv.put = async (k: string, v: string) => {
      if (k.startsWith('gate:')) throw new Error('KV PUT failed: 429');
      return put(k, v);
    };
    const { res, json } = await run(kv);
    expect(res.status).toBe(503);
    expect(json.reason).toMatch(/^licznik: /);
    noStale(json);
  });

  it('atak: brak magazynu KV → 503 z bramki, nie wynik stale; Google nie pytany', async () => {
    behaviour.psi = 'http500';
    const { res, json } = await run(undefined, {}, { env: { CACHE: undefined } });
    expect(res.status).toBe(503);
    expect(json.reason).toBe('licznik: brak magazynu KV');
    noStale(json);
    expect(googleCalls()).toHaveLength(0);
  });

  it.each([
    ['tekst', 'abc'],
    ['ujemny', '-3'],
  ])(
    'atak: uszkodzony licznik IP (%s) → 503 „uszkodzony licznik”; bliźniak: liczba → 200',
    async (_n, bad) => {
      const kv = createFakeKV();
      await run(kv, { url: 'https://pierwszy.pl/' });
      const ipKeys = [...kv.store.keys()].filter((k) => k.startsWith('gate:audit-run:ip:'));
      expect(ipKeys).toHaveLength(1);
      kv.store.set(ipKeys[0], bad);
      const denied = await run(kv, { url: 'https://drugi.pl/' });
      expect(denied.res.status).toBe(503);
      expect(denied.json.reason).toBe('licznik: uszkodzony licznik');
      expect(denied.json.message).toBe('Usługa chwilowo niedostępna. Spróbuj później.');
      kv.store.set(ipKeys[0], '3');
      const ok = await run(kv, { url: 'https://trzeci.pl/' });
      expect(ok.res.status).toBe(200);
    },
  );

  it('atak: uszkodzony licznik budżetu dziennego → 503 (fail-closed)', async () => {
    const kv = createFakeKV();
    await run(kv, { url: 'https://pierwszy.pl/' });
    const dayKey = [...kv.store.keys()].find((k) => k.startsWith('gate:audit-run:day:'))!;
    kv.store.set(dayKey, 'NaN');
    const { res, json } = await run(kv, { url: 'https://drugi.pl/' }, { ip: '7.7.7.7' });
    expect(res.status).toBe(503);
    expect(json.reason).toBe('licznik: uszkodzony licznik');
  });

  it.each([
    ['localhost.', 'http://localhost./'],
    ['serwer.local.', 'http://serwer.local./'],
    ['db.internal.', 'https://db.internal./'],
  ])(
    'atak: host z kropką na końcu %s → 400 już na kształcie (bez zapytania DNS)',
    async (_n, url) => {
      const { res, json } = await run(createFakeKV(), { url });
      expect(res.status).toBe(400);
      expect(json).toEqual({
        status: 'error',
        reason: 'url',
        message: 'Ten adres nie może być audytowany.',
      });
      expect(
        fetchMock.mock.calls.filter(([u]) => String(u).includes('cloudflare-dns')),
      ).toHaveLength(0);
    },
  );

  it('bliźniak: publiczny host z kropką na końcu (firma.pl.) → 200', async () => {
    const { res } = await run(createFakeKV(), { url: 'https://firma.pl./' });
    expect(res.status).toBe(200);
  });
});

// MIX-1324: formy ataku, każda z dozwolonym bliźniakiem (ten sam kształt, wartość dozwolona).
describe('audit/run_audit — bramka i SSRF (MIX-1324)', () => {
  it.each([
    ['pętla zwrotna 127.0.0.1', 'http://127.0.0.1/'],
    ['metadane chmury 169.254.169.254', 'http://169.254.169.254/latest/meta-data/'],
    ['IPv6 [::1]', 'http://[::1]/'],
    ['zapis szesnastkowy 0x7f000001', 'http://0x7f000001/'],
    ['zapis dziesiętny 2130706433', 'http://2130706433/'],
    ['IPv4 zmapowany [::ffff:127.0.0.1]', 'http://[::ffff:127.0.0.1]/'],
    ['sieć prywatna 10.0.0.1', 'http://10.0.0.1/'],
    ['port spoza 80/443', 'https://firma.pl:8080/'],
    ['localhost', 'http://localhost/'],
    ['nazwa sieci lokalnej serwer.local', 'http://serwer.local/'],
    ['nazwa wewnętrzna db.internal', 'https://db.internal/'],
  ])('atak: %s → 400, bez żadnego zapytania do źródeł ani Google', async (_n, url) => {
    const { res, json } = await run(createFakeKV(), { url });
    expect(res.status).toBe(400);
    expect(json.reason).toBe('url');
    expect(sourceCalls()).toHaveLength(0);
  });

  it.each([
    ['publiczny IPv4', 'http://93.184.216.34/'],
    ['publiczny 169.255.0.1 (sąsiad link-local)', 'http://169.255.0.1/'],
    ['publiczny IPv6', 'http://[2606:4700::1111]/'],
    ['szesnastkowy publiczny 0x5db8d822', 'http://0x5db8d822/'],
    ['port 443 jawnie', 'https://firma.pl:443/'],
  ])('bliźniak: %s → 200', async (_n, url) => {
    const { res } = await run(createFakeKV(), { url });
    expect(res.status).toBe(200);
  });

  it('atak: nazwa w DNS wskazuje adres prywatny → 400; bliźniak: publiczny → 200', async () => {
    dns['zly.example.com'] = ['93.184.216.34', '192.168.1.10'];
    const bad = await run(createFakeKV(), { url: 'https://zly.example.com/' });
    expect(bad.res.status).toBe(400);
    expect(sourceCalls()).toHaveLength(0);
    dns['dobry.example.com'] = ['93.184.216.34'];
    const ok = await run(createFakeKV(), { url: 'https://dobry.example.com/' });
    expect(ok.res.status).toBe(200);
  });

  it('atak: AAAA w DNS na ::1 → 400', async () => {
    dns['v6.example.com'] = ['93.184.216.34', '::1'];
    const { res } = await run(createFakeKV(), { url: 'https://v6.example.com/' });
    expect(res.status).toBe(400);
  });

  it('awaria DNS = odmowa (fail-closed); bliźniak: DNS działa → 200', async () => {
    dns['firma.pl'] = 'FAIL';
    expect((await run()).res.status).toBe(400);
    delete dns['firma.pl'];
    expect((await run()).res.status).toBe(200);
  });

  it('atak: przekierowanie na adres prywatny → scrape nie idzie pod 127.0.0.1 (wynik częściowy)', async () => {
    pages['https://firma.pl/'] = { status: 302, location: 'http://127.0.0.1/admin' };
    const { res, json } = await run();
    expect(res.status).toBe(200);
    expect(json.data.client.unavailable).toEqual(['scrape']);
    expect(scrapedUrls()).toEqual(['https://firma.pl/']);
  });

  it('atak: przekierowanie na nazwę z prywatnym DNS → zablokowane', async () => {
    dns['wew.example.com'] = ['10.1.2.3'];
    pages['https://firma.pl/'] = { status: 301, location: 'https://wew.example.com/' };
    const { json } = await run();
    expect(json.data.client.unavailable).toEqual(['scrape']);
    expect(scrapedUrls()).toEqual(['https://firma.pl/']);
  });

  it('bliźniak: przekierowanie (względne) na publiczny adres → scrape OK', async () => {
    pages['https://firma.pl/'] = { status: 301, location: '/pl/' };
    const { json } = await run();
    expect(json.data.client.unavailable).toBeUndefined();
    expect(scrapedUrls()).toEqual(['https://firma.pl/', 'https://firma.pl/pl/']);
  });

  it('limit przekierowań: 4 skoki → odmowa; 3 skoki (bliźniak) → OK', async () => {
    pages['https://firma.pl/'] = { status: 302, location: '/a' };
    pages['https://firma.pl/a'] = { status: 302, location: '/b' };
    pages['https://firma.pl/b'] = { status: 302, location: '/c' };
    const ok = await run();
    expect(ok.json.data.client.unavailable).toBeUndefined();
    pages['https://firma.pl/c'] = { status: 302, location: '/d' };
    const bad = await run(createFakeKV());
    expect(bad.json.data.client.unavailable).toEqual(['scrape']);
    expect(scrapedUrls()).not.toContain('https://firma.pl/d');
  });

  it('atak: brak tokenu Turnstile → 403 bez zapytań do Google; zły token też', async () => {
    const none = await run(createFakeKV(), { captcha_token: undefined });
    expect(none.res.status).toBe(403);
    const bad = await run(createFakeKV(), { captcha_token: 'zly' });
    expect(bad.res.status).toBe(403);
    expect(bad.json.reason).toBe('captcha');
    expect(sourceCalls()).toHaveLength(0);
  });

  it('atak: brak sekretu Turnstile po stronie serwera → 403 (nie przepuszcza)', async () => {
    const { res } = await run(createFakeKV(), {}, { env: { TURNSTILE_SECRET: undefined } });
    expect(res.status).toBe(403);
  });

  it('brak tokenu blokuje też odpowiedź z cache', async () => {
    const kv = createFakeKV();
    await run(kv);
    const { res } = await run(kv, { captcha_token: '' });
    expect(res.status).toBe(403);
  });

  it('atak: `force` nie omija cache — wynik z cache bez nowych zapytań Google', async () => {
    const kv = createFakeKV();
    await run(kv);
    const before = googleCalls().length;
    const { json } = await run(kv, { force: true });
    expect(json.source).toBe('cache');
    expect(googleCalls().length).toBe(before);
  });

  it('atak: zalanie z jednego IP → 11. audyt 429; bliźniak: inny IP → 200', async () => {
    const kv = createFakeKV();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await run(kv, { url: `https://firma${i}.pl/` })).res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
    const other = await run(kv, { url: 'https://inna.pl/' }, { ip: '8.8.4.4' });
    expect(other.res.status).toBe(200);
  });

  it('atak: rotacja adresów IPv6 w jednej /64 → wspólny licznik; inna /64 (bliźniak) → osobny', async () => {
    const kv = createFakeKV();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const ip = `2a01:db9:1:2::${i + 1}`;
      statuses.push((await run(kv, { url: `https://f${i}.pl/` }, { ip })).res.status);
    }
    expect(statuses[10]).toBe(429);
    const other = await run(kv, { url: 'https://g.pl/' }, { ip: '2a01:db9:1:3::1' });
    expect(other.res.status).toBe(200);
  });

  it('dzienny budżet globalny: ponad budżet → 429 nawet z nowych IP', async () => {
    const kv = createFakeKV();
    const env = { AUDIT_DAILY_BUDGET: '2' };
    const s: number[] = [];
    for (let i = 0; i < 3; i++) {
      s.push((await run(kv, { url: `https://b${i}.pl/` }, { ip: `5.5.5.${i}`, env })).res.status);
    }
    expect(s).toEqual([200, 200, 429]);
  });

  it('awaria licznika (KV) = odmowa 503 z powodem, bez zapytań Google', async () => {
    const { res, json } = await run(createFakeKV({ failWrites: true }));
    expect(res.status).toBe(503);
    expect(json.reason).toMatch(/^licznik/);
    expect(googleCalls()).toHaveLength(0);
    const log = (console.error as unknown as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ');
    expect(log).toContain('[gate:audit-run] odmowa 503');
  });

  it('brak magazynu KV = odmowa 503', async () => {
    const { res } = await run(undefined, {}, { env: { CACHE: undefined } });
    expect(res.status).toBe(503);
  });
});

// MIX-1826: 503 „PageSpeed Insights chwilowo niedostępny” bez śladu przyczyny w logach.
// fetchPSI loguje status HTTP i powód Google (bez klucza) i ponawia raz przy 429/5xx.
describe('audit/run_audit — status PSI w logach i jedno ponowienie (MIX-1826)', () => {
  const KEY = 'AIzaSyTESTOWY_KLUCZ_1826';
  const psiCalls = () =>
    fetchMock.mock.calls.filter(([u]) => String(u).includes('pagespeedonline'));
  const errLog = () =>
    (console.error as unknown as ReturnType<typeof vi.fn>).mock.calls.flat().map(String).join(' ');
  const googleErr = (code: number, status: string, reason: string, message: string) =>
    new Response(
      JSON.stringify({ error: { code, status, message, errors: [{ reason, message }] } }),
      {
        status: code,
      },
    );
  /** Kolejne odpowiedzi PSI z listy (ostatnia się powtarza); reszta jak w beforeEach. */
  function psiSequence(...answers: Array<() => Response>) {
    const inner = fetchMock.getMockImplementation()!;
    let i = 0;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('pagespeedonline')) {
        const a = answers[Math.min(i, answers.length - 1)];
        i++;
        return a();
      }
      return inner(url, init);
    });
  }
  const ok = () => new Response(JSON.stringify(PSI_OK), { status: 200 });
  const quota = () =>
    googleErr(
      429,
      'RESOURCE_EXHAUSTED',
      'rateLimitExceeded',
      "Quota exceeded for quota metric 'Queries'",
    );
  const runKey = () => run(createFakeKV(), {}, { env: { GOOGLE_BACKEND_KEY: KEY } });

  it('429, potem 200 → audyt kończy się wynikiem; dwa wywołania PSI; status 429 w logu', async () => {
    psiSequence(quota, ok);
    const { res, json } = await runKey();
    expect(res.status).toBe(200);
    expect(json.status).toBe('success');
    expect(psiCalls()).toHaveLength(2);
    expect(errLog()).toMatch(
      /\[run_audit\] psi: HTTP 429 \(próba 1, ponawiam\): RESOURCE_EXHAUSTED rateLimitExceeded/,
    );
  });

  it('500 dwa razy → 503; dokładnie dwa wywołania (jedno ponowienie), obie próby w logu', async () => {
    psiSequence(() => new Response('upstream', { status: 500 }));
    const { res } = await runKey();
    expect(res.status).toBe(503);
    expect(psiCalls()).toHaveLength(2);
    expect(errLog()).toContain('HTTP 500 (próba 1, ponawiam): upstream');
    expect(errLog()).toContain('HTTP 500 (próba 2): upstream');
  });

  it('503 Google, potem 200 → wynik (5xx też ponawiamy)', async () => {
    psiSequence(() => new Response('', { status: 503 }), ok);
    const { res } = await runKey();
    expect(res.status).toBe(200);
    expect(psiCalls()).toHaveLength(2);
    expect(errLog()).toContain('HTTP 503 (próba 1, ponawiam): (pusta odpowiedź)');
  });

  it('403 ograniczenie klucza → bez ponowienia, 503, powód Google w logu', async () => {
    psiSequence(() =>
      googleErr(
        403,
        'PERMISSION_DENIED',
        'forbidden',
        'Requests from referer <empty> are blocked.',
      ),
    );
    const { res } = await runKey();
    expect(res.status).toBe(503);
    expect(psiCalls()).toHaveLength(1);
    expect(errLog()).toContain(
      'HTTP 403 (próba 1): PERMISSION_DENIED forbidden Requests from referer <empty> are blocked.',
    );
  });

  it.each([400, 404, 428, 499])('HTTP %i → bez ponowienia (jedno wywołanie)', async (code) => {
    psiSequence(() => new Response('x', { status: code }));
    const { res } = await runKey();
    expect(res.status).toBe(503);
    expect(psiCalls()).toHaveLength(1);
    expect(errLog()).toContain(`HTTP ${code} (próba 1): x`);
  });

  it('klucz nigdy w logu, nawet gdy Google powtórzy go w komunikacie lub w adresie', async () => {
    psiSequence(() =>
      googleErr(
        400,
        'INVALID_ARGUMENT',
        'keyInvalid',
        `API key ${KEY} not valid; url ?key=${KEY}&x=1 &key=inny`,
      ),
    );
    await runKey();
    const log = errLog();
    expect(log).toContain('HTTP 400');
    expect(log).toContain('INVALID_ARGUMENT keyInvalid API key [klucz] not valid');
    expect(log).not.toContain(KEY);
    expect(log).not.toContain('inny');
  });

  it('ponowienie w tym samym limicie 110 s: jeden AbortSignal.timeout, ten sam sygnał w obu próbach', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    psiSequence(quota, ok);
    await runKey();
    expect(spy.mock.calls.filter(([ms]) => ms === TIMEOUTS_MS.psi)).toHaveLength(1);
    const [a, b] = psiCalls().map(([, init]) => (init as RequestInit).signal);
    expect(a).toBeInstanceOf(AbortSignal);
    expect(b).toBe(a);
  });

  it('przerwa przed ponowieniem = PSI_RETRY_DELAY_MS (1 s)', async () => {
    expect(PSI_RETRY_DELAY_MS).toBe(1_000);
    const t = vi.spyOn(globalThis, 'setTimeout');
    psiSequence(quota, ok);
    await runKey();
    expect(t.mock.calls.some(([, ms]) => ms === PSI_RETRY_DELAY_MS)).toBe(true);
  });

  it('timeout PSI → w logu „przekroczony limit 110 s”, bez ponowienia', async () => {
    behaviour.psi = 'hang';
    abortAllTimeouts();
    const { res } = await runKey();
    expect(res.status).toBe(503);
    expect(psiCalls()).toHaveLength(1);
    expect(errLog()).toContain('[run_audit] psi: przekroczony limit 110 s');
  });

  it('błąd sieci PSI → w logu nazwa błędu, nie „limit”', async () => {
    behaviour.psi = 'reject';
    await runKey();
    expect(errLog()).toContain('[run_audit] psi: TypeError: network error');
    expect(errLog()).not.toContain('przekroczony limit');
    expect(psiCalls()).toHaveLength(1);
  });

  it('psiErrorReason: treść nie-JSON, pusta, długa (≤ 300 znaków)', () => {
    expect(psiErrorReason('<html>Bad Gateway</html>', 'k1')).toBe('<html>Bad Gateway</html>');
    expect(psiErrorReason('', 'k1')).toBe('(pusta odpowiedź)');
    expect(psiErrorReason('a'.repeat(1000), 'k1')).toHaveLength(300);
    expect(psiErrorReason(JSON.stringify({ error: { message: 'tylko komunikat' } }), '')).toBe(
      'tylko komunikat',
    );
  });

  it('psiErrorReason: obcy klucz w ?key= i &key= wycięty w całości (MIX-1882, v1)', () => {
    expect(psiErrorReason('url ?key=obcyKlucz123&x=1 &key=drugiKlucz456 koniec', 'k1')).toBe(
      'url ?key=[klucz]&x=1 &key=[klucz] koniec',
    );
  });
});

// MIX-2198: trwały ślad ostatniego błędu PSI w KV (konsola Functions jest ulotna).
// Wpis ma tylko: czas, status, kod Google z zamkniętej listy, dobę i licznik błędów doby.
describe('audit/run_audit — ślad ostatniego błędu PSI w KV (MIX-2198)', () => {
  const KEY = ['AIzaSy', 'TAJNY', 'KLUCZ', '2198'].join('_');
  const AUDITED = 'https://tajna-strona-klienta.pl/sciezka?q=1';
  const psiCalls = () =>
    fetchMock.mock.calls.filter(([u]) => String(u).includes('pagespeedonline'));
  /** Błąd Google w kształcie z API (ErrorInfo w details + errors[] + status). */
  const googleErr = (
    code: number,
    o: { status?: string; reason?: string; legacy?: string; message?: string },
  ) =>
    new Response(
      JSON.stringify({
        error: {
          code,
          message: o.message ?? 'blad',
          status: o.status,
          errors: o.legacy ? [{ reason: o.legacy, message: o.message ?? '' }] : undefined,
          details: o.reason
            ? [
                {
                  '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                  reason: o.reason,
                  domain: 'googleapis.com',
                  metadata: { service: 'pagespeedonline.googleapis.com', consumer: KEY },
                },
              ]
            : undefined,
        },
      }),
      { status: code },
    );
  function psiSequence(...answers: Array<() => Response>) {
    const inner = fetchMock.getMockImplementation()!;
    let i = 0;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('pagespeedonline')) {
        const a = answers[Math.min(i, answers.length - 1)];
        i++;
        return a();
      }
      return inner(url, init);
    });
  }
  const ok = () => new Response(JSON.stringify(PSI_OK), { status: 200 });
  /** KV z zapisem opcji put (TTL) — atrapa z helpers ich nie trzyma. */
  function kvWithOpts() {
    const kv = createFakeKV();
    const opts = new Map<string, KVNamespacePutOptions | undefined>();
    const { put } = kv;
    kv.put = async (k: string, v: string, o?: KVNamespacePutOptions) => {
      opts.set(k, o);
      return put(k, v);
    };
    return Object.assign(kv, { opts });
  }
  const runKey = (kv: KV = createFakeKV(), url = 'https://firma.pl') =>
    run(kv, { url }, { env: { GOOGLE_BACKEND_KEY: KEY } });
  const entry = (kv: KV) => {
    const raw = kv.store.get(PSI_DIAG_KEY);
    return raw === undefined ? undefined : JSON.parse(raw);
  };
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

  it('429 RATE_LIMIT_EXCEEDED (obie próby) → wpis 429 + kod, licznik 1, TTL 7 dni', async () => {
    psiSequence(() =>
      googleErr(429, {
        status: 'RESOURCE_EXHAUSTED',
        reason: 'RATE_LIMIT_EXCEEDED',
        legacy: 'rateLimitExceeded',
      }),
    );
    const kv = kvWithOpts();
    const { res } = await runKey(kv);
    expect(res.status).toBe(503);
    const e = entry(kv);
    expect(e).toEqual({
      czas: expect.stringMatching(ISO),
      czas_ms: expect.any(Number),
      status: 429,
      reason: 'RATE_LIMIT_EXCEEDED',
      doba: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      bledy_doby: 1,
    });
    expect(Number.isInteger(e.czas_ms) && e.czas_ms >= 0).toBe(true);
    expect(Object.keys(e).sort()).toEqual([
      'bledy_doby',
      'czas',
      'czas_ms',
      'doba',
      'reason',
      'status',
    ]);
    expect(kv.opts.get(PSI_DIAG_KEY)).toEqual({ expirationTtl: PSI_DIAG_TTL });
    expect(PSI_DIAG_TTL).toBe(7 * 86400);
    // MIX-2384: literały, które czyta scripts/diag/psi-ostatni.sh (kv_get) — zmiana klucza musi zaczerwienić test.
    expect(PSI_DIAG_KEY).toBe('diag:psi:ostatni');
    expect(PSI_DIAG_OK_KEY).toBe('diag:psi:ostatni_ok');
    expect(kv.store.has(PSI_DIAG_OK_KEY)).toBe(false);
  });

  it('kod tylko w errors[].reason (camelCase) → RATE_LIMIT_EXCEEDED', async () => {
    psiSequence(() => googleErr(429, { legacy: 'rateLimitExceeded' }));
    const kv = createFakeKV();
    await runKey(kv);
    expect(entry(kv)).toMatchObject({ status: 429, reason: 'RATE_LIMIT_EXCEEDED' });
  });

  it('atak: 403 z kluczem w treści, w URL i w metadata → wpis bez klucza i bez adresu strony', async () => {
    psiSequence(() =>
      googleErr(403, {
        status: 'PERMISSION_DENIED',
        reason: 'API_KEY_HTTP_REFERRER_BLOCKED',
        legacy: 'forbidden',
        message: `Requests from referer <empty> are blocked. key=${KEY} url https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(AUDITED)}&key=${KEY}`,
      }),
    );
    const kv = createFakeKV();
    const { res } = await runKey(kv, AUDITED);
    expect(res.status).toBe(503);
    const raw = kv.store.get(PSI_DIAG_KEY)!;
    expect(JSON.parse(raw)).toMatchObject({
      status: 403,
      reason: 'API_KEY_HTTP_REFERRER_BLOCKED',
    });
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain('AIza');
    expect(raw).not.toContain('tajna-strona');
    expect(raw).not.toContain('key=');
    expect(raw).not.toContain('referer');
    expect(raw).not.toContain('googleapis');
  });

  it('atak: klucz podany jako reason/status Google → „inny”, klucz nie trafia do KV', async () => {
    psiSequence(() => googleErr(403, { status: KEY, reason: KEY, legacy: KEY }));
    const kv = createFakeKV();
    await runKey(kv, AUDITED);
    const raw = kv.store.get(PSI_DIAG_KEY)!;
    expect(JSON.parse(raw)).toMatchObject({ status: 403, reason: 'inny' });
    expect(raw).not.toContain(KEY);
  });

  it('nieznany reason → „inny” (zamknięta lista, nie surowy tekst Google)', async () => {
    psiSequence(() =>
      googleErr(400, { status: 'SOMETHING_NEW', reason: 'BRAND_NEW_CODE', legacy: 'weirdThing' }),
    );
    const kv = createFakeKV();
    await runKey(kv);
    expect(entry(kv)).toMatchObject({ status: 400, reason: 'inny' });
  });

  it('treść nie-JSON (np. HTML bramki) → status liczbowy, reason „inny”', async () => {
    psiSequence(() => new Response('<html>Bad Gateway</html>', { status: 502 }));
    const kv = createFakeKV();
    await runKey(kv);
    expect(entry(kv)).toMatchObject({ status: 502, reason: 'inny' });
  });

  it('timeout PSI → status „timeout”, reason „timeout”', async () => {
    behaviour.psi = 'hang';
    abortAllTimeouts();
    const kv = createFakeKV();
    const { res } = await runKey(kv);
    expect(res.status).toBe(503);
    expect(entry(kv)).toMatchObject({ status: 'timeout', reason: 'timeout', bledy_doby: 1 });
  });

  it('błąd sieci PSI → status „blad”, reason „inny” (nie „timeout”)', async () => {
    behaviour.psi = 'reject';
    const kv = createFakeKV();
    await runKey(kv);
    expect(entry(kv)).toMatchObject({ status: 'blad', reason: 'inny' });
  });

  it('sukces → diag:psi:ostatni_ok z czasem i czasem pomiaru (TTL 7 dni), bez wpisu błędu', async () => {
    const kv = kvWithOpts();
    const { res } = await runKey(kv);
    expect(res.status).toBe(200);
    const okEntry = JSON.parse(kv.store.get(PSI_DIAG_OK_KEY)!);
    expect(okEntry).toEqual({
      czas: expect.stringMatching(ISO),
      czas_ms: expect.any(Number),
    });
    expect(Number.isInteger(okEntry.czas_ms) && okEntry.czas_ms >= 0).toBe(true);
    expect(kv.opts.get(PSI_DIAG_OK_KEY)).toEqual({ expirationTtl: PSI_DIAG_TTL });
    expect(kv.store.has(PSI_DIAG_KEY)).toBe(false);
  });

  it('429, potem 200 (ponowienie) → sukces, bez wpisu błędu', async () => {
    psiSequence(() => googleErr(429, { reason: 'RATE_LIMIT_EXCEEDED' }), ok);
    const kv = createFakeKV();
    const { res } = await runKey(kv);
    expect(res.status).toBe(200);
    expect(psiCalls()).toHaveLength(2);
    expect(kv.store.has(PSI_DIAG_OK_KEY)).toBe(true);
    expect(kv.store.has(PSI_DIAG_KEY)).toBe(false);
  });

  it('sukces nie kasuje ostatniego błędu (oba wpisy obok siebie)', async () => {
    const kv = createFakeKV();
    behaviour.psi = 'http500';
    await runKey(kv);
    behaviour.psi = 'ok';
    await run(kv, { url: 'https://inna-firma.pl' }, { env: { GOOGLE_BACKEND_KEY: KEY } });
    expect(entry(kv)).toMatchObject({ status: 500 });
    expect(kv.store.has(PSI_DIAG_OK_KEY)).toBe(true);
  });

  // MIX-2386: czas pomiaru PSI w śladzie (czas_ms, całe ms, sama liczba).
  /** Zegar Date.now pod kontrolą testu (new Date() w recordPsiDiag zostaje prawdziwy). */
  function fakeNow(start = 1_700_000_000_000) {
    const clock = { now: start };
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
    return clock;
  }

  it('timeout w nowym limicie 110 s → diag:psi:ostatni ze status „timeout” i czas_ms 110000', async () => {
    const clock = fakeNow();
    const real = AbortSignal.timeout.bind(AbortSignal);
    const limits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      limits.push(ms);
      if (ms !== 110_000) return real(ms);
      // Limit PSI „mija”: zegar przesuwa się o ms, potem abort jak z AbortSignal.timeout.
      const c = new AbortController();
      setTimeout(() => {
        clock.now += ms;
        c.abort(new DOMException('timeout', 'TimeoutError'));
      }, 0);
      return c.signal;
    });
    behaviour.psi = 'hang';
    const kv = createFakeKV();
    const { res } = await runKey(kv, AUDITED);
    expect(res.status).toBe(503);
    expect(limits).toContain(110_000);
    expect(limits).not.toContain(55_000);
    const raw = kv.store.get('diag:psi:ostatni')!;
    expect(JSON.parse(raw)).toEqual({
      czas: expect.stringMatching(ISO),
      czas_ms: 110_000,
      status: 'timeout',
      reason: 'timeout',
      doba: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      bledy_doby: 1,
    });
    expect(raw).not.toContain('tajna-strona');
    expect(raw).not.toContain(KEY);
    expect(kv.store.has('diag:psi:ostatni_ok')).toBe(false);
  });

  it('sukces → diag:psi:ostatni_ok ma czas_ms równy zmierzonemu czasowi PSI (bez adresu i klucza)', async () => {
    const clock = fakeNow();
    psiSequence(() => {
      clock.now += 4_321;
      return ok();
    });
    const kv = createFakeKV();
    const { res } = await runKey(kv, AUDITED);
    expect(res.status).toBe(200);
    const raw = kv.store.get('diag:psi:ostatni_ok')!;
    expect(JSON.parse(raw)).toEqual({ czas: expect.stringMatching(ISO), czas_ms: 4_321 });
    expect(raw).not.toContain('tajna-strona');
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain('googleapis');
  });

  it('ponowienie 429 → 200: czas_ms obejmuje obie próby i przerwę', async () => {
    const clock = fakeNow();
    psiSequence(
      () => {
        clock.now += 2_000;
        return googleErr(429, { reason: 'RATE_LIMIT_EXCEEDED' });
      },
      () => {
        clock.now += 3_000;
        return ok();
      },
    );
    const kv = createFakeKV();
    await runKey(kv);
    expect(JSON.parse(kv.store.get(PSI_DIAG_OK_KEY)!)).toMatchObject({ czas_ms: 5_000 });
  });

  // MIX-2396: czas_ms mierzy tylko wywołanie PSI, nie całe Promise.allSettled.
  /**
   * Scrape i Places kończą się PO PSI i każde przesuwa zegar (scrape +3000, Places +7000).
   * Pomiar na całym allSettled dałby czas PSI + 10 000 ms; pomiar na samym PSI — tylko czas PSI.
   * Zwraca liczniki źródeł, które naprawdę przesunęły zegar (bez nich test byłby pusty).
   */
  function slowOtherSources(clock: { now: number }) {
    const inner = fetchMock.getMockImplementation()!;
    const done = { scrape: 0, places: 0 };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const kind = u.includes('places.googleapis')
        ? 'places'
        : u.includes('pagespeedonline') || isGate(u)
          ? null
          : 'scrape';
      if (kind) {
        // Prawdziwy timer: PSI (same mikrozadania) kończy się wcześniej.
        await new Promise((r) => setTimeout(r, 20));
        clock.now += kind === 'scrape' ? 3_000 : 7_000;
        done[kind]++;
      }
      return inner(url, init);
    });
    return done;
  }

  it('sukces: wolny scrape i Places po PSI nie wliczają się do czas_ms (zostaje 4321)', async () => {
    const clock = fakeNow();
    psiSequence(() => {
      clock.now += 4_321;
      return ok();
    });
    const done = slowOtherSources(clock);
    const start = clock.now;
    const kv = createFakeKV();
    const { res } = await runKey(kv, AUDITED);
    expect(res.status).toBe(200);
    expect(done.scrape).toBeGreaterThanOrEqual(1);
    expect(done.places).toBe(1);
    expect(clock.now - start).toBeGreaterThanOrEqual(4_321 + 3_000 + 7_000);
    expect(JSON.parse(kv.store.get(PSI_DIAG_OK_KEY)!)).toEqual({
      czas: expect.stringMatching(ISO),
      czas_ms: 4_321,
    });
  });

  it('błąd 400: wolny scrape i Places po PSI nie wliczają się do czas_ms (zostaje 1500)', async () => {
    const clock = fakeNow();
    psiSequence(() => {
      clock.now += 1_500;
      return googleErr(400, { status: 'INVALID_ARGUMENT', reason: 'BAD_REQUEST' });
    });
    const done = slowOtherSources(clock);
    const kv = createFakeKV();
    await runKey(kv, AUDITED);
    expect(psiCalls()).toHaveLength(1);
    expect(done.scrape).toBeGreaterThanOrEqual(1);
    expect(done.places).toBe(1);
    expect(JSON.parse(kv.store.get(PSI_DIAG_KEY)!)).toMatchObject({ czas_ms: 1_500, status: 400 });
  });

  it('recordPsiDiag: czas_ms tylko jako całe ms ≥ 0; tekst, NaN, ujemne → pole pominięte', async () => {
    const d = new Date('2026-11-29T11:01:00Z');
    const kv = createFakeKV();
    await recordPsiDiag(kv, { ok: true, czas_ms: 1234.6 }, d);
    expect(JSON.parse(kv.store.get(PSI_DIAG_OK_KEY)!)).toEqual({
      czas: '2026-11-29T11:01:00.000Z',
      czas_ms: 1235,
    });
    for (const bad of [Number.NaN, -1, Infinity, `${KEY}`, '5000'] as unknown[]) {
      const k = createFakeKV();
      await recordPsiDiag(
        k,
        { ok: false, status: 'timeout', reason: 'timeout', czas_ms: bad as number },
        d,
      );
      const raw = k.store.get(PSI_DIAG_KEY)!;
      expect(Object.keys(JSON.parse(raw))).not.toContain('czas_ms');
      expect(raw).not.toContain(KEY);
      await recordPsiDiag(k, { ok: true, czas_ms: bad as number }, d);
      expect(JSON.parse(k.store.get(PSI_DIAG_OK_KEY)!)).toEqual({
        czas: '2026-11-29T11:01:00.000Z',
      });
    }
  });

  it('licznik doby: dwa błędy tego samego dnia → 2; wpis z innej doby → od 1', async () => {
    const kv = createFakeKV();
    const d1 = new Date('2026-11-25T10:00:00Z');
    await recordPsiDiag(kv, { ok: false, status: 429, reason: 'RATE_LIMIT_EXCEEDED' }, d1);
    await recordPsiDiag(kv, { ok: false, status: 'timeout', reason: 'timeout' }, d1);
    expect(entry(kv)).toMatchObject({ doba: '2026-11-25', bledy_doby: 2, status: 'timeout' });
    // 23:30 UTC 25.11 = 00:30 26.11 w Polsce → nowa doba
    await recordPsiDiag(
      kv,
      { ok: false, status: 403, reason: 'PERMISSION_DENIED' },
      new Date('2026-11-25T23:30:00Z'),
    );
    expect(entry(kv)).toMatchObject({ doba: '2026-11-26', bledy_doby: 1 });
  });

  it('licznik: uszkodzony poprzedni wpis (tekst zamiast liczby) → od 1', async () => {
    const kv = createFakeKV();
    kv.store.set(PSI_DIAG_KEY, JSON.stringify({ doba: '2026-11-25', bledy_doby: 'x' }));
    await recordPsiDiag(
      kv,
      { ok: false, status: 500, reason: 'inny' },
      new Date('2026-11-25T10:00:00Z'),
    );
    expect(entry(kv)).toMatchObject({ bledy_doby: 1 });
  });

  it('recordPsiDiag: reason spoza listy i status nie-liczbowy → „inny” / „blad”', async () => {
    const kv = createFakeKV();
    await recordPsiDiag(kv, {
      ok: false,
      status: `?key=${KEY}` as unknown as number,
      reason: `${KEY} ${AUDITED}`,
    });
    const raw = kv.store.get(PSI_DIAG_KEY)!;
    expect(JSON.parse(raw)).toMatchObject({ status: 'blad', reason: 'inny' });
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain('tajna-strona');
  });

  it('psiReasonCode: priorytet details > errors > status; lista zamknięta', () => {
    expect(
      psiReasonCode(
        JSON.stringify({
          error: {
            status: 'PERMISSION_DENIED',
            errors: [{ reason: 'forbidden' }],
            details: [{ reason: 'SERVICE_DISABLED' }],
          },
        }),
      ),
    ).toBe('SERVICE_DISABLED');
    expect(psiReasonCode(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }))).toBe(
      'PERMISSION_DENIED',
    );
    expect(
      psiReasonCode(JSON.stringify({ error: { details: [{ reason: 'BILLING_DISABLED' }] } })),
    ).toBe('BILLING_DISABLED');
    expect(
      psiReasonCode(JSON.stringify({ error: { details: [{ reason: 'API_KEY_INVALID' }] } })),
    ).toBe('API_KEY_INVALID');
    expect(psiReasonCode('')).toBe('inny');
    expect(psiReasonCode('null')).toBe('inny');
    expect(psiReasonCode(JSON.stringify({ error: 'tekst' }))).toBe('inny');
    expect(psiReasonCode(JSON.stringify({ error: { status: 'rate_limit_exceeded_x' } }))).toBe(
      'inny',
    );
  });

  it('fail-open: zapis śladu do KV rzuca → odpowiedź audytu bez zmian (503 i 200)', async () => {
    const failing = () => {
      const kv = createFakeKV();
      const { put, get } = kv;
      kv.put = async (k: string, v: string) => {
        if (k.startsWith('diag:')) throw new Error('KV PUT failed: 429');
        return put(k, v);
      };
      kv.get = async (k: string, t?: 'json' | 'text') => {
        if (k.startsWith('diag:')) throw new Error('KV GET failed');
        return get(k, t);
      };
      return kv;
    };
    behaviour.psi = 'http500';
    const bad = await runKey(failing());
    expect(bad.res.status).toBe(503);
    expect(bad.json.message).toMatch(/PageSpeed Insights\) chwilowo niedostępny/);
    behaviour.psi = 'ok';
    const good = await runKey(failing());
    expect(good.res.status).toBe(200);
    expect(good.json.status).toBe('success');
  });

  it('waitUntil: zawieszony zapis śladu nie wstrzymuje odpowiedzi; zapis jest w waitUntil', async () => {
    const kv = createFakeKV();
    const { put } = kv;
    let diagPuts = 0;
    kv.put = (k: string, v: string) => {
      if (k.startsWith('diag:')) {
        diagPuts++;
        return new Promise<void>(() => {}); // nigdy się nie kończy
      }
      return put(k, v);
    };
    behaviour.psi = 'http500';
    const ctx = fnContext({
      env: {
        CACHE: kv,
        GOOGLE_BACKEND_KEY: KEY,
        DB: {},
        AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
        TURNSTILE_SECRET: 'secret',
        AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      },
      body: { url: 'https://firma.pl', companyName: 'Firma', captcha_token: 'good' },
      headers: { 'cf-connecting-ip': '9.9.9.9' },
    }) as { _waitUntil: Promise<unknown>[] };
    const res = await (onRequestPost as unknown as Handler)(ctx as never);
    expect(res.status).toBe(503);
    await new Promise((r) => setTimeout(r, 0));
    expect(diagPuts).toBe(1);
    expect(ctx._waitUntil.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// MIX-2200: schema.org (ld+json) i alt="" w scrape.
// HTMLRewriter działa tylko w Workers — MiniRewriter wywołuje handlery `element` dla
// selektorów będących gołą nazwą tagu (img, script, „h1, h2, h3”), z getAttribute jak
// w lol-html: brak atrybutu → null, goły atrybut lub "" → ''.
type ElHandler = {
  element?: (e: {
    tagName: string;
    getAttribute(n: string): string | null;
    onEndTag(f: () => void): void;
  }) => void;
};
class MiniRewriter {
  private handlers: Array<{ tags: string[]; h: ElHandler }> = [];
  on(sel: string, h: ElHandler) {
    this.handlers.push({ tags: sel.split(',').map((s) => s.trim().toLowerCase()), h });
    return this;
  }
  // Jak w Workers: transform zwraca Response od razu, handlery biegną przy czytaniu ciała.
  transform(res: Response) {
    const run = (html: string) => this.dispatch(html);
    const stream = new ReadableStream<Uint8Array>({
      async start(c) {
        const html = await res.text();
        run(html);
        c.enqueue(new TextEncoder().encode(html));
        c.close();
      },
    });
    return new Response(stream);
  }
  private dispatch(html: string) {
    // Komentarze HTML to nie elementy (lol-html ich nie dopasowuje do selektorów).
    const body = html.replace(/<!--[\s\S]*?-->/g, '');
    for (const m of body.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
      const tag = m[1].toLowerCase();
      const attrs = new Map<string, string>();
      for (const a of m[2].matchAll(
        /([^\s=/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g,
      )) {
        attrs.set(a[1].toLowerCase(), a[2] ?? a[3] ?? a[4] ?? '');
      }
      const el = {
        tagName: tag,
        getAttribute: (n: string) => attrs.get(n.toLowerCase()) ?? null,
        onEndTag: () => {},
      };
      for (const { tags, h } of this.handlers) if (tags.includes(tag)) h.element?.(el);
    }
  }
}
const fixture = (name: string) =>
  readFileSync(resolve(__dirname, '../../../tests/fixtures/mix2200', name), 'utf8');

describe('audit/run_audit — schema.org i ALT (MIX-2200)', () => {
  beforeEach(() => vi.stubGlobal('HTMLRewriter', MiniRewriter));

  it('isStructuredDataType: ld+json w różnej wielkości liter i z parametrami; inne typy nie', () => {
    for (const t of [
      'application/ld+json',
      'Application/LD+JSON',
      '  application/ld+json  ',
      'application/ld+json; charset=utf-8',
    ]) {
      expect(isStructuredDataType(t), t).toBe(true);
    }
    for (const t of [
      null,
      '',
      'application/json',
      'text/javascript',
      'application/ld+jsonx',
      'x-application/ld+json',
    ]) {
      expect(isStructuredDataType(t), String(t)).toBe(false);
    }
  });

  it('isMissingAlt: brak atrybutu → brak opisu; "" i opis → nie', () => {
    expect(isMissingAlt(null)).toBe(true);
    expect(isMissingAlt('')).toBe(false);
    expect(isMissingAlt('opis')).toBe(false);
  });

  it('strona z ld+json (atrybuty dodatkowe, wielkie litery) → schema_org true', async () => {
    scrapeHtml =
      '<html><script data-rh="true" TYPE="Application/LD+JSON">{}</script><h1>A</h1></html>';
    const { json } = await run();
    expect(json.data.client.tech.schema_org).toBe(true);
  });

  it('strona bez ld+json (inne skrypty) → schema_org false', async () => {
    scrapeHtml =
      '<html><script type="application/json">{}</script><script src="/a.js"></script></html>';
    const { json } = await run();
    expect(json.data.client.tech.schema_org).toBe(false);
  });

  it('scrape nieudany → schema_org nieobecne (nie „false”)', async () => {
    behaviour.scrape = 'reject';
    const { json } = await run();
    expect(json.data.client.partial).toBe(true);
    expect('schema_org' in json.data.client.tech).toBe(false);
  });

  it('obrazki: bez alt liczony, alt="" / goły alt / alt="opis" nie; images_count bez zmian', async () => {
    scrapeHtml =
      '<html><img src="/a.png"><img src="/b.png" alt=""><img src="/c.png" alt>' +
      '<img src="/d.png" alt="opis"><img data-src="/e.png"></html>';
    const { json } = await run();
    const c = json.data.client;
    expect(c.content.images_count).toBe(5);
    expect(c.content.images_no_alt).toBe(2);
    expect(c.content.details.images_missing_alt).toEqual(['/a.png', '/e.png']);
    expect(c.audit_results.NO_ALTS).toBe(true);
  });

  it('tylko alt="" → bez kary NO_ALTS, wynik o 5 pkt wyższy niż z jednym brakiem alt', async () => {
    scrapeHtml = '<html><h1>A</h1><img src="/a.png" alt=""></html>';
    const ok = (await run(createFakeKV(), {}, { ip: '1.1.1.1' })).json.data.client;
    scrapeHtml = '<html><h1>A</h1><img src="/a.png"></html>';
    const bad = (await run(createFakeKV(), {}, { ip: '1.1.1.2' })).json.data.client;
    expect(ok.audit_results.NO_ALTS).toBeUndefined();
    expect(bad.audit_results.NO_ALTS).toBe(true);
    expect(ok.total_score - bad.total_score).toBe(5);
  });

  it('świadek mixturemarketing.pl: schema TAK, 7 obrazków, 0 bez alt, bez NO_ALTS', async () => {
    scrapeHtml = fixture('mixturemarketing-home.html');
    const c = (await run()).json.data.client;
    expect(c.tech.schema_org).toBe(true);
    expect(c.content.images_count).toBe(7);
    expect(c.content.images_no_alt).toBe(0);
    expect(c.audit_results.NO_ALTS).toBeUndefined();
  });

  it('świadek biznesowefilmy.pl: schema TAK (2 bloki ld+json bez dodatkowych atrybutów)', async () => {
    scrapeHtml = fixture('biznesowefilmy-home.html');
    const c = (await run()).json.data.client;
    expect(c.tech.schema_org).toBe(true);
    expect(c.content.images_no_alt).toBe(0);
  });

  it('klucz cache v9: stary wpis v8 z błędnym wynikiem nie wraca, nowy zapis idzie pod v9_live_', async () => {
    expect(AUDIT_CACHE_PREFIX).toBe('v9_live_');
    const kv = createFakeKV();
    const normalized = safeHttpUrl(TEST_URL) as string;
    const v8 = (await auditCacheKey(normalized)).replace(AUDIT_CACHE_PREFIX, 'v8_live_');
    kv.store.set(v8, JSON.stringify({ client: { url: TEST_URL, total_score: 1 } }));
    const { json } = await run(kv);
    expect(json.source).toBeUndefined();
    expect(json.data.client.total_score).not.toBe(1);
    expect(kv.store.has(await auditCacheKey(normalized))).toBe(true);
  });

  it('auditCacheKey = "v9_live_" + pełny SHA-256 adresu; run_audit zapisuje pod tym kluczem (MIX-2377 K3)', async () => {
    const normalized = safeHttpUrl(TEST_URL) as string;
    const oczekiwany = 'v9_live_' + (await sha256Hex(normalized));
    expect(oczekiwany).toMatch(/^v9_live_[0-9a-f]{64}$/);
    expect(await auditCacheKey(normalized)).toBe(oczekiwany);
    const kv = createFakeKV();
    await run(kv);
    expect(kv.store.has(oczekiwany)).toBe(true);
  });
});

// ---- MIX-2447 (Z2, P1 = C): ciało run_audit = wynik ogólny + audit_id; szczegóły tylko w KV ----

/** Klucze szczegółów (kategorie, poprawki, nagłówki, treść strony), które NIE mogą być w ciele. */
const KLUCZE_SZCZEGOLOW = [
  'metrics',
  'scores',
  'opportunities',
  'tech',
  'seo',
  'content',
  'social',
  'security_headers',
  'reputation',
  'audit_results',
  'screenshot',
  'speed_score',
];

/** Wszystkie klucze obiektu JSON (rekurencyjnie). */
function wszystkieKlucze(v: unknown, out = new Set<string>()): Set<string> {
  if (v && typeof v === 'object') {
    for (const [k, w] of Object.entries(v)) {
      out.add(k);
      wszystkieKlucze(w, out);
    }
  }
  return out;
}

function oczekujTylkoWynikuOgolnego(cialo: Record<string, unknown>) {
  const klucze = wszystkieKlucze(cialo);
  for (const k of KLUCZE_SZCZEGOLOW) expect(klucze.has(k), `klucz ${k} w ciele`).toBe(false);
  const client = (cialo.data as { client: Record<string, unknown> }).client;
  for (const k of Object.keys(client)) {
    expect(['url', 'generated_at', 'total_score', 'partial', 'unavailable']).toContain(k);
  }
  expect(Object.keys(cialo.data as object)).toEqual(['client']);
  expect(String(cialo.audit_id)).toMatch(/^[0-9a-f]{64}$/);
}

describe('audit/run_audit — Z2: tylko wynik ogólny i audit_id (MIX-2447)', () => {
  beforeEach(() => {
    envFlagi = { AUDIT_NA_ZYWO: '1' };
  });
  afterEach(() => {
    envFlagi = {};
  });
  it('(−) pomiar na żywo: ciało bez kategorii, poprawek i nagłówków; szczegóły w KV pod audit_id', async () => {
    const { res, cialo, json, kv } = await run();
    expect(res.status).toBe(200);
    oczekujTylkoWynikuOgolnego(cialo);
    expect(cialo.data.client.total_score).toEqual(expect.any(Number));
    expect(cialo.data.client.url).toBe('https://firma.pl/');
    // Bliźniak: pełny wynik jest — ale tylko w KV, pod kluczem z identyfikatora.
    expect(kv.store.has(`audyt:szczegoly:${cialo.audit_id}`)).toBe(true);
    expect(json.data.client.metrics.speed_score).toBe(91);
    expect(json.data.client.metrics.scores).toBeDefined();
    expect(json.data.client.total_score).toBe(cialo.data.client.total_score);
  });

  it('szczegóły zapisane w KV z TTL 24 h (86 400 s), osobno od cache wyniku (v9_live_)', async () => {
    const kv = createFakeKV();
    const opcje: Record<string, unknown> = {};
    const { put } = kv;
    kv.put = async (k: string, v: string, o?: unknown) => {
      opcje[k] = o;
      return put(k, v);
    };
    const { cialo } = await run(kv);
    expect(opcje[`audyt:szczegoly:${cialo.audit_id}`]).toEqual({ expirationTtl: 86_400 });
    expect(cachedKeys(kv)).toHaveLength(1);
  });

  it('(−) trafienie w cache: ciało też bez szczegółów, source=cache, nowy audit_id za każdym razem', async () => {
    const kv = createFakeKV();
    await seedCache(kv, CACHED);
    const a = await run(kv, {}, { ip: '1.1.1.1' });
    const b = await run(kv, {}, { ip: '1.1.1.2' });
    for (const r of [a, b]) {
      expect(r.res.status).toBe(200);
      expect(r.cialo.source).toBe('cache');
      oczekujTylkoWynikuOgolnego(r.cialo);
      expect(r.cialo.data.client.total_score).toBe(77);
      expect(r.json.data.client.metrics.speed_score).toBe(66);
    }
    expect(a.cialo.audit_id).not.toBe(b.cialo.audit_id);
    expect(googleCalls()).toHaveLength(0);
  });

  it('(−) wynik z cache przy awarii PSI: ciało bez szczegółów, z oznaczeniem daty', async () => {
    behaviour.psi = 'http500';
    const { res, cialo } = await run(await kvStale(CACHED));
    expect(res.status).toBe(200);
    expect(cialo.stale).toBe(true);
    oczekujTylkoWynikuOgolnego(cialo);
    expect(cialo.data.client.generated_at).toBe('2026-11-03T10:15:00.000Z');
  });

  it('(−) wynik częściowy: ciało niesie partial/unavailable (T10), ale bez szczegółów', async () => {
    behaviour.scrape = 'reject';
    const { cialo, kv } = await run();
    oczekujTylkoWynikuOgolnego(cialo);
    expect(cialo.partial).toBe(true);
    expect(cialo.data.client.unavailable).toEqual(['scrape']);
    expect(kv.store.has(`audyt:szczegoly:${cialo.audit_id}`)).toBe(true);
  });

  it('(m5) audit_id: 64 znaki hex z crypto.getRandomValues (32 bajty), różny w każdym audycie', async () => {
    const spy = vi.spyOn(crypto, 'getRandomValues');
    const ids = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const { cialo } = await run(createFakeKV(), {}, { ip: `2.2.2.${i}` });
      expect(cialo.audit_id).toMatch(/^[0-9a-f]{64}$/);
      ids.add(cialo.audit_id);
    }
    expect(ids.size).toBe(3);
    const bufory = spy.mock.calls.map((c) => (c[0] as Uint8Array).byteLength);
    expect(bufory.filter((n) => n >= 32).length).toBeGreaterThanOrEqual(3);
  });
});

// ---- R2 (MIX-2447, zasada ukrytej funkcji): flaga AUDIT_NA_ZYWO wyłączona = odpowiedź jak w e06fca7 ----

const kluczeSzczegolowKV = (kv: KV) =>
  [...kv.store.keys()].filter((k) => k.startsWith('audyt:szczegoly:'));

describe('audit/run_audit — R2: flaga AUDIT_NA_ZYWO wyłączona, kontrakt sprzed Z2 (e06fca7)', () => {
  it.each([undefined, '', '0', 'true', ' 1'])(
    '(R2, −) flaga=%j, pomiar: ciało = { status, data: pełny wynik }, bez audit_id i bez wpisu szczegółów w KV',
    async (flaga) => {
      const { res, cialo, kv } = await run(createFakeKV(), {}, { env: { AUDIT_NA_ZYWO: flaga } });
      expect(res.status).toBe(200);
      expect(Object.keys(cialo).sort()).toEqual(['data', 'status']);
      expect(cialo.status).toBe('success');
      expect(cialo.data.client.metrics.speed_score).toBe(91);
      expect(cialo.data.client.metrics.scores).toBeDefined();
      expect(kluczeSzczegolowKV(kv)).toHaveLength(0);
      // Pełny wynik w ciele = dokładnie to, co trafiło do cache wyniku (v9).
      const [klucz] = cachedKeys(kv);
      expect(cialo.data).toEqual(JSON.parse(kv.store.get(klucz) as string));
    },
  );

  it('(R2) trafienie w cache: { status, source: "cache", data: wpis z cache } jak przed Z2', async () => {
    const kv = createFakeKV();
    await seedCache(kv, CACHED);
    const { res, cialo } = await run(kv);
    expect(res.status).toBe(200);
    expect(cialo).toEqual({ status: 'success', source: 'cache', data: CACHED });
    expect(kluczeSzczegolowKV(kv)).toHaveLength(0);
  });

  it('(R2) wynik z cache przy awarii PSI: pełny wpis z oznaczeniem stale/notice jak przed Z2', async () => {
    behaviour.psi = 'http500';
    const { res, cialo } = await run(await kvStale(CACHED));
    expect(res.status).toBe(200);
    expect(cialo).toEqual({
      status: 'success',
      source: 'cache_stale',
      stale: true,
      notice: expect.any(String),
      data: CACHED,
    });
  });

  it('(R2) wynik częściowy: pełny wynik + partial w ciele, bez audit_id', async () => {
    behaviour.scrape = 'reject';
    const { cialo } = await run();
    expect(cialo.partial).toBe(true);
    expect(cialo.audit_id).toBeUndefined();
    expect(cialo.data.client.unavailable).toEqual(['scrape']);
    expect(cialo.data.client.metrics).toBeDefined();
  });

  it('(R2) bliźniak: ta sama prośba z AUDIT_NA_ZYWO=1 → wynik ogólny + audit_id, szczegóły w KV', async () => {
    const { cialo, kv } = await run(createFakeKV(), {}, { env: { AUDIT_NA_ZYWO: '1' } });
    expect(String(cialo.audit_id)).toMatch(/^[0-9a-f]{64}$/);
    expect(cialo.data.client.metrics).toBeUndefined();
    expect(kluczeSzczegolowKV(kv)).toHaveLength(1);
  });
});
