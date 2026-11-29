// MIX-2409 r2 (SPEC-MIX-1315 Z1, forma A7): prawdziwa lista dodatkowych własnych hostów.
// Host dawnego CRM nie może stać w functions/ (strażnik tests/archiwumCrm.test.ts), więc
// przychodzi ze zmiennej AUDYT_HOSTY_WLASNE_DOD (panel Pages; lokalnie wrangler.toml [vars]).
// Ten test czyta wartość z wrangler.toml i puszcza ją przez endpoint audytu: oba hosty (także
// wielkie litery, kropka końcowa, poddomena, cel przekierowania) = 400, 0 fetch do celu, 0 KV.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_CRM } from '../helpers/hostCrm';
import { createFakeKV, fnContext } from '../helpers/fakeD1';

const KORZEN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST_ACCESS = 'mixturemarketing.cloudflareaccess.com';

type Handler = (ctx: never) => Promise<Response>;
type KV = ReturnType<typeof createFakeKV>;

// Kod functions/ ładowany ze ścieżki w zmiennej: tsc korzenia (DOM, bez typów Workers) nie
// wchodzi w ten kod; jego typy sprawdza `tsc -p functions/tsconfig.json`.
const zFunkcji = (rel: string): Promise<unknown> =>
  import(/* @vite-ignore */ path.join(KORZEN, 'functions', rel));
const { onRequestPost } = (await zFunkcji('api/audit/run_audit.ts')) as {
  onRequestPost: Handler;
};
const { ownHostsFromEnv } = (await zFunkcji('api/_shared/publicUrl.ts')) as {
  ownHostsFromEnv: (raw: unknown) => readonly string[] | null;
};

/** Wartość AUDYT_HOSTY_WLASNE_DOD z sekcji [vars] (prosty odczyt TOML: `KLUCZ = "napis"`). */
function zmiennaZSekcjiVars(toml: string): string | undefined {
  let sekcja = '';
  for (const wiersz of toml.split('\n')) {
    const t = wiersz.trim();
    const naglowek = /^\[\[?\s*([^\]]+?)\s*\]\]?$/.exec(t);
    if (naglowek) {
      sekcja = naglowek[1];
      continue;
    }
    const para = /^AUDYT_HOSTY_WLASNE_DOD\s*=\s*"([^"]*)"\s*(#.*)?$/.exec(t);
    if (sekcja === 'vars' && para) return para[1];
  }
  return undefined;
}

const WRANGLER = readFileSync(path.join(KORZEN, 'wrangler.toml'), 'utf8');
const LISTA = zmiennaZSekcjiVars(WRANGLER);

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

async function run(kv: KV, url: string) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: LISTA,
    },
    body: { url, captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await onRequestPost(ctx as never);
  await Promise.all(ctx._waitUntil);
  return { res, json: (await res.json()) as { reason?: string; partial?: boolean } };
}

const hostyWywolan = () => fetchMock.mock.calls.map(([u]) => new URL(String(u)).hostname);
const trafia = (host: string) => (h: string) => h === host || h.endsWith(`.${host}`);

describe('wrangler.toml: [vars] AUDYT_HOSTY_WLASNE_DOD (MIX-2409 r2)', () => {
  it('zmienna jest w [vars] i po parsowaniu zawiera host dawnego CRM i Cloudflare Access', () => {
    expect(LISTA).toBeTypeOf('string');
    const own = ownHostsFromEnv(LISTA);
    expect(own).not.toBeNull();
    expect(own).toContain(HOST_CRM);
    expect(own).toContain(HOST_ACCESS);
  });

  it('odczyt bierze tylko sekcję [vars] (ta sama linia w innej sekcji = brak)', () => {
    const inna = `[[kv_namespaces]]\nAUDYT_HOSTY_WLASNE_DOD = "${HOST_CRM}"\n`;
    expect(zmiennaZSekcjiVars(inna)).toBeUndefined();
    expect(zmiennaZSekcjiVars(`[vars]\nAUDYT_HOSTY_WLASNE_DOD = "a.example"\n`)).toBe('a.example');
  });
});

describe.each([
  ['dawny CRM', HOST_CRM],
  ['Cloudflare Access', HOST_ACCESS],
])('A7 r2: %s z listy wrangler.toml przez endpoint audytu', (_nazwa, host) => {
  it.each([
    ['sam host', `https://${host}/`],
    ['wielkie litery', `https://${host.toUpperCase()}/api/x`],
    ['kropka końcowa', `https://${host}./`],
    ['poddomena', `https://panel.${host}/`],
    ['wszystko naraz, bez schematu', `PANEL.${host.toUpperCase()}./api/`],
  ])('atak: %s → 400, 0 żądań, 0 operacji KV', async (_n, url) => {
    const kv = createFakeKV();
    const { res, json } = await run(kv, url);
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
    const { res, json } = await run(createFakeKV(), 'https://firma.pl/');
    expect(res.status).toBe(200);
    expect(json.partial).toBe(true);
    expect(hostyWywolan()).toContain('firma.pl');
    expect(hostyWywolan().filter(trafia(host))).toEqual([]);
  });
});

describe('A7 r2: bliźniaki (cudze hosty pod tymi samymi sufiksami)', () => {
  it.each([
    ['inny zespół Cloudflare Access', 'https://inna-firma.cloudflareaccess.com/'],
    ['inny projekt Pages', 'https://inny-projekt.pages.dev/'],
  ])('%s → 200, pomiar idzie', async (_n, url) => {
    const { res } = await run(createFakeKV(), url);
    expect(res.status).toBe(200);
    expect(hostyWywolan()).toContain('www.googleapis.com');
  });
});
