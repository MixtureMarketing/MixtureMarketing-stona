// MIX-2531 (SPEC-MIX-1315 Z11): każdy przebieg audytu po Turnstile zapisuje JEDNO zdarzenie zdrowia
// w D1 (prawdziwy SQLite z migracją 0012), bez adresu, IP i e-maila; odmowa przed Turnstile nie
// zapisuje nic; błąd D1 nie zmienia odpowiedzi. r2 (po Z7, MIX-2449): to samo na drodze
// strumienia NDJSON — jedno zdarzenie po linii końcowej, czas liczony do niej.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from './run_audit';
import { KLUCZE_ZDARZENIA } from './_zdrowie';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';

type Handler = (ctx: never) => Promise<Response>;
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
const ADRES = 'https://firma-z11.pl';
const IP = '9.9.9.9';

let psi: 'ok' | 'http500';
let dnsPrywatny: boolean;
beforeEach(() => {
  psi = 'ok';
  dnsPrywatny = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (init?.signal?.aborted) throw init.signal.reason;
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
        const v6 = new URL(u).searchParams.get('type') !== 'A';
        const data = dnsPrywatny ? '10.0.0.7' : '93.184.216.34';
        return new Response(JSON.stringify({ Status: 0, Answer: v6 ? [] : [{ type: 1, data }] }));
      }
      if (u.includes('pagespeedonline')) {
        return psi === 'ok'
          ? new Response(JSON.stringify(PSI_OK))
          : new Response('err', { status: 500 });
      }
      if (u.includes('places.googleapis')) {
        return new Response(JSON.stringify({ places: [{ rating: 4.8, userRatingCount: 12 }] }));
      }
      return new Response('<html><title>Firma</title></html>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }),
  );
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Droga = 'json' | 'strumien';
interface Przebieg {
  /** Status HTTP drogi JSON albo kod linii końcowej strumienia (200 dla `result`). */
  status: number;
  /** elapsed_ms linii końcowej strumienia (droga JSON: null). */
  koniecMs: number | null;
  ndjson: boolean;
}

async function przebieg(
  droga: Droga,
  DB: unknown,
  kv = createFakeKV(),
  body: Record<string, unknown> = {},
): Promise<Przebieg> {
  const headers: Record<string, string> = { 'cf-connecting-ip': IP };
  if (droga === 'strumien') headers.Accept = 'application/x-ndjson';
  const ctx = fnContext({
    env: {
      CACHE: kv,
      DB,
      GOOGLE_BACKEND_KEY: 'key',
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      // Z10 (MIX-2500): bez soli audyt odmawia 503 przed Turnstile (ta sama sól co w Z7).
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      // Z7: strumień tylko przy fladze; droga JSON = flaga wyłączona (pełny wynik jak dotąd).
      ...(droga === 'strumien' ? { AUDIT_NA_ZYWO: '1' } : {}),
    },
    body: { url: ADRES, companyName: 'Firma', captcha_token: 'good', ...body },
    headers,
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as Handler)(ctx as never);
  const ndjson = (res.headers.get('Content-Type') ?? '').includes('x-ndjson');
  let status = res.status;
  let koniecMs: number | null = null;
  if (ndjson) {
    const linie = (await res.text())
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const ost = linie[linie.length - 1];
    status = ost.type === 'result' ? 200 : Number(ost.code);
    koniecMs = Number(ost.elapsed_ms);
  }
  await Promise.all(ctx._waitUntil);
  return { status, koniecMs, ndjson };
}

const baza = () => d1Sqlite(['0012_audyt_zdrowie.sql']);
const wiersze = (b: ReturnType<typeof baza>) =>
  b.db.prepare('SELECT * FROM audyt_zdrowie ORDER BY id').all() as Record<string, unknown>[];

describe.each<Droga>(['json', 'strumien'])(
  'Z11 — zdarzenie zdrowia z run_audit (droga %s)',
  (droga) => {
    it('udany pomiar → 1 wiersz ok, PSI 1, Places 1; tylko klucze allowlisty, bez adresu i IP', async () => {
      const b = baza();
      const r = await przebieg(droga, b.DB);
      expect(r.status).toBe(200);
      expect(r.ndjson).toBe(droga === 'strumien');
      const w = wiersze(b);
      expect(w).toHaveLength(1);
      expect(Object.keys(w[0]).sort()).toEqual(['id', ...KLUCZE_ZDARZENIA].sort());
      // MIX-2586 (K1): strumień przy wyłączonym AUDIT_PLACES nie woła Places (0); JSON jak przed Z13.
      expect(w[0]).toMatchObject({
        wynik: 'ok',
        psi_wywolania: 1,
        places_wywolania: droga === 'json' ? 1 : 0,
      });
      expect(typeof w[0].czas_ms).toBe('number');
      const tekst = JSON.stringify(w);
      for (const zakazane of ['firma-z11', IP, 'Firma', '@']) expect(tekst).not.toContain(zakazane);
    });

    it('PSI 500 dwa razy (z ponowieniem) → psi_error, PSI 2 wywołania; czas do końca przebiegu', async () => {
      psi = 'http500';
      // Ponowienie czeka PSI_RETRY_DELAY_MS (1 s) naprawdę; bez podmiany timerów (limit 3 s przed PSI).
      const b = baza();
      const r = await przebieg(droga, b.DB);
      expect(r.status).toBe(503);
      const w = wiersze(b);
      expect(w).toEqual([expect.objectContaining({ wynik: 'psi_error', psi_wywolania: 2 })]);
      // Czas zdarzenia obejmuje ponowienie PSI (≥ 1 s); w strumieniu odpowiedź wychodzi od razu,
      // więc zdarzenie musi czekać na linię końcową (czas ≥ jej elapsed_ms).
      expect(Number(w[0].czas_ms)).toBeGreaterThanOrEqual(1000);
      if (droga === 'strumien') expect(Number(w[0].czas_ms)).toBeGreaterThanOrEqual(r.koniecMs!);
    });

    it('PSI nie zdążył (TimeoutError) → timeout', async () => {
      const real = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) =>
        ms >= 60_000 ? AbortSignal.abort(new DOMException('t', 'TimeoutError')) : real(ms),
      );
      const b = baza();
      const r = await przebieg(droga, b.DB);
      expect(r.status).toBe(503);
      expect(wiersze(b)).toEqual([expect.objectContaining({ wynik: 'timeout' })]);
    });

    it('trafienie w cache → ok, 0 wywołań PSI i Places', async () => {
      const b = baza();
      const kv = createFakeKV();
      await przebieg(droga, b.DB, kv);
      const r = await przebieg(droga, b.DB, kv);
      expect(r.status).toBe(200);
      const w = wiersze(b);
      expect(w).toHaveLength(2);
      expect(w[1]).toMatchObject({ wynik: 'ok', psi_wywolania: 0, places_wywolania: 0 });
    });

    it('odmowa po Turnstile (adres prywatny w DNS) → refused, 0 wywołań', async () => {
      dnsPrywatny = true;
      const b = baza();
      const r = await przebieg(droga, b.DB);
      expect(r.status).toBe(400);
      expect(r.ndjson).toBe(false);
      expect(wiersze(b)).toEqual([
        expect.objectContaining({ wynik: 'refused', psi_wywolania: 0, places_wywolania: 0 }),
      ]);
    });

    it('zły token Turnstile → odmowa i ZERO zdarzeń (to nie jest przebieg)', async () => {
      const b = baza();
      const r = await przebieg(droga, b.DB, createFakeKV(), { captcha_token: 'zly' });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(wiersze(b)).toHaveLength(0);
    });

    it('D1 bez tabeli (błąd zapisu) → odpowiedź audytu bez zmian (200)', async () => {
      const r = await przebieg(droga, d1Sqlite([]).DB);
      expect(r.status).toBe(200);
    });
  },
);
