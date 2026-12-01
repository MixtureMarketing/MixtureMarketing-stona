// MIX-2437 (SPEC-MIX-1315 Z3, forma ataku A10: ogromna albo wolna odpowiedź).
// Pobranie strony: najwyżej 2 MB treści (strumień, czytnik anulowany przy limicie) i tylko
// `text/html` (allowlista, fail-closed). Za dużo, zły typ albo kapanie = wynik częściowy
// (scrape niedostępny, PSI i Places dalej działają), status 200, żaden wyjątek nie ucieka.
// Każda forma ataku ma test; dozwolone bliźniaki (dokładnie 2 MB, charset, wielkie litery)
// pilnują, żeby strażnik nie był za ostry. Bez sieci: strumienie są atrapami.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost, TIMEOUTS_MS } from './run_audit';
import {
  SCRAPE_MAX_BYTES,
  PageRefusedError,
  isHtmlContentType,
  readCappedBody,
} from '../_shared/odpowiedzStrony';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';
import { zeSzczegolami } from '../../../tests/helpers/szczegolyAudytu';

type Handler = (ctx: never) => Promise<Response>;

class HTMLRewriterStub {
  on() {
    return this;
  }
  transform(res: Response) {
    rewriterInput = res;
    return res;
  }
}
/** Odpowiedź, którą dostał HTMLRewriter (sprawdzenie, że charset strony dochodzi). */
let rewriterInput: Response | null = null;

const PSI_OK = {
  lighthouseResult: {
    audits: { 'largest-contentful-paint': { numericValue: 1800 } },
    categories: { performance: { score: 0.91 } },
  },
};

/** Licznik strumienia-atrapy: ile bajtów strona wydała i czy czytnik został anulowany. */
type Probe = { sent: number; cancelled: boolean };

/**
 * Strumień: `total` bajtów (Infinity = bez końca) w kawałkach po `chunk`, z opcjonalną
 * przerwą `delayMs` przed każdym kawałkiem (kapanie).
 */
function stream(
  total: number,
  chunk: number,
  probe: Probe,
  delayMs = 0,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    {
      async pull(ctrl) {
        if (probe.sent >= total) return ctrl.close();
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        if (probe.cancelled) return;
        const n = Math.min(chunk, total - probe.sent);
        probe.sent += n;
        ctrl.enqueue(new Uint8Array(n).fill(0x61));
      },
      cancel() {
        probe.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
}

/** Strumień, który nic nie wysyła (cisza po nagłówkach); anulowanie zapisuje probe. */
function stall(probe: Probe): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    {
      pull: () => new Promise<void>(() => {}),
      cancel() {
        probe.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
}

let page: () => Response | Promise<Response>;
/** MIX-2444 (scalenie Z3 z Z4, A17): akcja, którą zwraca atrapa siteverify. */
let siteverifyAction: string;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  siteverifyAction = 'audit_run';
  page = () =>
    new Response('<html><title>Firma</title></html>', { headers: { 'content-type': 'text/html' } });
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      // MIX-2444 (scalenie z Z4, A17): siteverify zwraca host i akcję; audyt sprawdza je ściśle.
      return new Response(
        JSON.stringify({
          success: token === 'good',
          hostname: 'mixturemarketing.pl',
          action: siteverifyAction,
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
    return page();
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rewriterInput = null;
});

async function run() {
  const kv = createFakeKV();
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
    },
    body: { url: 'https://firma.pl', companyName: 'Firma', captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as Handler)(ctx as never);
  await Promise.all(ctx._waitUntil);
  const json = zeSzczegolami(await res.json(), kv) as {
    status: string;
    data: { client: { unavailable?: string[]; partial?: boolean; performance?: unknown } };
  };
  return { res, json, unavailable: json.data?.client?.unavailable ?? [] };
}

/** Odmowa: 200, wynik częściowy tylko bez scrape (PSI i Places działają). */
async function expectRefused() {
  const { res, json, unavailable } = await run();
  expect(res.status).toBe(200);
  expect(json.status).toBe('success');
  expect(unavailable).toEqual(['scrape']);
  expect(json.data.client.partial).toBe(true);
}
/** Przyjęcie: pełny wynik. */
async function expectAccepted() {
  const { res, unavailable } = await run();
  expect(res.status).toBe(200);
  expect(unavailable).toEqual([]);
}

const MB2 = SCRAPE_MAX_BYTES;

describe('A10: rozmiar treści strony (limit 2 MB, strumień)', () => {
  it('limit to dokładnie 2 MB = 2 097 152 B', () => {
    expect(SCRAPE_MAX_BYTES).toBe(2_097_152);
  });

  it('atak: strona 2 GB (nagłówek 2 GB, strumień) → odmowa, czytnik anulowany po ~2 MB', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(2 * 1024 ** 3, 64 * 1024, probe), {
        headers: { 'content-type': 'text/html', 'content-length': String(2 * 1024 ** 3) },
      });
    await expectRefused();
    expect(probe.cancelled).toBe(true);
    expect(probe.sent).toBeLessThanOrEqual(MB2 + 64 * 1024);
  });

  it('atak: 2 MB + 1 B → odmowa', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(MB2 + 1, 64 * 1024, probe), { headers: { 'content-type': 'text/html' } });
    await expectRefused();
    expect(probe.cancelled).toBe(true);
  });

  it('bliźniak: dokładnie 2 MB → przyjęte (pełny wynik)', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(MB2, 64 * 1024, probe), { headers: { 'content-type': 'text/html' } });
    await expectAccepted();
    expect(probe.sent).toBe(MB2);
  });

  it('atak: kłamstwo długości przy gzip (Content-Length 100, po dekompresji 3 MB) → odmowa', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(3 * 1024 * 1024, 64 * 1024, probe), {
        headers: {
          'content-type': 'text/html',
          'content-encoding': 'gzip',
          'content-length': '100',
        },
      });
    await expectRefused();
    expect(probe.cancelled).toBe(true);
  });

  it('atak: chunked bez długości (3 MB w kawałkach po 1000 B) → odmowa', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(3 * 1024 * 1024, 1000, probe), {
        headers: { 'content-type': 'text/html' },
      });
    await expectRefused();
    expect(probe.cancelled).toBe(true);
  });

  it('bliźniak: chunked bez długości, 1 MB → przyjęte', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(1024 * 1024, 1000, probe), { headers: { 'content-type': 'text/html' } });
    await expectAccepted();
  });
});

describe('A10: wolna odpowiedź (kapanie po 1 bajcie)', () => {
  it('atak: kapanie po 1 B bez końca → koniec w limicie kroku, funkcja wraca ≤ 10 s, czytnik anulowany', async () => {
    // Limit kroku scrape (8 s) skrócony do 300 ms; ten sam sygnał musi uciąć czytanie treści.
    // Bez przerwania czytania sygnałem strumień kapie wiecznie i test pada na limicie 10 s.
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) =>
      realTimeout(ms === TIMEOUTS_MS.scrape ? 300 : ms),
    );
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(Infinity, 1, probe, 20), { headers: { 'content-type': 'text/html' } });
    const t0 = Date.now();
    await expectRefused();
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(probe.cancelled).toBe(true);
    expect(probe.sent).toBeGreaterThan(0);
  }, 10_000);

  it('limit kroku scrape zostaje 8 s (spec A10)', () => {
    expect(TIMEOUTS_MS.scrape).toBe(8_000);
  });
});

describe('A10: typ treści (allowlista text/html, fail-closed)', () => {
  const withType = (ct: string | null) => () => {
    const r = new Response(new TextEncoder().encode('<html><title>Firma</title></html>'));
    if (ct !== null) r.headers.set('content-type', ct);
    return r;
  };

  it('atak: brak Content-Type → odmowa', async () => {
    page = withType(null);
    expect(page().headers.get('content-type')).toBeNull();
    await expectRefused();
  });

  it('bliźniak: text/html; charset=iso-8859-2 → przyjęte', async () => {
    page = withType('text/html; charset=iso-8859-2');
    await expectAccepted();
  });

  it('bliźniak: wielkie litery TEXT/HTML → przyjęte', async () => {
    page = withType('TEXT/HTML');
    await expectAccepted();
  });

  it('atak: podróbka text/htmlx → odmowa', async () => {
    page = withType('text/htmlx');
    await expectRefused();
  });

  it.each([
    'text/plain',
    'application/octet-stream',
    'image/png',
    'application/xhtml+xml',
    'html',
    '',
  ])('atak: typ %j → odmowa', async (ct) => {
    page = withType(ct);
    await expectRefused();
  });

  it('zły typ nie czyta treści (czytnik anulowany od razu)', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Response(stream(2 * 1024 ** 3, 64 * 1024, probe), {
        headers: { 'content-type': 'image/png' },
      });
    await expectRefused();
    expect(probe.cancelled).toBe(true);
    expect(probe.sent).toBe(0);
  });
});

describe('odpowiedzStrony: funkcje pomocnicze', () => {
  it('isHtmlContentType: allowlista', () => {
    expect(isHtmlContentType('text/html')).toBe(true);
    expect(isHtmlContentType(' Text/Html ; charset=utf-8')).toBe(true);
    expect(isHtmlContentType(null)).toBe(false);
    expect(isHtmlContentType('text/html2')).toBe(false);
    expect(isHtmlContentType('xtext/html')).toBe(false);
    expect(isHtmlContentType('text/plain; x=text/html')).toBe(false);
  });

  it('readCappedBody: dokładnie max przechodzi, max+1 = PageRefusedError', async () => {
    const ok = await readCappedBody(new Response(new Uint8Array(10)), 10);
    expect(ok.byteLength).toBe(10);
    await expect(readCappedBody(new Response(new Uint8Array(11)), 10)).rejects.toBeInstanceOf(
      PageRefusedError,
    );
  });

  it('readCappedBody: abort sygnału w trakcie czytania → odrzucenie z powodem sygnału', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    const ctrl = new AbortController();
    const p = readCappedBody(new Response(stream(Infinity, 1, probe, 10)), MB2, ctrl.signal);
    setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), 50);
    await expect(p).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(probe.cancelled).toBe(true);
  });

  it('readCappedBody: brak ciała → pusta treść', async () => {
    expect((await readCappedBody(new Response(null), 10)).byteLength).toBe(0);
  });

  // Runda r2 weryfikatora (WERDYKT-MIX-2437 r1: mutanty V2, V5).
  it('readCappedBody: sygnał przerwany przed czytaniem → odrzucenie od razu, czytnik anulowany', async () => {
    const probe: Probe = { sent: 0, cancelled: false };
    const ctrl = new AbortController();
    ctrl.abort(new DOMException('timeout', 'TimeoutError'));
    const res = new Response(stream(Infinity, 1, probe, 10));
    await expect(readCappedBody(res, MB2, ctrl.signal)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    expect(probe.cancelled).toBe(true);
  }, 3_000);

  it('readCappedBody: nasłuch abort zdjęty po sukcesie i po odmowie (bez wycieku)', async () => {
    const ctrl = new AbortController();
    const add = vi.spyOn(ctrl.signal, 'addEventListener');
    const rem = vi.spyOn(ctrl.signal, 'removeEventListener');
    await readCappedBody(new Response(new Uint8Array(5)), 10, ctrl.signal);
    await expect(
      readCappedBody(new Response(new Uint8Array(11)), 10, ctrl.signal),
    ).rejects.toBeInstanceOf(PageRefusedError);
    expect(add).toHaveBeenCalledTimes(2);
    expect(rem).toHaveBeenCalledTimes(2);
  });
});

describe('A10 r2: wspólny limit kroku i charset (mutanty V1, V3)', () => {
  it('charset strony dochodzi do HTMLRewritera (windows-1250)', async () => {
    page = () =>
      new Response('<html></html>', {
        headers: { 'content-type': 'text/html; charset=windows-1250' },
      });
    await expectAccepted();
    expect(rewriterInput?.headers.get('content-type')).toBe('text/html; charset=windows-1250');
  });

  it('wolne nagłówki + cisza w treści: łącznie jeden limit kroku (ten sam sygnał), nie dwa', async () => {
    // Limit kroku 8 s skrócony do 1000 ms. Nagłówki po 700 ms, potem treść milczy.
    // Wspólny sygnał: koniec po ~1000 ms. Osobny limit na treść: ~1700 ms (na produkcji 16 s).
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) =>
      realTimeout(ms === TIMEOUTS_MS.scrape ? 1_000 : ms),
    );
    const probe: Probe = { sent: 0, cancelled: false };
    page = () =>
      new Promise<Response>((ok) =>
        setTimeout(
          () =>
            ok(
              new Response(stall(probe), {
                headers: { 'content-type': 'text/html' },
              }),
            ),
          700,
        ),
      );
    const t0 = Date.now();
    await expectRefused();
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(probe.cancelled).toBe(true);
  }, 10_000);
});

describe('MIX-2444: A10 po scaleniu z Z4 (A17 ściśle)', () => {
  it('noga negatywna: siteverify z inną akcją niż audit_run → 403, strona nie pobrana', async () => {
    siteverifyAction = 'contact_form';
    const { res } = await run();
    expect(res.status).toBe(403);
    expect(
      fetchMock.mock.calls.filter(([u]) => String(u).startsWith('https://firma.pl')),
    ).toHaveLength(0);
  });
});
