// MIX-2448 (Z8): cron dobowego pomiaru mixturemarketing.pl. Zapis wpisu z datą i liczbami;
// każdy błąd pomiaru (PSI HTTP 500, wyjątek, brak kategorii, nieudany scrape) zostawia stary
// wpis i nie zapisuje zer. KV jako atrapa w pamięci, fetch i HTMLRewriter jako atrapy.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import worker, { bramkaCelu, CEL_POMIARU, zmierzIZapisz, type Env } from './index';
import { MAX_REDIRECTS } from '../../functions/api/_shared/publicUrl';
import { KLUCZ_WYNIKU_MM, TTL_WYNIKU_MM_S } from '../../functions/api/audit/_wynikMm';
import { createFakeKV } from '../../tests/helpers/fakeD1';

class HTMLRewriterStub {
  on() {
    return this;
  }
  transform(res: Response) {
    return res;
  }
}

const NAGLOWKI_OK: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'geolocation=(), camera=()',
  'x-frame-options': 'DENY',
};
const PSI_OK = {
  lighthouseResult: {
    audits: { 'largest-contentful-paint': { numericValue: 1800 } },
    categories: {
      performance: { score: 0.91 },
      accessibility: { score: 0.8 },
      seo: { score: 1 },
      'best-practices': { score: 0.9 },
    },
  },
};

type Tryb = 'ok' | 'http500' | 'wyjatek' | 'bez-wyniku' | 'bez-kategorii';
let psi: Tryb;
let scrape: 'ok' | 'http403' | 'obcy-host';
let fetchMock: ReturnType<typeof vi.fn>;
const TERAZ = new Date('2026-11-30T03:17:00.000Z');
const SEKRET = 'sekret-klucz-psi-1234';

beforeEach(() => {
  psi = 'ok';
  scrape = 'ok';
  fetchMock = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('pagespeedonline')) {
      if (psi === 'wyjatek') throw new TypeError('network error');
      if (psi === 'http500')
        return new Response('{"error":{"status":"INTERNAL"}}', { status: 500 });
      if (psi === 'bez-wyniku') return new Response('{}', { status: 200 });
      if (psi === 'bez-kategorii') {
        return new Response(
          JSON.stringify({
            lighthouseResult: { audits: {}, categories: { performance: { score: 0.9 } } },
          }),
        );
      }
      return new Response(JSON.stringify(PSI_OK));
    }
    if (u.startsWith('http://')) {
      return new Response('', { status: 301, headers: { location: CEL_POMIARU } });
    }
    if (scrape === 'http403') return new Response('forbidden', { status: 403 });
    if (scrape === 'obcy-host' && u === CEL_POMIARU) {
      return new Response('', { status: 302, headers: { location: 'https://obcy.example/' } });
    }
    return new Response('<html><title>MM</title></html>', { headers: NAGLOWKI_OK });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const nowyEnv = (kv = createFakeKV()) => ({
  kv,
  env: { CACHE: kv, GOOGLE_BACKEND_KEY: SEKRET } as unknown as Env,
});
const STARY = JSON.stringify({
  wersja: 1,
  zmierzono: '2026-11-29T03:17:00.000Z',
  total_score: 70,
  kategorie: { szybkosc: 70, dostepnosc: 70, seo: 70, bezpieczenstwo: 71 },
});

describe('workers/wynik-mm — cron zapisuje wynik', () => {
  it('zapisuje wpis z datą pomiaru, wynikiem ogólnym i 4 kategoriami pod stałym kluczem', async () => {
    const { kv, env } = nowyEnv();
    const w = await zmierzIZapisz(env, TERAZ);
    expect(w.zapisano).toBe(true);
    const wpis = JSON.parse(kv.store.get(KLUCZ_WYNIKU_MM) as string);
    expect(wpis).toEqual({
      wersja: 1,
      zmierzono: '2026-11-30T03:17:00.000Z',
      // atrapa HTMLRewritera nic nie wykrywa: −10 pixel, −5 H1, −5 analityka (LCP 1,8 s bez kary)
      total_score: 80,
      kategorie: { szybkosc: 91, dostepnosc: 80, seo: 100, bezpieczenstwo: 100 },
    });
    expect(kv.ops.put).toBe(1);
  });

  it('mierzy stałą stronę główną i wywołuje PSI z kluczem z sekretu', async () => {
    const { env } = nowyEnv();
    await zmierzIZapisz(env, TERAZ);
    const psiUrl = String(
      fetchMock.mock.calls.find(([u]) => String(u).includes('pagespeedonline'))?.[0],
    );
    expect(psiUrl).toContain(encodeURIComponent('https://mixturemarketing.pl/'));
    expect(psiUrl).toContain(`key=${SEKRET}`);
    expect(CEL_POMIARU).toBe('https://mixturemarketing.pl/');
  });

  it('TTL wpisu w KV nie krótszy niż 7 dni (stary wpis ma być widoczny jako nieaktualny)', async () => {
    const kv = createFakeKV();
    const opcje: unknown[] = [];
    const { put } = kv;
    kv.put = async (k: string, v: string, o?: unknown) => {
      opcje.push(o);
      return put(k, v);
    };
    await zmierzIZapisz(nowyEnv(kv).env, TERAZ);
    expect(opcje).toEqual([{ expirationTtl: TTL_WYNIKU_MM_S }]);
    expect(TTL_WYNIKU_MM_S).toBeGreaterThanOrEqual(7 * 86_400);
  });

  it('nadpisuje stary wpis nowym pomiarem', async () => {
    const { kv, env } = nowyEnv();
    kv.store.set(KLUCZ_WYNIKU_MM, STARY);
    await zmierzIZapisz(env, TERAZ);
    expect(JSON.parse(kv.store.get(KLUCZ_WYNIKU_MM) as string).zmierzono).toBe(
      '2026-11-30T03:17:00.000Z',
    );
  });

  it('handler scheduled (domyślny eksport) mierzy i zapisuje', async () => {
    const { kv, env } = nowyEnv();
    await worker.scheduled({} as never, env);
    expect(kv.store.has(KLUCZ_WYNIKU_MM)).toBe(true);
  });
});

describe('workers/wynik-mm — błąd pomiaru: brak zapisu, stary wpis zostaje, nigdy zer (m2)', () => {
  it.each([
    ['PSI HTTP 500', 'http500' as Tryb, /psi: brak wyniku/],
    ['PSI wyjątek sieci', 'wyjatek' as Tryb, /psi: (wyjątek|brak wyniku)/],
    ['PSI 200 bez wyniku Lighthouse', 'bez-wyniku' as Tryb, /psi: brak wyniku/],
    ['PSI bez kategorii (tylko performance)', 'bez-kategorii' as Tryb, /brak kompletu/],
  ])('%s: stary wpis zostaje bez zmian', async (_n, tryb, powod) => {
    psi = tryb;
    const { kv, env } = nowyEnv();
    kv.store.set(KLUCZ_WYNIKU_MM, STARY);
    const w = await zmierzIZapisz(env, TERAZ);
    expect(w.zapisano).toBe(false);
    if (!w.zapisano) expect(w.powod).toMatch(powod);
    expect(kv.store.get(KLUCZ_WYNIKU_MM)).toBe(STARY);
    expect(kv.ops.put).toBe(0);
  });

  it.each([
    ['PSI HTTP 500', 'http500' as Tryb],
    ['PSI wyjątek', 'wyjatek' as Tryb],
    ['PSI bez wyniku', 'bez-wyniku' as Tryb],
    ['PSI bez kategorii', 'bez-kategorii' as Tryb],
  ])('%s przy pustym KV: nic nie jest zapisane (żadnych zer)', async (_n, tryb) => {
    psi = tryb;
    const { kv, env } = nowyEnv();
    await zmierzIZapisz(env, TERAZ);
    expect(kv.store.size).toBe(0);
    expect(kv.ops.put).toBe(0);
  });

  it('scrape 403 (WAF): brak zapisu (wynik częściowy nie jest uczciwym porównaniem)', async () => {
    scrape = 'http403';
    const { kv, env } = nowyEnv();
    kv.store.set(KLUCZ_WYNIKU_MM, STARY);
    const w = await zmierzIZapisz(env, TERAZ);
    expect(w.zapisano).toBe(false);
    expect(kv.store.get(KLUCZ_WYNIKU_MM)).toBe(STARY);
    expect(kv.ops.put).toBe(0);
  });

  it('(−) przekierowanie na obcy host: odmowa, brak zapisu', async () => {
    scrape = 'obcy-host';
    const { kv, env } = nowyEnv();
    const w = await zmierzIZapisz(env, TERAZ);
    expect(w.zapisano).toBe(false);
    expect(kv.store.size).toBe(0);
    expect(fetchMock.mock.calls.map(([u]) => String(u))).not.toContain('https://obcy.example/');
  });

  it('błąd zapisu KV: zapisano=false, bez wyjątku', async () => {
    const { env } = nowyEnv(createFakeKV({ failWrites: true }));
    const w = await zmierzIZapisz(env, TERAZ);
    expect(w).toEqual({ zapisano: false, powod: 'zapis KV nieudany' });
  });

  it('sekret nie trafia do logów', async () => {
    psi = 'http500';
    const { env } = nowyEnv();
    await zmierzIZapisz(env, TERAZ);
    const logi = JSON.stringify([
      ...(console.error as ReturnType<typeof vi.fn>).mock.calls,
      ...(console.log as ReturnType<typeof vi.fn>).mock.calls,
    ]);
    expect(logi).not.toContain(SEKRET);
  });
});

// MIX-2462 K2 (uwaga U1 weryfikatora MIX-2448): bramka Workera ma te same granice co bramka
// run_audit (safePublicFetch): tylko https i najwyżej MAX_REDIRECTS skoków.
describe('workers/wynik-mm — bramka adresu: https i limit przekierowań (MIX-2462 K2)', () => {
  /** Atrapa: `skoki` przekierowań na kolejne ścieżki naszego hosta, potem 200. */
  const lancuch = (skoki: number) => {
    const wolane: string[] = [];
    const f = vi.fn(async (u: string) => {
      wolane.push(String(u));
      const n = wolane.length;
      if (n <= skoki) {
        return new Response('', {
          status: 302,
          headers: { location: `https://mixturemarketing.pl/skok-${n}` },
        });
      }
      return new Response('ok', { status: 200 });
    });
    return { f, wolane };
  };

  it('(−) każde żądanie bramki ma redirect: manual (fetch sam nie podąża)', async () => {
    const { f } = lancuch(2);
    await bramkaCelu.pobierz(CEL_POMIARU, { redirect: 'follow' }, f);
    expect(f.mock.calls.map((c) => (c as unknown[])[1] as RequestInit)).toEqual([
      expect.objectContaining({ redirect: 'manual' }),
      expect.objectContaining({ redirect: 'manual' }),
      expect.objectContaining({ redirect: 'manual' }),
    ]);
  });

  it('limit skoków jak w run_audit (MAX_REDIRECTS = 3)', () => {
    expect(MAX_REDIRECTS).toBe(3);
  });

  it(`dokładnie MAX_REDIRECTS przekierowań: przechodzi (granica)`, async () => {
    const { f, wolane } = lancuch(MAX_REDIRECTS);
    const res = await bramkaCelu.pobierz(CEL_POMIARU, {}, f);
    expect(res.status).toBe(200);
    expect(wolane).toHaveLength(MAX_REDIRECTS + 1);
  });

  it('(−) MAX_REDIRECTS + 1 przekierowań: odmowa, bez kolejnego żądania', async () => {
    const { f, wolane } = lancuch(MAX_REDIRECTS + 1);
    await expect(bramkaCelu.pobierz(CEL_POMIARU, {}, f)).rejects.toThrow(/za dużo przekierowań/);
    expect(wolane).toHaveLength(MAX_REDIRECTS + 1);
  });

  it('(−) pętla przekierowań na siebie: odmowa', async () => {
    const f = vi.fn(
      async () => new Response('', { status: 301, headers: { location: CEL_POMIARU } }),
    );
    await expect(bramkaCelu.pobierz(CEL_POMIARU, {}, f)).rejects.toThrow(/za dużo przekierowań/);
    expect(f).toHaveBeenCalledTimes(MAX_REDIRECTS + 1);
  });

  it('(−) przekierowanie na http:// naszego hosta: odmowa, adres http nie jest pobierany', async () => {
    const f = vi.fn(async (u: string) =>
      String(u) === CEL_POMIARU
        ? new Response('', { status: 301, headers: { location: 'http://mixturemarketing.pl/x' } })
        : new Response('ok', { status: 200 }),
    );
    await expect(bramkaCelu.pobierz(CEL_POMIARU, {}, f)).rejects.toThrow(/poza mierzonym hostem/);
    expect(f.mock.calls.map(([u]) => String(u))).toEqual([CEL_POMIARU]);
  });

  it('(−) adres startowy http://: odmowa przed żądaniem', async () => {
    const f = vi.fn(async () => new Response('ok', { status: 200 }));
    await expect(bramkaCelu.pobierz('http://mixturemarketing.pl/', {}, f)).rejects.toThrow(
      /poza mierzonym hostem/,
    );
    expect(f).not.toHaveBeenCalled();
  });

  it('przekierowanie bez www → www (dozwolony host, https): przechodzi', async () => {
    const f = vi.fn(async (u: string) =>
      String(u) === CEL_POMIARU
        ? new Response('', {
            status: 301,
            headers: { location: 'https://www.mixturemarketing.pl/' },
          })
        : new Response('ok', { status: 200 }),
    );
    expect((await bramkaCelu.pobierz(CEL_POMIARU, {}, f)).status).toBe(200);
  });
});

// MIX-2462 K3 (uwaga U2 weryfikatora MIX-2448, jego test atakwer2 rozszerzony): wyjątek PSI,
// którego komunikat zawiera pełny adres zapytania z kluczem, nie trafia do logu handlera
// `scheduled` (log ma tylko nazwę błędu), stary wpis zostaje.
describe('workers/wynik-mm — log błędu PSI bez klucza i bez query string (MIX-2462 K3)', () => {
  it('scheduled: wyjątek PSI z adresem i kluczem w komunikacie, log tylko z nazwą błędu', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes('pagespeedonline')) throw new TypeError(`fetch failed: ${u}`);
      return new Response('<html></html>', { headers: NAGLOWKI_OK });
    });
    const { kv, env } = nowyEnv();
    kv.store.set(KLUCZ_WYNIKU_MM, STARY);
    await worker.scheduled({} as never, env);
    const blad = console.error as unknown as ReturnType<typeof vi.fn>;
    const info = console.log as unknown as ReturnType<typeof vi.fn>;
    expect(blad.mock.calls).toEqual([['[wynik-mm] bez zapisu: psi: wyjątek TypeError']]);
    expect(info.mock.calls).toEqual([]);
    const logi = JSON.stringify([...blad.mock.calls, ...info.mock.calls]);
    expect(logi).not.toContain(SEKRET);
    expect(logi).not.toMatch(/key=|\?|pagespeedonline|https?:/);
    expect(kv.store.get(KLUCZ_WYNIKU_MM)).toBe(STARY);
    expect(kv.ops.put).toBe(0);
  });
});

// MIX-2462 r2 (mutant weryfikatora: String(reason) w ścieżce scrape): powód błędu scrape ma
// tylko nazwę błędu, bez komunikatu (komunikat może nieść adres).
describe('workers/wynik-mm — powód błędu scrape bez komunikatu (MIX-2462)', () => {
  it('scrape odrzucony przez bramkę (obcy host): powód tylko z nazwą błędu', async () => {
    scrape = 'obcy-host';
    const { env } = nowyEnv();
    const w = await zmierzIZapisz(env, TERAZ);
    expect(w).toEqual({ zapisano: false, powod: 'scrape: wyjątek Error' });
  });
});
