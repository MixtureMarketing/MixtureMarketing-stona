// MIX-2410 (SPEC-MIX-1315 Z4, forma ataku A17): Turnstile audytu sprawdzany ściśle (hostname
// z allowlisty, action = audit_run, token jednorazowy) oraz łączny limit 3 s na kroki przed PSI
// (siteverify + KV + DoH). Zegar sztuczny (vi.useFakeTimers): zawieszony krok = odmowa dokładnie
// po 3 s, bez PSI i bez zużycia limitów. Przy każdej odmowie liczymy wszystkie wywołania fetch.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from './run_audit';
import {
  AUDIT_TURNSTILE_HOSTS,
  PRE_PSI_LIMIT_MS,
  auditTurnstileExpect,
  withDeadline,
} from './_przedPsi';
import { AUDIT_TURNSTILE_ACTION } from '../../../lib/audit/turnstileAction';
import { auditTargetHost } from '../_shared/auditCache';
import { LIVE_AUDITS_PER_HOST_PER_HOUR } from './run_audit';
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

/** Jak odpowiada siteverify: pola odpowiedzi albo zawieszenie (opóźnienie w ms / na zawsze). */
let siteverify: {
  hostname?: unknown;
  action?: unknown;
  /** Cloudflare: token użyty drugi raz = success:false, `timeout-or-duplicate`. */
  oneTime: boolean;
  delayMs?: number | 'hang';
  /** Odpowiedz po opóźnieniu nawet po przerwaniu (spóźniony krok). */
  ignoreAbort?: boolean;
};
let dohDelay: number | 'hang' | undefined;
let dohIgnoreAbort = false;
let usedTokens: Set<string>;
let fetchMock: ReturnType<typeof vi.fn>;
const signals: Record<string, AbortSignal | undefined> = {};

/** Odpowiedź po `delay` ms zegara (sztucznego) albo nigdy; przerwanie sygnałem = odrzucenie. */
function later(
  make: () => Response,
  delay: number | 'hang' | undefined,
  signal?: AbortSignal | null,
  ignoreAbort = false,
): Promise<Response> {
  if (delay === undefined) return Promise.resolve(make());
  return new Promise((resolve, reject) => {
    if (delay !== 'hang') setTimeout(() => resolve(make()), delay);
    if (!ignoreAbort && signal) {
      if (signal.aborted) return reject(signal.reason);
      signal.addEventListener('abort', () => reject(signal.reason));
    }
  });
}

beforeEach(() => {
  siteverify = { hostname: 'mixturemarketing.pl', action: 'audit_run', oneTime: true };
  dohDelay = undefined;
  dohIgnoreAbort = false;
  usedTokens = new Set();
  for (const k of Object.keys(signals)) delete signals[k];
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      signals.siteverify = init?.signal ?? undefined;
      const token = new URLSearchParams(String(init?.body)).get('response') ?? '';
      const make = () => {
        const dup = siteverify.oneTime && usedTokens.has(token);
        usedTokens.add(token);
        const ok = token.startsWith('good') && !dup;
        return new Response(
          JSON.stringify(
            ok
              ? { success: true, hostname: siteverify.hostname, action: siteverify.action }
              : { success: false, 'error-codes': [dup ? 'timeout-or-duplicate' : 'invalid'] },
          ),
        );
      };
      return later(make, siteverify.delayMs, init?.signal, siteverify.ignoreAbort);
    }
    if (u.startsWith('https://cloudflare-dns.com/')) {
      signals.doh = init?.signal ?? undefined;
      const type = new URL(u).searchParams.get('type');
      const Answer = type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [];
      return later(
        () => new Response(JSON.stringify({ Status: 0, Answer })),
        dohDelay,
        init?.signal,
        dohIgnoreAbort,
      );
    }
    if (u.includes('pagespeedonline')) return new Response(JSON.stringify(PSI_OK));
    if (u.includes('places.googleapis')) return new Response(JSON.stringify({ places: [] }));
    return new Response('<html><title>Firma</title></html>', { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type AuditJson = { status?: string; reason?: string; source?: string };

function start(kv: KV, opts: { token?: string; env?: Record<string, unknown>; url?: string } = {}) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      ...opts.env,
    },
    body: { url: opts.url ?? 'https://firma.pl', captcha_token: opts.token ?? 'good-1' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  return (onRequestPost as unknown as Handler)(ctx as never).then(async (res) => {
    await Promise.all(ctx._waitUntil);
    return { res, json: (await res.json()) as AuditJson };
  });
}

const calledUrls = () => fetchMock.mock.calls.map(([u]) => String(u));
const googleCalls = () => calledUrls().filter((u) => u.includes('googleapis'));
const dohCalls = () => calledUrls().filter((u) => u.includes('cloudflare-dns'));
const gateKeys = (kv: KV) => [...kv.store.keys()].filter((k) => k.startsWith('gate:'));
const logged = () =>
  vi
    .mocked(console.error)
    .mock.calls.map((c) => c.map(String).join(' '))
    .join('\n');

describe('A17: Turnstile audytu — action, hostname, token jednorazowy (MIX-2410)', () => {
  it('stała akcji wspólna dla frontu i serwera = audit_run; host produkcji jedyny domyślny', () => {
    expect(AUDIT_TURNSTILE_ACTION).toBe('audit_run');
    expect(auditTurnstileExpect({})).toEqual({
      hostnames: ['mixturemarketing.pl'],
      action: 'audit_run',
    });
    expect(AUDIT_TURNSTILE_HOSTS).toEqual(['mixturemarketing.pl']);
  });

  it('pozytyw: poprawny token z host i akcją → pomiar (200, PSI wywołany)', async () => {
    const { res, json } = await start(createFakeKV());
    expect(res.status).toBe(200);
    expect(json.status).toBe('success');
    expect(googleCalls().some((u) => u.includes('pagespeedonline'))).toBe(true);
  });

  it.each([
    ['zła akcja (token z kalkulatora)', { action: 'public_quote' }, 'captcha: action'],
    ['akcja wielkimi literami', { action: 'AUDIT_RUN' }, 'captcha: action'],
    ['brak akcji', { action: undefined }, 'captcha: action'],
    ['akcja nie-tekst', { action: ['audit_run'] }, 'captcha: action'],
    ['zły host', { hostname: 'evil.example' }, 'captcha: hostname'],
    [
      'host z doklejonym sufiksem',
      { hostname: 'mixturemarketing.pl.evil.example' },
      'captcha: hostname',
    ],
    [
      'poddomena (allowlista dokładna)',
      { hostname: 'www.mixturemarketing.pl' },
      'captcha: hostname',
    ],
    ['host wielkimi literami', { hostname: 'MIXTUREMARKETING.PL' }, 'captcha: hostname'],
    ['brak hosta', { hostname: undefined }, 'captcha: hostname'],
  ])('atak: %s → 403, 0 żądań do Google i DNS, 0 liczników', async (_n, over, reason) => {
    Object.assign(siteverify, over);
    const kv = createFakeKV();
    const { res, json } = await start(kv);
    expect(res.status).toBe(403);
    expect(json.reason).toBe('captcha'); // publicznie jak MIX-1324; szczegół w logu
    expect(logged()).toContain(`odmowa 403: ${reason}`);
    expect(googleCalls()).toEqual([]);
    expect(dohCalls()).toEqual([]);
    expect(gateKeys(kv)).toEqual([]);
  });

  it('atak: ten sam token drugi raz → 403 (siteverify: timeout-or-duplicate), bez drugiego PSI', async () => {
    const kv = createFakeKV();
    const first = await start(kv, { token: 'good-raz' });
    expect(first.res.status).toBe(200);
    const psiAfterFirst = googleCalls().filter((u) => u.includes('pagespeedonline')).length;
    const second = await start(createFakeKV(), { token: 'good-raz', url: 'https://inna-firma.pl' });
    expect(second.res.status).toBe(403);
    expect(second.json.reason).toBe('captcha');
    expect(logged()).toContain('odmowa 403: captcha: odrzucony');
    expect(googleCalls().filter((u) => u.includes('pagespeedonline')).length).toBe(psiAfterFirst);
  });

  it('host Preview tylko z AUDIT_TURNSTILE_EXTRA_HOSTS (dokładny); wpis z gwiazdką pominięty', async () => {
    siteverify.hostname = 'podglad.mixturemarketing-stona.pages.dev';
    expect((await start(createFakeKV(), { token: 'good-a' })).res.status).toBe(403);
    const ok = await start(createFakeKV(), {
      token: 'good-b',
      env: { AUDIT_TURNSTILE_EXTRA_HOSTS: ' podglad.mixturemarketing-stona.pages.dev ' },
    });
    expect(ok.res.status).toBe(200);
    const star = await start(createFakeKV(), {
      token: 'good-c',
      env: { AUDIT_TURNSTILE_EXTRA_HOSTS: '*.mixturemarketing-stona.pages.dev' },
    });
    expect(star.res.status).toBe(403);
    expect(star.json.reason).toBe('captcha');
    expect(logged()).toContain('odmowa 403: captcha: hostname');
  });

  it('sekret testowy poza Preview → 503 bez zapytania do siteverify', async () => {
    const { res } = await start(createFakeKV(), {
      env: { TURNSTILE_SECRET: '1x0000000000000000000000000000000AA' },
    });
    expect(res.status).toBe(503);
    expect(calledUrls()).toEqual([]);
  });
});

describe('Z4: łączny limit 3 s na kroki przed PSI (zegar sztuczny)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  /** Pętla zdarzeń (prawdziwa): handler czyta treść żądania poza mikrozadaniami. */
  const tick = () => new Promise<void>((r) => setImmediate(r));

  /** Prawdziwy czas (performance.now nie jest podmieniany: toFake = tylko setTimeout/clearTimeout). */
  const TRACK_REAL_MS = 4_000; // poniżej domyślnego limitu testu (5 s)

  /**
   * Uruchamia audyt i czeka (prawdziwymi tickami, bez ruszania zegara), aż handler zapyta
   * siteverify, czyli zegar limitu już biegnie od chwili 0. Zwraca obietnicę z flagą.
   * MIX-2455: przed siteverify handler czyta treść żądania i liczy klucz cache przez
   * crypto.subtle.digest (pula wątków libuv, nie mikrozadania). Pod obciążeniem nie mieściło się
   * to w stałej liczbie 500 ticków — test padał, a jego handler dobiegał w NASTĘPNYM teście
   * (wołał jego fetchMock i jego zegar). Czekamy więc do limitu prawdziwego czasu, nie ticków.
   */
  async function track(kv: KV, opts?: Parameters<typeof start>[1]) {
    const box: { done: boolean } = { done: false };
    const p = start(kv, opts).then((o) => {
      box.done = true;
      return o;
    });
    const t0 = performance.now();
    while (performance.now() - t0 < TRACK_REAL_MS) {
      if (calledUrls().some((u) => u.includes('challenges.cloudflare.com'))) break;
      await tick();
    }
    expect(calledUrls().some((u) => u.includes('challenges.cloudflare.com'))).toBe(true);
    return { box, p };
  }

  it('limit to 3000 ms', () => {
    expect(PRE_PSI_LIMIT_MS).toBe(3000);
  });

  it('zawieszony siteverify → odmowa 503 dokładnie po 3 s (nie wcześniej), bez PSI i liczników', async () => {
    siteverify.delayMs = 'hang';
    const kv = createFakeKV();
    const { box, p } = await track(kv);
    await vi.advanceTimersByTimeAsync(PRE_PSI_LIMIT_MS - 1);
    for (let i = 0; i < 20; i++) await tick(); // szansa na (błędne) wcześniejsze rozstrzygnięcie
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const { res, json } = await p;
    expect(res.status).toBe(503);
    expect(json.reason).toBe('przed-psi');
    expect(googleCalls()).toEqual([]);
    expect(dohCalls()).toEqual([]);
    expect(gateKeys(kv)).toEqual([]);
    // zapytanie do siteverify dostało sygnał i zostało przerwane
    expect(signals.siteverify?.aborted).toBe(true);
  });

  it('zawieszony DoH → 503 po 3 s, bez PSI i bez zużycia limitów', async () => {
    dohDelay = 'hang';
    const kv = createFakeKV();
    const { box, p } = await track(kv);
    await vi.advanceTimersByTimeAsync(PRE_PSI_LIMIT_MS - 1);
    for (let i = 0; i < 20; i++) await tick(); // szansa na (błędne) wcześniejsze rozstrzygnięcie
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const { res, json } = await p;
    expect(res.status).toBe(503);
    expect(json.reason).toBe('przed-psi');
    expect(dohCalls().length).toBeGreaterThan(0);
    expect(googleCalls()).toEqual([]);
    expect(gateKeys(kv)).toEqual([]);
    expect(signals.doh?.aborted).toBe(true);
  });

  it('zawieszony odczyt KV (cache) → 503 po 3 s', async () => {
    const kv = createFakeKV();
    kv.get = () => new Promise(() => {});
    const { box, p } = await track(kv);
    await vi.advanceTimersByTimeAsync(PRE_PSI_LIMIT_MS - 1);
    for (let i = 0; i < 20; i++) await tick(); // szansa na (błędne) wcześniejsze rozstrzygnięcie
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const { res, json } = await p;
    expect(res.status).toBe(503);
    expect(json.reason).toBe('przed-psi');
    expect(googleCalls()).toEqual([]);
  });

  it('limit ŁĄCZNY: siteverify 2 s + DoH 2 s (każdy krok osobno < 3 s) → 503 po 3 s', async () => {
    siteverify.delayMs = 2000;
    dohDelay = 2000;
    const kv = createFakeKV();
    const { box, p } = await track(kv);
    await vi.advanceTimersByTimeAsync(PRE_PSI_LIMIT_MS - 1);
    for (let i = 0; i < 20; i++) await tick(); // szansa na (błędne) wcześniejsze rozstrzygnięcie
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const { res } = await p;
    expect(res.status).toBe(503);
    expect(googleCalls()).toEqual([]);
    expect(gateKeys(kv)).toEqual([]);
  });

  it('spóźniony siteverify (odpowiada po 3,5 s mimo przerwania) → 503, później ani PSI, ani liczników', async () => {
    siteverify.delayMs = 3500;
    siteverify.ignoreAbort = true;
    const kv = createFakeKV();
    const { p } = await track(kv);
    await vi.advanceTimersByTimeAsync(PRE_PSI_LIMIT_MS);
    const { res } = await p;
    expect(res.status).toBe(503);
    await vi.advanceTimersByTimeAsync(5000);
    expect(googleCalls()).toEqual([]);
    expect(dohCalls()).toEqual([]);
    expect(gateKeys(kv)).toEqual([]);
  });

  it('spóźniony DoH (odpowiada po 3,5 s mimo przerwania) → 503, później liczniki nietknięte', async () => {
    dohDelay = 3500;
    dohIgnoreAbort = true;
    const kv = createFakeKV();
    const { p } = await track(kv);
    await vi.advanceTimersByTimeAsync(PRE_PSI_LIMIT_MS);
    const { res } = await p;
    expect(res.status).toBe(503);
    await vi.advanceTimersByTimeAsync(5000);
    for (let i = 0; i < 20; i++) await tick();
    expect(dohCalls().length).toBeGreaterThan(0);
    expect(googleCalls()).toEqual([]);
    expect(gateKeys(kv)).toEqual([]);
  });

  it('noga dozwolona: siteverify 1,5 s + DoH 1 s (razem 2,5 s) → pomiar idzie (200)', async () => {
    siteverify.delayMs = 1500;
    dohDelay = 1000;
    const { p } = await track(createFakeKV());
    await vi.advanceTimersByTimeAsync(2600);
    // dalej bez ruszania zegara: limit (3 s) nie może już zadziałać, wynik musi przyjść sam
    const { res } = await p;
    expect(res.status).toBe(200);
    expect(googleCalls().some((u) => u.includes('pagespeedonline'))).toBe(true);
  });

  // MIX-2441 (scalenie Z4 + Z5): limit na host celu (A12, MIX-2411) to krok PRZED PSI, więc
  // siedzi w łącznym budżecie 3 s: odmowa 429 przychodzi przed upływem 3 s i przed PSI, a
  // zawieszony licznik hosta kończy się 503 dokładnie po 3 s (nie wisi, nie woła PSI).
  const hostKey = (url: string) => `gate:audit-run:host:${auditTargetHost(url)}`;

  it('A12 w budżecie 3 s: host wyczerpany, siteverify 1,5 s + DoH 1 s → 429 przed 3 s, 0 PSI, budżet doby nietknięty', async () => {
    siteverify.delayMs = 1500;
    dohDelay = 1000;
    const kv = createFakeKV();
    kv.store.set(hostKey('https://firma.pl'), String(LIVE_AUDITS_PER_HOST_PER_HOUR));
    const { box, p } = await track(kv);
    await vi.advanceTimersByTimeAsync(2600);
    for (let i = 0; i < 20; i++) await tick();
    // odmowa już jest, choć zegar nie doszedł do 3 s (limit nie mógł zadziałać)
    expect(box.done).toBe(true);
    const { res, json } = await p;
    expect(res.status).toBe(429);
    expect(json.reason).toBe('limit hosta');
    expect(logged()).toContain('limit hosta');
    expect(googleCalls()).toEqual([]);
    expect(kv.store.get(hostKey('https://firma.pl'))).toBe(String(LIVE_AUDITS_PER_HOST_PER_HOUR));
    expect(gateKeys(kv).some((k) => k.startsWith('gate:audit-run:day:'))).toBe(false);
    // dozwolony bliźniak: inny host w tym samym KV przechodzi do pomiaru
    siteverify.delayMs = undefined;
    dohDelay = undefined;
    const ok = start(kv, { token: 'good-2', url: 'https://inna-firma.pl' });
    await vi.advanceTimersByTimeAsync(0);
    expect((await ok).res.status).toBe(200);
    expect(googleCalls().some((u) => u.includes('pagespeedonline'))).toBe(true);
  });

  it('A12 w budżecie 3 s: zawieszony odczyt licznika hosta → 503 dokładnie po 3 s, bez PSI', async () => {
    const kv = createFakeKV();
    const realGet = kv.get.bind(kv);
    const key = hostKey('https://firma.pl');
    kv.get = ((k: string, t?: 'json' | 'text') =>
      k === key ? new Promise(() => {}) : realGet(k, t)) as typeof kv.get;
    const { box, p } = await track(kv);
    await vi.advanceTimersByTimeAsync(PRE_PSI_LIMIT_MS - 1);
    for (let i = 0; i < 20; i++) await tick();
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const { res, json } = await p;
    expect(res.status).toBe(503);
    expect(json.reason).toBe('przed-psi');
    expect(googleCalls()).toEqual([]);
    expect(gateKeys(kv).some((k) => k.startsWith('gate:audit-run:day:'))).toBe(false);
  });

  it('po udanym przejściu zegar limitu jest sprzątnięty (brak wiszących timerów)', async () => {
    const { p } = await track(createFakeKV());
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('withDeadline (jednostkowo)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('wynik przed limitem przechodzi; wynik po przerwaniu = onTimeout; błąd po limicie nie wycieka', async () => {
    const fast = await withDeadline(
      100,
      async () => 'ok',
      () => 'timeout',
    );
    expect(fast).toBe('ok');

    let seen: AbortSignal | undefined;
    const slow = withDeadline(
      100,
      (signal) => {
        seen = signal;
        return new Promise<string>((_, rej) => setTimeout(() => rej(new Error('późno')), 500));
      },
      () => 'timeout',
    );
    await vi.advanceTimersByTimeAsync(100);
    await expect(slow).resolves.toBe('timeout');
    expect(seen?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(500); // odrzucenie po limicie nie jest nieobsłużone
  });
});
