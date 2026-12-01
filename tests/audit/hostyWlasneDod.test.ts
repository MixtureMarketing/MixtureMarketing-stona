// MIX-2424 (uwagi MIX-2409, SPEC-MIX-1315 Z1, forma A7): prawdziwa lista dodatkowych własnych
// hostów leży w config/audytHostyWlasne.json (poza functions/: strażnik tests/archiwumCrm.test.ts)
// i wchodzi do paczki funkcji przez import. Zmienna AUDYT_HOSTY_WLASNE_DOD jest tylko opcjonalnym
// dodatkiem, a wrangler.toml nie ma już [vars] (`wrangler pages deploy` i tak go nie czyta).
// Ten test puszcza oba hosty BEZ zmiennej: (1) przez moduł źródłowy, (2) przez paczkę esbuild
// funkcji run_audit (ten sam bundler i ten sam import JSON co `wrangler pages deploy`):
// host, wielkie litery, kropka końcowa, poddomena, cel przekierowania = 400, 0 fetch, 0 KV.
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOST_CRM } from '../helpers/hostCrm';
import { createFakeKV, fnContext } from '../helpers/fakeD1';

const KORZEN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST_ACCESS = 'mixturemarketing.cloudflareaccess.com';
const PLIK_LISTY = 'config/audytHostyWlasne.json';
const WEJSCIE = 'functions/api/audit/run_audit.ts';

type Handler = (ctx: never) => Promise<Response>;
type KV = ReturnType<typeof createFakeKV>;

// Kod functions/ ładowany ze ścieżki w zmiennej: tsc korzenia (DOM, bez typów Workers) nie
// wchodzi w ten kod; jego typy sprawdza `tsc -p functions/tsconfig.json`.
const zFunkcji = (rel: string): Promise<unknown> =>
  import(/* @vite-ignore */ path.join(KORZEN, 'functions', rel));
const zrodlo = (await zFunkcji('api/audit/run_audit.ts')) as { onRequestPost: Handler };
const { ownHostsFor } = (await zFunkcji('api/_shared/publicUrl.ts')) as {
  ownHostsFor: (raw: unknown) => { ok: true; hosts: readonly string[] } | { ok: false };
};

// esbuild: ten sam bundler, którego używa wrangler przy `wrangler pages deploy` (Pages Functions).
// Pakiet nie jest bezpośrednią zależnością repo, więc bierzemy kopię z vite (bez nowych pakietów).
// Osobny proces (CLI; bin/esbuild to plik wykonywalny, natywny albo skrypt z shebangiem): API
// esbuild odmawia pracy w środowisku jsdom (inny Uint8Array).
const zVite = createRequire(createRequire(import.meta.url).resolve('vite/package.json'));
const ESBUILD_BIN = path.join(path.dirname(zVite.resolve('esbuild')), '..', 'bin', 'esbuild');

const paczka: { tekst: string; wejscia: string[]; onRequestPost?: Handler } = {
  tekst: '',
  wejscia: [],
};

beforeAll(async () => {
  // Plik paczki w node_modules/.cache (w repo, poza gitem), żeby import przeszedł przez vitest.
  const katalog = path.join(KORZEN, 'node_modules', '.cache', 'mix2424-paczka');
  mkdirSync(katalog, { recursive: true });
  const baza = path.join(katalog, `run_audit-${process.pid}-${Date.now()}`);
  execFileSync(
    ESBUILD_BIN,
    [
      WEJSCIE,
      '--bundle',
      '--format=esm',
      '--platform=neutral',
      '--target=es2022',
      '--conditions=workerd,worker,browser',
      '--main-fields=browser,module,main',
      `--outfile=${baza}.mjs`,
      `--metafile=${baza}.meta.json`,
      '--log-level=error',
    ],
    { cwd: KORZEN, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  paczka.tekst = readFileSync(`${baza}.mjs`, 'utf8');
  const meta = JSON.parse(readFileSync(`${baza}.meta.json`, 'utf8')) as {
    inputs: Record<string, unknown>;
  };
  paczka.wejscia = Object.keys(meta.inputs).map((p) => p.split(path.sep).join('/'));
  const mod = (await import(/* @vite-ignore */ pathToFileURL(`${baza}.mjs`).href)) as {
    onRequestPost: Handler;
  };
  paczka.onRequestPost = mod.onRequestPost;
}, 60_000);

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

let fetchMock: ReturnType<typeof vi.fn>;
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
    if (u.includes('pagespeedonline')) {
      return new Response(
        JSON.stringify({
          lighthouseResult: {
            audits: { 'largest-contentful-paint': { numericValue: 1800 } },
            categories: { performance: { score: 0.91 } },
          },
        }),
      );
    }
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

// Środowisko BEZ AUDYT_HOSTY_WLASNE_DOD (jak Preview/produkcja bez wpisu w panelu).
async function run(handler: Handler, kv: KV, url: string) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
    },
    body: { url, captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await handler(ctx as never);
  await Promise.all(ctx._waitUntil);
  return { res, json: (await res.json()) as { reason?: string; partial?: boolean } };
}

const hostyWywolan = () => fetchMock.mock.calls.map(([u]) => new URL(String(u)).hostname);
const trafia = (host: string) => (h: string) => h === host || h.endsWith(`.${host}`);

describe('config/audytHostyWlasne.json i wrangler.toml (MIX-2424 K1, K4)', () => {
  it('plik listy zawiera host dawnego CRM i Cloudflare Access; ownHostsFor bez zmiennej je ma', () => {
    const plik = JSON.parse(readFileSync(path.join(KORZEN, PLIK_LISTY), 'utf8')) as {
      hosty: string[];
    };
    expect(plik.hosty).toEqual(expect.arrayContaining([HOST_CRM, HOST_ACCESS]));
    const own = ownHostsFor(undefined);
    expect(own.ok).toBe(true);
    expect(own.ok && own.hosts).toEqual(expect.arrayContaining([HOST_CRM, HOST_ACCESS]));
  });

  it('K4: wrangler.toml nie ma [vars] ani przypisania AUDYT_HOSTY_WLASNE_DOD (jedno źródło: plik)', () => {
    const toml = readFileSync(path.join(KORZEN, 'wrangler.toml'), 'utf8');
    const wiersze = toml.split('\n').map((w) => w.trim());
    expect(wiersze.filter((w) => /^\[\s*vars\s*\]/.test(w))).toEqual([]);
    expect(wiersze.filter((w) => /^AUDYT_HOSTY_WLASNE_DOD\s*=/.test(w))).toEqual([]);
  });

  it('paczka esbuild funkcji run_audit wciąga plik listy (import JSON, nie odczyt w czasie działania)', () => {
    expect(paczka.wejscia).toContain(PLIK_LISTY);
    expect(paczka.wejscia).toContain(WEJSCIE);
    expect(paczka.tekst).toContain(HOST_CRM);
    expect(paczka.tekst).toContain(HOST_ACCESS);
    expect(paczka.onRequestPost).toBeTypeOf('function');
  });
});

const WARIANTY = (host: string): [string, string][] => [
  ['sam host', `https://${host}/`],
  ['wielkie litery', `https://${host.toUpperCase()}/api/x`],
  ['kropka końcowa', `https://${host}./`],
  ['poddomena', `https://panel.${host}/`],
  ['wszystko naraz, bez schematu', `PANEL.${host.toUpperCase()}./api/`],
];

describe.each([
  ['moduł źródłowy', () => zrodlo.onRequestPost],
  ['paczka esbuild', () => paczka.onRequestPost!],
])('K1: %s, BEZ zmiennej AUDYT_HOSTY_WLASNE_DOD', (_wariant, handler) => {
  describe.each([
    ['dawny CRM', HOST_CRM],
    ['Cloudflare Access', HOST_ACCESS],
  ])('%s', (_nazwa, host) => {
    it.each(WARIANTY(host))('atak: %s → 400, 0 żądań, 0 operacji KV', async (_n, url) => {
      const kv = createFakeKV();
      const { res, json } = await run(handler(), kv, url);
      expect(res.status).toBe(400);
      expect(json.reason).toBe('url');
      expect(fetchMock).toHaveBeenCalledTimes(0);
      expect(kv.ops).toEqual({ get: 0, put: 0, delete: 0 });
    });

    it.each([
      ['sam host', `https://${host}/api/x`],
      ['poddomena, wielkie litery, kropka', `https://A.${host.toUpperCase()}./`],
    ])('atak: przekierowanie na %s → 0 żądań do tego hosta', async (_n, location) => {
      pages['https://firma.pl/'] = { status: 302, location };
      const { res, json } = await run(handler(), createFakeKV(), 'https://firma.pl/');
      expect(res.status).toBe(200);
      expect(json.partial).toBe(true);
      expect(hostyWywolan()).toContain('firma.pl');
      expect(hostyWywolan().filter(trafia(host))).toEqual([]);
    });
  });

  it.each([
    ['zwykła firma (brak zmiennej to nie 503)', 'https://firma.pl/'],
    ['inny zespół Cloudflare Access', 'https://inna-firma.cloudflareaccess.com/'],
    ['inny projekt Pages', 'https://inny-projekt.pages.dev/'],
  ])('bliźniak: %s → 200, pomiar idzie', async (_n, url) => {
    const { res } = await run(handler(), createFakeKV(), url);
    expect(res.status).toBe(200);
    expect(hostyWywolan()).toContain('www.googleapis.com');
  });
});
