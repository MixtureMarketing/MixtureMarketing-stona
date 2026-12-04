// MIX-2726 (K2, K4): test dymny Preview (scripts/preview-smoke.mjs). Atrapa fetch, bez sieci.
// Zasada: ZIELONY wyłącznie, gdy każda kontrola przeszła; każdy błąd = CZERWONY (nigdy „zielony na błędzie”).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as smokeMod from '../../scripts/preview-smoke.mjs';

type Wynik = {
  ok: boolean;
  powod?: string;
  ms: number;
  wyniki: { nazwa: string; ok: boolean; powod?: string; ms: number }[];
};
const { API, TRASY, ZNACZNIKI_TYTULU, sprawdzAdres, sprawdzZnacznik } = smokeMod;
const testDymny = smokeMod.testDymny as unknown as (o: Record<string, unknown>) => Promise<Wynik>;
const parsujArgi = smokeMod.parsujArgi as unknown as (a: string[]) => {
  blad?: string;
  url?: string;
  limitS?: number;
};

const ROOT = path.resolve(__dirname, '../..');
const URL_DEV = 'https://dev.mixturemarketing-stona.pages.dev';
const ID = 'id-testowe-1234.access';
const SEKRET = 'sekret-testowy-abcdef';
const ENV = { CF_ACCESS_CLIENT_ID: ID, CF_ACCESS_CLIENT_SECRET: SEKRET };

// MIX-2784: prawdziwe <title> z produkcji i dist (4.12.2026); `/` i `/audyt-360/` bez marki w tytule.
// `/` na Preview (VITE_MM_HOME_SEO=1 w ci.yml) ma inny tytuł: TYTUL_HOME_PREVIEW (dist wt-integracja).
const TYTULY: Record<string, string> = {
  '/': 'Agencja Marketingowa Rzeszów — Web, SEO, Ads',
  '/wycena/': 'Kalkulator wyceny strony i aplikacji — Mixture Marketing',
  '/audyt-360/': 'Darmowy audyt SEO + UX strony — Mixture Audit 360™',
  '/privacy-policy/': 'Polityka Prywatności | Mixture Marketing',
};
const TYTUL_HOME_PREVIEW = 'Systemy dedykowane i AI | Agencja interaktywna Rzeszów';
const ZNACZNIK_HOME = '„Agencja Marketingowa Rzeszów” albo „Agencja interaktywna Rzeszów”';
const strona = (trasa: string, tytul = TYTULY[trasa] ?? 'Strona') =>
  `<!doctype html><html><head><title data-rh="true">${tytul}</title>` +
  `<link data-rh="true" rel="canonical" href="https://mixturemarketing.pl${trasa}"/></head>` +
  `<body><div id="root">treść</div></body></html>`;
const apiOk = () => JSON.stringify({ message: API.komunikat });

type Odp = { status: number; body?: string; headers?: Record<string, string> } | Error | 'wisi';
type Wywolanie = { url: string; init: RequestInit };

/** Atrapa fetch: odpowiedź per ścieżka; domyślnie zielona strona. Zapisuje wywołania. */
function atrapa(nadpisz: Record<string, Odp> = {}) {
  const wywolania: Wywolanie[] = [];
  const fetchImpl = (url: string, init: RequestInit) => {
    wywolania.push({ url, init });
    const p = new URL(url).pathname;
    const o: Odp =
      nadpisz[p] ??
      (p === API.sciezka ? { status: 400, body: apiOk() } : { status: 200, body: strona(p) });
    if (o === 'wisi')
      return new Promise<Response>((_res, rej) =>
        init.signal?.addEventListener('abort', () => rej(new Error('This operation was aborted'))),
      );
    if (o instanceof Error) return Promise.reject(o);
    return Promise.resolve(new Response(o.body ?? '', { status: o.status, headers: o.headers }));
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, wywolania };
}

const bieg = (nadpisz: Record<string, Odp> = {}, extra: Record<string, unknown> = {}) => {
  const a = atrapa(nadpisz);
  return testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, ...extra }).then((r) => ({
    ...r,
    wywolania: a.wywolania,
  }));
};
const czerwone = (r: { wyniki: { nazwa: string; ok: boolean; powod?: string }[] }) =>
  r.wyniki.filter((w) => !w.ok).map((w) => `${w.nazwa}: ${w.powod}`);

describe('preview-smoke: ścieżka zielona', () => {
  it('wszystkie trasy 200 ze znacznikiem i żywe Functions = ZIELONY', async () => {
    const r = await bieg();
    expect(r.ok).toBe(true);
    expect(r.wyniki.map((w) => w.nazwa)).toEqual([...TRASY, API.sciezka]);
    expect(r.wyniki.every((w) => w.ok)).toBe(true);
  });
  it('trasy zawierają strony z karty (rzeczywiste ścieżki z routes.js)', () => {
    expect(TRASY).toEqual(['/', '/wycena/', '/audyt-360/', '/privacy-policy/']);
  });
  it('wysyła nagłówki Access i UA MixtureE2E/1, bez podążania za przekierowaniem', async () => {
    const r = await bieg();
    for (const w of r.wywolania) {
      const h = w.init.headers as Record<string, string>;
      expect(h['CF-Access-Client-Id']).toBe(ID);
      expect(h['CF-Access-Client-Secret']).toBe(SEKRET);
      expect(h['User-Agent']).toContain('MixtureE2E/1');
      expect(w.init.redirect).toBe('manual');
      expect(w.url.startsWith(`${URL_DEV}/`)).toBe(true);
    }
  });
});

describe('preview-smoke: czerwone (nigdy zielony na błędzie)', () => {
  it('jedna trasa 500 = CZERWONY, reszta sprawdzona', async () => {
    const r = await bieg({ '/wycena/': { status: 500, body: 'x' } });
    expect(r.ok).toBe(false);
    expect(czerwone(r)).toEqual(['/wycena/: HTTP 500']);
    expect(r.wyniki).toHaveLength(TRASY.length + 1);
  });
  it('brak znacznika (canonical innej trasy) = CZERWONY', async () => {
    const r = await bieg({ '/audyt-360/': { status: 200, body: strona('/') } });
    expect(r.ok).toBe(false);
    expect(czerwone(r)).toEqual([
      '/audyt-360/: brak znacznika: canonical https://mixturemarketing.pl/audyt-360/',
    ]);
  });
  it('brak znacznika tytułu trasy w <title> = CZERWONY', async () => {
    const body = strona('/', 'Inna strona');
    const r = await bieg({ '/': { status: 200, body } });
    expect(r.ok).toBe(false);
    expect(czerwone(r)).toEqual([`/: brak znacznika: ${ZNACZNIK_HOME} w <title>`]);
  });
  it('MIX-2784: tytuł `/` z Preview (VITE_MM_HOME_SEO=1) = ZIELONY', async () => {
    const r = await bieg({ '/': { status: 200, body: strona('/', TYTUL_HOME_PREVIEW) } });
    expect(r.ok).toBe(true);
  });
  it('MIX-2784: prawdziwe tytuły `/` i `/audyt-360/` (bez marki) = ZIELONY', async () => {
    const r = await bieg();
    expect(r.ok).toBe(true);
    expect(r.wyniki.map((w) => w.nazwa)).toEqual([...TRASY, API.sciezka]);
  });
  it('MIX-2784: sama marka „Mixture Marketing” w <title> nie wystarcza', async () => {
    const r = await bieg({
      '/': { status: 200, body: strona('/', 'Strona — Mixture Marketing') },
      '/audyt-360/': { status: 200, body: strona('/audyt-360/', 'Strona — Mixture Marketing') },
    });
    expect(r.ok).toBe(false);
    expect(czerwone(r)).toEqual([
      `/: brak znacznika: ${ZNACZNIK_HOME} w <title>`,
      '/audyt-360/: brak znacznika: „Audit 360” w <title>',
    ]);
  });
  it('MIX-2784: tytuł innej trasy przy dobrym canonical = CZERWONY', async () => {
    const r = await bieg({
      '/audyt-360/': { status: 200, body: strona('/audyt-360/', TYTULY['/']) },
    });
    expect(r.ok).toBe(false);
    expect(czerwone(r)).toEqual(['/audyt-360/: brak znacznika: „Audit 360” w <title>']);
  });
  it('Access 403 = CZERWONY', async () => {
    const r = await bieg({ '/': { status: 403, body: 'Forbidden' } });
    expect(r.ok).toBe(false);
    expect(czerwone(r)[0]).toContain('HTTP 403');
  });
  it('przekierowanie do logowania Access = CZERWONY', async () => {
    const r = await bieg({
      '/': {
        status: 302,
        headers: { location: 'https://mixture.cloudflareaccess.com/cdn-cgi/access/login' },
      },
    });
    expect(r.ok).toBe(false);
    expect(czerwone(r)[0]).toBe(
      '/: HTTP 302 przekierowanie do mixture.cloudflareaccess.com (logowanie Access)',
    );
  });
  it('limit czasu zapytania = CZERWONY (bez czekania w nieskończoność)', async () => {
    const r = await bieg({ '/privacy-policy/': 'wisi' }, { limitS: 1 });
    expect(r.ok).toBe(false);
    expect(czerwone(r).some((c) => c.startsWith('/privacy-policy/: błąd zapytania'))).toBe(true);
  }, 10000);
  it('przekroczony limit całości = pozostałe kontrole czerwone', async () => {
    let t = 0;
    const r = await bieg({}, { limitS: 1, teraz: () => (t += 600) });
    expect(r.ok).toBe(false);
    expect(czerwone(r).some((c) => c.includes('przekroczony limit całości'))).toBe(true);
  });
  it('błąd sieci = CZERWONY, komunikat bez danych Access', async () => {
    const r = await bieg({ '/': new Error(`ECONNRESET ${SEKRET} ${ID}`) });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.wyniki)).not.toContain(SEKRET);
    expect(JSON.stringify(r.wyniki)).not.toContain(ID);
  });
  it('Functions: 200 z HTML zamiast 400 JSON = CZERWONY', async () => {
    const r = await bieg({ [API.sciezka]: { status: 200, body: strona('/') } });
    expect(r.ok).toBe(false);
    expect(czerwone(r)[0]).toContain(`oczekiwano ${API.status}`);
  });
  it('Functions: 400 bez JSON = CZERWONY', async () => {
    const r = await bieg({ [API.sciezka]: { status: 400, body: '<html>' } });
    expect(r.ok).toBe(false);
    expect(czerwone(r)[0]).toContain('nie jest JSON');
  });
  it('Functions: 400 JSON z inną treścią = CZERWONY', async () => {
    const r = await bieg({ [API.sciezka]: { status: 400, body: '{"message":"inny"}' } });
    expect(r.ok).toBe(false);
    expect(czerwone(r)[0]).toContain('nieoczekiwana treść');
  });
  it('brak danych Access = CZERWONY bez żadnego zapytania', async () => {
    const a = atrapa();
    const r = await testDymny({ url: URL_DEV, env: {}, fetchImpl: a.fetchImpl });
    expect(r.ok).toBe(false);
    expect(r.powod).toContain('CF_ACCESS_CLIENT_ID');
    expect(a.wywolania).toHaveLength(0);
  });
  it.each([0, -1, 116, Number.NaN])('limit całości %s poza zakresem = CZERWONY', async (limitS) => {
    const r = await bieg({}, { limitS });
    expect(r.ok).toBe(false);
    expect(r.wywolania).toHaveLength(0);
  });
  it('fetch rzuca synchronicznie = CZERWONY, nie wyjątek', async () => {
    const r = await testDymny({
      url: URL_DEV,
      env: ENV,
      fetchImpl: (() => {
        throw new Error('boom');
      }) as unknown as typeof fetch,
    });
    expect(r.ok).toBe(false);
    expect(r.wyniki.every((w) => !w.ok)).toBe(true);
  });
});

// MIX-2822 (K1): bieg 47392685651: /api/contact-submit HTTP 404 po 217 ms na świeżym wgraniu, ten sam
// SHA wgrany ponownie = zielony. 404 na /api/* = Functions jeszcze nie gotowe → ponowienie z limitem.
describe('preview-smoke: gotowość Pages Functions (MIX-2822)', () => {
  /** Sztuczny zegar: czas płynie tylko w `czekaj` (bez prawdziwego spania). */
  const zegar = () => {
    let t = 0;
    const przerwy: number[] = [];
    return {
      teraz: () => t,
      czekaj: async (ms: number) => {
        przerwy.push(ms);
        t += ms;
      },
      przerwy,
    };
  };
  /** Atrapa z sekwencją odpowiedzi API (ostatnia powtarzana); strony zawsze zielone. */
  const sekwencja = (odp: { status: number; body?: string }[]) => {
    let i = 0;
    const wywolaniaApi: string[] = [];
    const fetchImpl = (url: string) => {
      const p = new URL(url).pathname;
      if (p !== API.sciezka) return Promise.resolve(new Response(strona(p), { status: 200 }));
      wywolaniaApi.push(url);
      const o = odp[Math.min(i++, odp.length - 1)];
      return Promise.resolve(new Response(o.body ?? '', { status: o.status }));
    };
    return { fetchImpl: fetchImpl as unknown as typeof fetch, wywolaniaApi };
  };
  const nie404 = { status: 404, body: '<!doctype html><title>Not found</title>' };
  const gotowe = { status: 400, body: apiOk() };

  it('funkcje jeszcze nie gotowe: 404, 404, potem 400 JSON = ZIELONY po ponowieniu', async () => {
    const z = zegar();
    const a = sekwencja([nie404, nie404, gotowe]);
    const r = await testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, ...z });
    expect(r.ok).toBe(true);
    expect(a.wywolaniaApi).toHaveLength(3);
    expect(z.przerwy).toEqual([smokeMod.PRZERWA_API_MS, smokeMod.PRZERWA_API_MS]);
    const w = r.wyniki.find((x) => x.nazwa === API.sciezka) as { proby?: number; ok: boolean };
    expect(w).toMatchObject({ ok: true, proby: 3 });
  });
  it('prawdziwy 404: 404 przez całe okno 60 s = CZERWONY z liczbą prób, bez czekania dłużej', async () => {
    const z = zegar();
    const a = sekwencja([nie404]);
    const r = await testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, ...z });
    expect(r.ok).toBe(false);
    expect(smokeMod.OKNO_API_MS).toBe(60000);
    const c = czerwone(r);
    expect(c).toHaveLength(1);
    expect(c[0]).toBe(
      `${API.sciezka}: prawdziwy 404: Functions nie odpowiadają po 60 s (21 prób, okno gotowości 60 s)`,
    );
    expect(a.wywolaniaApi).toHaveLength(21);
    expect(z.przerwy.reduce((s, x) => s + x, 0)).toBe(60000);
  });
  it('okno gotowości nie wychodzi poza limit całości (--limit-s)', async () => {
    const z = zegar();
    const a = sekwencja([nie404]);
    const r = await testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, limitS: 10, ...z });
    expect(r.ok).toBe(false);
    expect(z.przerwy.reduce((s, x) => s + x, 0)).toBeLessThanOrEqual(10000);
    expect(czerwone(r)[0]).toContain('prawdziwy 404');
  });
  it.each([500, 403, 503])('API HTTP %s = CZERWONY od razu, bez ponowienia', async (status) => {
    const z = zegar();
    const a = sekwencja([{ status }, gotowe]);
    const r = await testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, ...z });
    expect(r.ok).toBe(false);
    expect(a.wywolaniaApi).toHaveLength(1);
    expect(z.przerwy).toEqual([]);
  });
  it('404 na stronie (nie /api) = CZERWONY od razu, bez ponowienia', async () => {
    const z = zegar();
    const a = atrapa({ '/wycena/': { status: 404, body: 'x' } });
    const r = await testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, ...z });
    expect(r.ok).toBe(false);
    expect(czerwone(r)).toEqual(['/wycena/: HTTP 404']);
    expect(a.wywolania.filter((w) => w.url.endsWith('/wycena/'))).toHaveLength(1);
    expect(z.przerwy).toEqual([]);
  });
  it('404, potem 400 z inną treścią = CZERWONY (po gotowości ocena jak zwykle)', async () => {
    const z = zegar();
    const a = sekwencja([nie404, { status: 400, body: '{"message":"inny"}' }]);
    const r = await testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, ...z });
    expect(r.ok).toBe(false);
    expect(czerwone(r)[0]).toContain('nieoczekiwana treść');
  });
  // MIX-2827 (uwaga 1 z MIX-2822): ponowione zapytanie, które wisi, ma limit = reszta okna, nie pełne `zostalo`.
  it('404, potem wiszący fetch: ponowienie przerwane w granicy pozostałego okna (200 ms), nie po 10 s', async () => {
    const z = zegar();
    const limity: string[] = [];
    let i = 0;
    const fetchImpl = (url: string, init: RequestInit) => {
      const p = new URL(url).pathname;
      if (p !== API.sciezka) return Promise.resolve(new Response(strona(p), { status: 200 }));
      if (i++ === 0) return Promise.resolve(new Response(nie404.body, { status: 404 }));
      return new Promise<Response>((_res, rej) =>
        init.signal?.addEventListener('abort', () => {
          const powod = init.signal?.reason as Error;
          limity.push(String(powod?.message ?? powod));
          rej(powod);
        }),
      );
    };
    const t = Date.now();
    // Limit całości 10 s; przerwa 9,8 s (sztuczny zegar) zostawia 200 ms okna na ponowienie.
    const r = await testDymny({
      url: URL_DEV,
      env: ENV,
      fetchImpl,
      limitS: 10,
      przerwaApiMs: 9800,
      ...z,
    });
    const el = Date.now() - t;
    expect(r.ok).toBe(false);
    expect(i).toBe(2);
    expect(z.przerwy).toEqual([9800]);
    expect(limity).toEqual(['limit czasu 200 ms']);
    expect(czerwone(r)).toEqual([`${API.sciezka}: błąd zapytania: limit czasu 200 ms`]);
    expect(el).toBeLessThan(3000);
  }, 6000);
  it('zielona ścieżka bez 404: jedna próba API, zero czekania', async () => {
    const z = zegar();
    const a = sekwencja([gotowe]);
    const r = await testDymny({ url: URL_DEV, env: ENV, fetchImpl: a.fetchImpl, ...z });
    expect(r.ok).toBe(true);
    expect(a.wywolaniaApi).toHaveLength(1);
    expect(z.przerwy).toEqual([]);
  });
});

describe('preview-smoke: adres (dane Access tylko do domeny projektu Pages)', () => {
  it.each([
    [URL_DEV, true],
    [`${URL_DEV}/`, true],
    ['https://0a1b2c3d.mixturemarketing-stona.pages.dev', true],
    ['http://dev.mixturemarketing-stona.pages.dev', false],
    ['https://mixturemarketing.pl', false],
    ['https://evil.com/?x=.mixturemarketing-stona.pages.dev', false],
    ['https://mixturemarketing-stona.pages.dev.evil.com', false],
    ['https://a.b.mixturemarketing-stona.pages.dev', false],
    // MIX-2726 r2 (R2-4): alias produkcji, domena własna, aliasy innych gałęzi = odmowa.
    ['https://mixturemarketing-stona.pages.dev', false],
    ['https://MIXTUREMARKETING-STONA.pages.dev', false],
    ['https://mixturemarketing-stona.pages.dev.', false],
    ['https://main.mixturemarketing-stona.pages.dev', false],
    ['https://www.mixturemarketing.pl', false],
    ['https://dev.mixturemarketing.pl', false],
    ['https://0a1b2c3.mixturemarketing-stona.pages.dev', false],
    ['https://0a1b2c3d9.mixturemarketing-stona.pages.dev', false],
    ['https://0a1b2c3g.mixturemarketing-stona.pages.dev', false],
    ['https://dev-x.mixturemarketing-stona.pages.dev', false],
    ['https://xdev.mixturemarketing-stona.pages.dev', false],
    ['https://DEV.mixturemarketing-stona.pages.dev', true],
    ['https://u:p@dev.mixturemarketing-stona.pages.dev', false],
    ['https://dev.mixturemarketing-stona.pages.dev:8443', false],
    [`${URL_DEV}/wycena/`, false],
    ['', false],
    ['nie-url', false],
  ])('%s -> %s', (u, ok) => {
    expect(sprawdzAdres(u).ok).toBe(ok);
  });
  it('zły adres = CZERWONY bez zapytania', async () => {
    const a = atrapa();
    const r = await testDymny({
      url: 'https://mixturemarketing.pl',
      env: ENV,
      fetchImpl: a.fetchImpl,
    });
    expect(r.ok).toBe(false);
    expect(a.wywolania).toHaveLength(0);
  });
});

describe('preview-smoke: znacznik', () => {
  it('MIX-2784: każda trasa ma niepusty, niegeneryczny znacznik tylko w swoim tytule', () => {
    expect(Object.keys(ZNACZNIKI_TYTULU).sort()).toEqual([...TRASY].sort());
    const wszystkie = { ...TYTULY, '/#preview': TYTUL_HOME_PREVIEW };
    const trasaTytulu = (k: string) => k.replace('#preview', '');
    for (const t of TRASY) {
      const lista = (ZNACZNIKI_TYTULU as Record<string, readonly string[]>)[t];
      expect(lista.length).toBeGreaterThan(0);
      for (const z of lista) {
        expect(z.trim().length).toBeGreaterThanOrEqual(5);
        expect(z).not.toBe('Mixture Marketing');
        for (const [k, tytul] of Object.entries(wszystkie))
          if (trasaTytulu(k) !== t) expect(tytul.includes(z)).toBe(false);
      }
      // każdy prawdziwy tytuł trasy (produkcja, a dla `/` także Preview) ma co najmniej jeden znacznik
      for (const [k, tytul] of Object.entries(wszystkie))
        if (trasaTytulu(k) === t) expect(lista.some((z) => tytul.includes(z))).toBe(true);
    }
  });
  it('MIX-2784: trasa spoza mapy znaczników = CZERWONY (fail-closed)', () => {
    const html = `<title>Mixture Marketing</title><link rel="canonical" href="https://mixturemarketing.pl/inna/">`;
    expect(sprawdzZnacznik(html, '/inna/')).toEqual({
      ok: false,
      powod: 'brak znacznika tytułu dla trasy /inna/',
    });
    const proto = `<title>x</title><link rel="canonical" href="https://mixturemarketing.pl/toString">`;
    expect(sprawdzZnacznik(proto, '/toString').ok).toBe(false);
  });
  it('MIX-2784: pusty, krótki albo nie-tekstowy znacznik w mapie = CZERWONY', () => {
    const html = `<title>Polityka Prywatności</title><link rel="canonical" href="https://mixturemarketing.pl/x/">`;
    const spr = sprawdzZnacznik as unknown as (
      h: string,
      t: string,
      m: unknown,
    ) => { ok: boolean; powod?: string };
    const powod = 'brak znacznika tytułu dla trasy /x/';
    expect(spr(html, '/x/', { '/x/': [''] })).toEqual({ ok: false, powod });
    expect(spr(html, '/x/', { '/x/': ['Poli'] })).toEqual({ ok: false, powod });
    expect(spr(html, '/x/', { '/x/': ['Polityka Prywatności', ''] })).toEqual({ ok: false, powod });
    expect(spr(html, '/x/', { '/x/': 'Polityka Prywatności' })).toEqual({ ok: false, powod });
    expect(spr(html, '/x/', { '/x/': [] })).toEqual({ ok: false, powod });
    expect(spr(html, '/x/', null)).toEqual({ ok: false, powod });
    expect(spr(html, '/x/', { '/x/': ['Polityka Prywatności'] })).toEqual({ ok: true });
  });
  it('MIX-2784: klucz z prototypu mapy nie jest znacznikiem', () => {
    const html = `<title>Polityka Prywatności</title><link rel="canonical" href="https://mixturemarketing.pl/x/">`;
    const spr = sprawdzZnacznik as unknown as (
      h: string,
      t: string,
      m: unknown,
    ) => { ok: boolean; powod?: string };
    const mapa = Object.create({ '/x/': ['Polityka Prywatności'] });
    expect(spr(html, '/x/', mapa)).toEqual({
      ok: false,
      powod: 'brak znacznika tytułu dla trasy /x/',
    });
  });
  it('kolejność atrybutów i apostrofy bez znaczenia', () => {
    const html = `<title>Kalkulator wyceny | Mixture Marketing</title><link href='https://mixturemarketing.pl/wycena/' rel='canonical'>`;
    expect(sprawdzZnacznik(html, '/wycena/').ok).toBe(true);
  });
  it('canonical z prefiksem innej trasy nie wystarcza', () => {
    const html = `<title>Mixture Marketing</title><link rel="canonical" href="https://mixturemarketing.pl/wycena/x/">`;
    expect(sprawdzZnacznik(html, '/wycena/').ok).toBe(false);
  });
  it('alternate z tym samym href nie jest canonical', () => {
    const html = `<title>Mixture Marketing</title><link rel="alternate" href="https://mixturemarketing.pl/">`;
    expect(sprawdzZnacznik(html, '/').ok).toBe(false);
  });
});

describe('preview-smoke: CLI (ten sam skrypt lokalnie i w CI)', () => {
  it('parsujArgi: --url wymagany, nieznany argument = błąd', () => {
    expect(parsujArgi([]).blad).toBe('brak --url');
    expect(parsujArgi(['--url', URL_DEV, '--x', 'y']).blad).toContain('nieznany');
    expect(parsujArgi(['--url']).blad).toContain('brak wartości');
    expect(parsujArgi(['--url', URL_DEV, '--limit-s', '50'])).toMatchObject({
      url: URL_DEV,
      limitS: 50,
    });
  });
  it('bez danych Access: rc 1, linia CZERWONY, bez zapytań sieciowych', () => {
    const r = spawnSync(process.execPath, ['scripts/preview-smoke.mjs', '--url', URL_DEV], {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
      timeout: 20000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('smoke: CZERWONY: brak CF_ACCESS_CLIENT_ID');
    expect(r.stdout).toContain('smoke: WYNIK CZERWONY kontrole=0');
  });
  it('zły adres: rc 1 i dane Access nie są wypisane', () => {
    const r = spawnSync(
      process.execPath,
      ['scripts/preview-smoke.mjs', '--url', 'https://evil.com'],
      {
        cwd: ROOT,
        env: { PATH: process.env.PATH ?? '', ...ENV },
        encoding: 'utf8',
        timeout: 20000,
      },
    );
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).not.toContain(SEKRET);
    expect(r.stderr).toContain('host spoza');
  });
  it('bez --url: rc 1 z instrukcją użycia', () => {
    const r = spawnSync(process.execPath, ['scripts/preview-smoke.mjs'], {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
      timeout: 20000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('użycie:');
  });
});
