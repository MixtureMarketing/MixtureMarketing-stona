// MIX-2498 (spec Z14): adres strony bez e-maila żyje w KV najwyżej 24 h. Każdy zapis KV na
// ścieżce audytu na żywo, którego klucz albo wartość zawiera adres (host) strony, ma
// `expirationTtl` ≤ 86 400 s: cache wyniku (run_audit), szczegóły pod audit_id
// (_szczegolyAudytu), licznik hosta celu (publicGate). Ślad PSI (_psi, 7 dni) i licznik dobowy
// (2 doby) nie mogą zawierać adresu. Atrapa KV łapie opcje każdego `put` na prawdziwej ścieżce.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from './run_audit';
import { SZCZEGOLY_PREFIX, SZCZEGOLY_TTL_S, zapiszSzczegoly } from './_szczegolyAudytu';
import { PSI_DIAG_KEY, PSI_DIAG_OK_KEY, recordPsiDiag } from './_psi';
import { AUDIT_CACHE_PREFIX } from '../_shared/auditCache';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

type Handler = (ctx: never) => Promise<Response>;
const DOBA_S = 86_400;
const HOST = 'sklep-z14.pl';
const URL_AUDYTU = `https://${HOST}/oferta`;
const HTML_CT = { 'content-type': 'text/html; charset=utf-8' };
const PSI_OK = {
  lighthouseResult: {
    audits: { 'largest-contentful-paint': { numericValue: 1800 } },
    categories: { performance: { score: 0.91 }, seo: { score: 0.9 } },
  },
};

class HTMLRewriterStub {
  on() {
    return this;
  }
  transform(res: Response) {
    return res;
  }
}

let psi: 'ok' | 'http500';
beforeEach(() => {
  psi = 'ok';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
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
        const Answer = type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [];
        return new Response(JSON.stringify({ Status: 0, Answer }));
      }
      if (u.includes('pagespeedonline')) {
        if (psi === 'http500') return new Response('{"error":{}}', { status: 500 });
        return new Response(JSON.stringify(PSI_OK));
      }
      if (u.includes('places.googleapis')) return new Response(JSON.stringify({ places: [] }));
      return new Response('<html><title>Sklep</title></html>', { status: 200, headers: HTML_CT });
    }),
  );
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Zapis {
  klucz: string;
  wartosc: string;
  opcje: { expirationTtl?: number } | undefined;
}
/** Atrapa KV, która zapamiętuje klucz, wartość i opcje każdego `put`. */
function kvZOpcjami() {
  const kv = createFakeKV();
  const zapisy: Zapis[] = [];
  const { put } = kv;
  (kv as { put: unknown }).put = async (k: string, v: string, o?: { expirationTtl?: number }) => {
    zapisy.push({ klucz: k, wartosc: String(v), opcje: o });
    return put(k, v);
  };
  return { kv, zapisy };
}

async function audyt(kv: ReturnType<typeof createFakeKV>) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      AUDIT_NA_ZYWO: '1',
    },
    body: { url: URL_AUDYTU, captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '5.6.7.8' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as Handler)(ctx as never);
  await Promise.all(ctx._waitUntil);
  return res;
}

const zAdresem = (z: Zapis) => z.klucz.includes(HOST) || z.wartosc.includes(HOST);
const ttlDoby = (z: Zapis) =>
  typeof z.opcje?.expirationTtl === 'number' &&
  z.opcje.expirationTtl > 0 &&
  z.opcje.expirationTtl <= DOBA_S;

describe('KV z adresem strony: najwyżej 24 h (MIX-2498, Z14)', () => {
  it('(+) audyt na żywo: każdy zapis KV z adresem ma expirationTtl ≤ 86400 (cache, szczegóły, licznik hosta)', async () => {
    const { kv, zapisy } = kvZOpcjami();
    const res = await audyt(kv);
    expect(res.status).toBe(200);
    const adresowe = zapisy.filter(zAdresem);
    // Test nie jest pusty: są wszystkie trzy rodzaje zapisów z adresem.
    expect(adresowe.some((z) => z.klucz.startsWith(AUDIT_CACHE_PREFIX))).toBe(true);
    expect(adresowe.some((z) => z.klucz.startsWith(SZCZEGOLY_PREFIX))).toBe(true);
    expect(adresowe.some((z) => z.klucz === `gate:audit-run:host:${HOST}`)).toBe(true);
    for (const z of adresowe)
      expect(ttlDoby(z), `${z.klucz} ${JSON.stringify(z.opcje)}`).toBe(true);
    // Cache wyniku i szczegóły: dokładnie doba (nie krócej niż obiecane 24 h dla e-maila).
    const cache = adresowe.find((z) => z.klucz.startsWith(AUDIT_CACHE_PREFIX));
    expect(cache?.opcje).toEqual({ expirationTtl: DOBA_S });
  });

  it('(−) zapisy z TTL dłuższym niż doba (ślad PSI, licznik dobowy) nie zawierają adresu', async () => {
    for (const tryb of ['ok', 'http500'] as const) {
      psi = tryb;
      const { kv, zapisy } = kvZOpcjami();
      await audyt(kv);
      const dlugie = zapisy.filter((z) => !ttlDoby(z));
      for (const z of dlugie) {
        expect(z.klucz, tryb).not.toContain(HOST);
        expect(z.wartosc, `${tryb} ${z.klucz}`).not.toContain(HOST);
        expect(z.wartosc, `${tryb} ${z.klucz}`).not.toMatch(/https?:/);
      }
      const diag = tryb === 'ok' ? PSI_DIAG_OK_KEY : PSI_DIAG_KEY;
      expect(
        zapisy.some((z) => z.klucz === diag),
        tryb,
      ).toBe(true);
    }
  });

  it('(+) zapiszSzczegoly: TTL = SZCZEGOLY_TTL_S ≤ 86400 na ścieżce zapisu', async () => {
    expect(SZCZEGOLY_TTL_S).toBeLessThanOrEqual(DOBA_S);
    const { kv, zapisy } = kvZOpcjami();
    await zapiszSzczegoly(kv as never, 'a'.repeat(64), { client: { url: URL_AUDYTU } });
    expect(zapisy).toHaveLength(1);
    expect(zapisy[0].wartosc).toContain(HOST);
    expect(zapisy[0].opcje).toEqual({ expirationTtl: SZCZEGOLY_TTL_S });
    expect(ttlDoby(zapisy[0])).toBe(true);
  });

  it('(−) recordPsiDiag: ślad (7 dni) bez adresu strony, także przy błędzie', async () => {
    const { kv, zapisy } = kvZOpcjami();
    await recordPsiDiag(kv as never, { ok: true, czas_ms: 1200 });
    await recordPsiDiag(kv as never, { ok: false, status: 500, reason: 'inny', czas_ms: 900 });
    expect(zapisy.map((z) => z.klucz).sort()).toEqual([PSI_DIAG_KEY, PSI_DIAG_OK_KEY].sort());
    for (const z of zapisy) expect(z.wartosc).not.toMatch(/https?:|\.pl/);
  });
});
