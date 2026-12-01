// MIX-2412 (SPEC-MIX-1315 Z6): 7 pozycji bezpieczeństwa z odpowiedzi HTML audytu na żywo.
// Atrapy: jedna odpowiedź „wzorcowa” (wszystko ok) i po jednej atrapie na pozycję — brak
// wykryty jako `brak`, zła wartość jako `zly` (noga negatywna, od razu czerwone). Allowlista
// wartości, fail-closed. Wynik w szczegółach (client.security_headers), nie w wyniku ogólnym.
// Testy MIX-1324 (run_audit.test.ts, publicUrl.test.ts, publicGate.test.ts) bez zmian.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  HSTS_MIN_MAX_AGE,
  HTTPS_PROBE_BUDGET_MS,
  MAX_DLUGOSC_WARTOSCI,
  POZYCJE_NAGLOWKOW,
  adresHttp,
  ocenCsp,
  ocenHsts,
  ocenNaglowki,
  ocenOchroneRamek,
  ocenPermissionsPolicy,
  ocenPrzekierowanie,
  ocenReferrer,
  ocenXcto,
  sprawdzPrzekierowanieHttps,
} from './_naglowkiBezpieczenstwa';
import { onRequestPost } from './run_audit';
import { ownHostsFor } from '../_shared/publicUrl';

// MIX-2451 (scalenie Z6 z A10): sygnały, z którymi run_audit woła czytnik A10 (readCappedBody);
// zachowanie czytnika bez zmian, tylko zapis argumentu.
const sygnalyCzytnika = vi.hoisted(() => [] as Array<AbortSignal | undefined>);
vi.mock('../_shared/odpowiedzStrony', async (oryginal) => {
  const m = await oryginal<typeof import('../_shared/odpowiedzStrony')>();
  return {
    ...m,
    readCappedBody: (res: Response, max: number, signal?: AbortSignal) => {
      sygnalyCzytnika.push(signal);
      return m.readCappedBody(res, max, signal);
    },
  };
});
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';
import { zeSzczegolami } from '../../../tests/helpers/szczegolyAudytu';

type Handler = (ctx: never) => Promise<Response>;

const WZOR: Record<string, string> = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'geolocation=(), camera=(self "https://firma.pl"), fullscreen=*',
  'x-frame-options': 'DENY',
};

const own = (() => {
  const r = ownHostsFor(undefined);
  if (!r.ok) throw new Error('lista własnych hostów');
  return r.hosts;
})();

const oc = (h: Record<string, string>, url = 'https://firma.pl/', redir = 'ok' as const) =>
  ocenNaglowki(new Headers(h), url, redir);

describe('Z6: atrapa wzorcowa i jedna atrapa na pozycję (brak wykryty)', () => {
  it('wzorzec: 7 × ok, brak problemów', () => {
    const w = oc(WZOR);
    for (const p of POZYCJE_NAGLOWKOW) expect(w[p]).toBe('ok');
    expect(w.problemy).toEqual([]);
  });

  const BRAKI: Array<[string, (typeof POZYCJE_NAGLOWKOW)[number]]> = [
    ['strict-transport-security', 'hsts'],
    ['content-security-policy', 'csp'],
    ['x-content-type-options', 'x_content_type_options'],
    ['referrer-policy', 'referrer_policy'],
    ['permissions-policy', 'permissions_policy'],
  ];
  for (const [naglowek, poz] of BRAKI) {
    it(`brak ${naglowek} → ${poz} = brak, reszta ok`, () => {
      const h = { ...WZOR };
      delete h[naglowek];
      // CSP niesie frame-ancestors; bez CSP ramki chroni X-Frame-Options ze wzorca.
      const w = oc(h);
      expect(w[poz]).toBe('brak');
      expect(w.problemy).toEqual([poz]);
    });
  }

  it('brak X-Frame-Options i frame-ancestors → ochrona_ramek = brak', () => {
    const h = { ...WZOR, 'content-security-policy': "default-src 'self'" };
    delete h['x-frame-options'];
    const w = oc(h);
    expect(w.ochrona_ramek).toBe('brak');
    expect(w.problemy).toEqual(['ochrona_ramek']);
  });

  it('brak przekierowania http → https → przekierowanie_https = brak', () => {
    const w = ocenNaglowki(new Headers(WZOR), 'https://firma.pl/', 'brak');
    expect(w.przekierowanie_https).toBe('brak');
    expect(w.problemy).toEqual(['przekierowanie_https']);
  });

  it('pusta odpowiedź (0 nagłówków) → 6 × brak, kolejność stała', () => {
    const w = ocenNaglowki(new Headers(), 'https://firma.pl/', 'brak');
    expect(w.problemy).toEqual([...POZYCJE_NAGLOWKOW]);
  });

  it('nie_zmierzono nie jest problemem ani sukcesem', () => {
    const w = ocenNaglowki(new Headers(WZOR), 'https://firma.pl/', 'nie_zmierzono');
    expect(w.przekierowanie_https).toBe('nie_zmierzono');
    expect(w.problemy).toEqual([]);
  });

  it('pusta wartość nagłówka = brak (nie ok)', () => {
    const w = oc({ ...WZOR, 'x-content-type-options': '   ' });
    expect(w.x_content_type_options).toBe('brak');
  });
});

describe('HSTS (próg 31536000 jak audyt-strony)', () => {
  it.each([
    'max-age=31536000',
    'max-age=63072000; includeSubDomains; preload',
    'MAX-AGE="31536000"',
    'includeSubDomains; max-age=31536000;',
  ])('ok: %s', (v) => expect(ocenHsts(v, true)).toBe('ok'));

  it('próg: 31535999 = zly, 31536000 = ok', () => {
    expect(HSTS_MIN_MAX_AGE).toBe(31_536_000);
    expect(ocenHsts('max-age=31535999', true)).toBe('zly');
    expect(ocenHsts('max-age=31536000', true)).toBe('ok');
  });

  it.each([
    ['max-age=0', 'wyłączenie HSTS'],
    ['includeSubDomains', 'bez max-age'],
    ['max-age=abc', 'nie liczba'],
    ['max-age=-31536000', 'ujemne'],
    ['max-age=31536000.5', 'ułamek'],
    ['max-age=31536000; max-age=0', 'podwójne max-age'],
    ['max-age=0; max-age=31536000', 'podwójne max-age, dobre drugie'],
    ['max-age=31536000; preload; preload', 'powtórzone preload'],
    ['max-age=31536000, max-age=0', 'dwa nagłówki'],
    ['max-age=31536000; evil=1', 'nieznana dyrektywa'],
    ['max-age=31536000; preload=1', 'preload z wartością'],
    ['max-age', 'max-age bez wartości'],
    ['max-age=99999999999', 'ponad 10 cyfr'],
    ['max-age="31536000', 'niedomknięty cudzysłów z lewej (r2 B1)'],
    ['max-age=31536000"', 'niedomknięty cudzysłów z prawej (r2 B1)'],
    ['max-age=""31536000""', 'podwójne cudzysłowy'],
  ])('zly: %s (%s)', (v) => expect(ocenHsts(v, true)).toBe('zly'));

  it('HSTS na odpowiedzi http:// = zly (przeglądarka go ignoruje)', () => {
    expect(ocenHsts('max-age=31536000', false)).toBe('zly');
    expect(oc(WZOR, 'http://firma.pl/').hsts).toBe('zly');
  });

  it('brak = brak', () => expect(ocenHsts(null, true)).toBe('brak'));
});

describe('CSP (wymuszona, z default-src albo script-src)', () => {
  it.each([
    "default-src 'self'",
    "script-src 'self' https://cdn.firma.pl; object-src 'none'",
    "frame-ancestors 'none', default-src 'self'",
    "DEFAULT-SRC 'self';;",
  ])('ok: %s', (v) => expect(ocenCsp(v)).toBe('ok'));

  it.each([
    ["frame-ancestors 'none'", 'samo frame-ancestors'],
    ['upgrade-insecure-requests', 'bez polityki treści'],
    ["default-src 'self'; evil-src *", 'nieznana dyrektywa'],
    ["default-src 'self', ", 'pusta druga polityka'],
    [';', 'same średniki'],
    ['<script>', 'śmieci'],
  ])('zly: %s (%s)', (v) => expect(ocenCsp(v)).toBe('zly'));

  it('tylko Content-Security-Policy-Report-Only = brak (nie wymusza)', () => {
    const h = { ...WZOR, 'content-security-policy-report-only': "default-src 'self'" };
    delete h['content-security-policy'];
    expect(oc(h).csp).toBe('brak');
  });
});

describe('X-Content-Type-Options', () => {
  it.each(['nosniff', 'NoSniff', 'nosniff, nosniff'])('ok: %s', (v) =>
    expect(ocenXcto(v)).toBe('ok'),
  );
  it.each(['sniff', 'nosniff; x', 'nosniff, other', 'no-sniff'])('zly: %s', (v) =>
    expect(ocenXcto(v)).toBe('zly'),
  );
});

describe('Referrer-Policy (allowlista)', () => {
  it.each([
    'no-referrer',
    'same-origin',
    'strict-origin',
    'Strict-Origin-When-Cross-Origin',
    'no-referrer, strict-origin-when-cross-origin',
  ])('ok: %s', (v) => expect(ocenReferrer(v)).toBe('ok'));
  it.each([
    'unsafe-url',
    'no-referrer-when-downgrade',
    'origin',
    'origin-when-cross-origin',
    'unsafe-url, strict-origin',
    'bogus',
    'no-referrer,',
  ])('zly: %s', (v) => expect(ocenReferrer(v)).toBe('zly'));
});

describe('Permissions-Policy (słownik structured fields)', () => {
  it.each([
    'geolocation=()',
    'camera=(self "https://firma.pl"), microphone=()',
    'fullscreen=*',
    'payment=self',
    'interest-cohort=( )',
  ])('ok: %s', (v) => expect(ocenPermissionsPolicy(v)).toBe('ok'));
  it.each([
    ["geolocation 'none'", 'składnia Feature-Policy'],
    ['geolocation=', 'pusta wartość'],
    ['geolocation=(evil)', 'nieznany element listy'],
    ['Geolocation=()', 'wielka litera w nazwie'],
    ['geolocation=();report-to=x', 'parametr'],
    ['geolocation=(), ', 'pusty wpis'],
    ['geolocation=("a b")', 'spacja w pochodzeniu'],
    ['geolocation=(self', 'niedomknięty nawias'],
  ])('zly: %s (%s)', (v) => expect(ocenPermissionsPolicy(v)).toBe('zly'));
});

describe('Ochrona przed ramkami (X-Frame-Options albo frame-ancestors)', () => {
  it.each([
    ['DENY', null],
    ['sameorigin', null],
    ['DENY, DENY', null],
    [null, "frame-ancestors 'none'"],
    [null, "default-src 'self'; frame-ancestors 'self' https://partner.pl"],
    [null, 'frame-ancestors https://www.firma.pl:443/x'],
    // frame-ancestors ma pierwszeństwo: złe XFO nie psuje dobrej CSP
    ['ALLOWALL', "frame-ancestors 'self'"],
  ])('ok: XFO=%s CSP=%s', (x, c) => expect(ocenOchroneRamek(x, c)).toBe('ok'));

  it.each([
    ['ALLOW-FROM https://a.pl', null, 'przestarzałe ALLOW-FROM'],
    ['ALLOWALL', null, 'nieznana wartość'],
    ['DENY, SAMEORIGIN', null, 'sprzeczne nagłówki'],
    [null, 'frame-ancestors *', 'gwiazdka'],
    [null, 'frame-ancestors https:', 'sam schemat'],
    [null, 'frame-ancestors http://partner.pl', 'http'],
    [null, "frame-ancestors 'none' 'self'", "'none' z czymś"],
    [null, 'frame-ancestors', 'pusta lista'],
    [null, 'frame-ancestors https://*.com', 'r2 B2: cała domena najwyższego poziomu'],
    [null, 'frame-ancestors https://*.pl', 'r2 B2: *.pl'],
    [null, 'frame-ancestors https://*.co.uk', 'r2 B2: sufiks publiczny *.co.uk'],
    [null, "frame-ancestors 'self' https://*.firma.pl", 'r2 B2: każde *. = zly (fail-closed)'],
    // frame-ancestors ma pierwszeństwo: dobre XFO nie ratuje złej CSP
    ['DENY', 'frame-ancestors *', 'zła CSP przy dobrym XFO'],
    [null, "frame-ancestors 'self', frame-ancestors *", 'druga polityka dopuszcza wszystkich'],
  ])('zly: XFO=%s CSP=%s (%s)', (x, c) => expect(ocenOchroneRamek(x, c)).toBe('zly'));

  it('CSP bez frame-ancestors → decyduje XFO', () => {
    expect(ocenOchroneRamek('DENY', "default-src 'self'")).toBe('ok');
    expect(ocenOchroneRamek(null, "default-src 'self'")).toBe('brak');
  });
});

describe('Wartości za długie = zly (fail-closed)', () => {
  const dlugi = 'a'.repeat(MAX_DLUGOSC_WARTOSCI + 1);
  it.each([
    ['hsts', () => ocenHsts(`max-age=31536000; ${dlugi}`, true)],
    ['csp', () => ocenCsp(`default-src 'self' ${dlugi}`)],
    ['xcto', () => ocenXcto(`nosniff${' '.repeat(MAX_DLUGOSC_WARTOSCI)}x`)],
    ['referrer', () => ocenReferrer(`no-referrer,${dlugi}`)],
    ['permissions', () => ocenPermissionsPolicy(`a=(),${dlugi}=()`)],
    ['ramki-xfo', () => ocenOchroneRamek(`DENY${' '.repeat(MAX_DLUGOSC_WARTOSCI)}x`, null)],
    ['ramki-csp', () => ocenOchroneRamek('DENY', `frame-ancestors 'none' ${dlugi}`)],
    [
      'przekierowanie',
      () => ocenPrzekierowanie(301, `https://firma.pl/${dlugi}`, 'http://firma.pl/'),
    ],
  ])('%s', (_n, f) => expect(f()).toBe('zly'));

  it('granica: dokładnie MAX znaków przechodzi', () => {
    const v = `max-age=31536000;${' '.repeat(MAX_DLUGOSC_WARTOSCI - 17)}`;
    expect(v.length).toBe(MAX_DLUGOSC_WARTOSCI);
    expect(ocenHsts(v, true)).toBe('ok');
  });
});

describe('Przekierowanie http → https (pierwsza odpowiedź)', () => {
  it.each([
    [301, 'https://firma.pl/'],
    [308, 'https://firma.pl/oferta'],
    [302, 'https://www.firma.pl/'],
    [307, 'https://firma.pl:443/'],
  ])('ok: %s → %s', (s, l) => expect(ocenPrzekierowanie(s, l, 'http://firma.pl/')).toBe('ok'));

  it('www → bez www też ok', () =>
    expect(ocenPrzekierowanie(301, 'https://firma.pl/', 'http://www.firma.pl/')).toBe('ok'));

  it.each([
    [301, 'http://firma.pl/', 'zostaje na http'],
    [301, 'https://inna.pl/', 'inny host'],
    [301, 'https://firma.pl.evil.pl/', 'host z doklejką'],
    [301, 'https://evilfirma.pl/', 'host z przedrostkiem'],
    [301, 'https://firma.pl:8443/', 'inny port'],
    [301, 'https://u:p@firma.pl/', 'dane logowania'],
    [301, null, 'brak Location'],
    [301, 'http://[', 'zepsuty Location'],
    [300, 'https://firma.pl/', '300 to nie przekierowanie'],
    [304, null, '304'],
    [301, '/sciezka', 'względny = ten sam schemat http'],
  ])('zly: %s %s (%s)', (s, l, _o) =>
    expect(ocenPrzekierowanie(s, l, 'http://firma.pl/')).toBe('zly'),
  );

  it.each([200, 403, 500])('bez przekierowania (%s) = brak', (s) =>
    expect(ocenPrzekierowanie(s, null, 'http://firma.pl/')).toBe('brak'),
  );

  it('adresHttp: ten sam host i ścieżka, port domyślny', () => {
    expect(adresHttp('https://firma.pl/oferta')).toBe('http://firma.pl/oferta');
    expect(adresHttp('https://firma.pl:443/')).toBe('http://firma.pl/');
    expect(adresHttp('ftp://firma.pl/')).toBeNull();
    expect(adresHttp('nie url')).toBeNull();
  });
});

// --- dodatkowe żądanie http:// przez bramkę publicUrl, budżet 3 s ---

function dohOk(addr = '93.184.216.34') {
  return (u: string) => {
    const t = new URL(u).searchParams.get('type');
    const ans = t === 'A' ? [{ type: 1, data: addr }] : [];
    return new Response(JSON.stringify({ Status: 0, Answer: ans }));
  };
}

describe('sprawdzPrzekierowanieHttps: bramka, bez podążania, budżet', () => {
  afterEach(() => vi.useRealTimers());

  it('jedno żądanie http:// z redirect manual, bez podążania za Location', async () => {
    const doh = dohOk();
    const f = vi.fn(async (u: string, _i?: RequestInit) =>
      u.startsWith('https://cloudflare-dns.com/')
        ? doh(u)
        : new Response('', { status: 301, headers: { location: 'https://firma.pl/oferta' } }),
    );
    expect(await sprawdzPrzekierowanieHttps('https://firma.pl/oferta', own, f)).toBe('ok');
    const cel = f.mock.calls.filter(([u]) => !String(u).includes('cloudflare-dns'));
    expect(cel).toHaveLength(1);
    expect(cel[0][0]).toBe('http://firma.pl/oferta');
    expect((cel[0][1] as RequestInit).redirect).toBe('manual');
    expect((cel[0][1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });

  it('A2: host z adresem prywatnym w DNS → nie_zmierzono, 0 żądań do celu', async () => {
    const doh = dohOk('10.0.0.5');
    const f = vi.fn(async (u: string) =>
      u.startsWith('https://cloudflare-dns.com/') ? doh(u) : new Response('x'),
    );
    expect(await sprawdzPrzekierowanieHttps('https://firma.pl/', own, f)).toBe('nie_zmierzono');
    expect(f.mock.calls.filter(([u]) => !String(u).includes('cloudflare-dns'))).toHaveLength(0);
  });

  it('A1: adres IP wprost → nie_zmierzono, 0 żądań', async () => {
    const f = vi.fn(async () => new Response('x'));
    expect(await sprawdzPrzekierowanieHttps('https://127.0.0.1/', own, f)).toBe('nie_zmierzono');
    expect(f).not.toHaveBeenCalled();
  });

  it('A7: własny host → nie_zmierzono, 0 żądań', async () => {
    const f = vi.fn(async () => new Response('x'));
    expect(await sprawdzPrzekierowanieHttps('https://mixturemarketing.pl/', own, f)).toBe(
      'nie_zmierzono',
    );
    expect(f).not.toHaveBeenCalled();
  });

  it('awaria DNS (DoH 502) → nie_zmierzono (fail-closed), 0 żądań do celu', async () => {
    const f = vi.fn(async (u: string) =>
      u.startsWith('https://cloudflare-dns.com/')
        ? new Response('x', { status: 502 })
        : new Response('x'),
    );
    expect(await sprawdzPrzekierowanieHttps('https://firma.pl/', own, f)).toBe('nie_zmierzono');
    expect(f.mock.calls.filter(([u]) => !String(u).includes('cloudflare-dns'))).toHaveLength(0);
  });

  it('błąd sieci → nie_zmierzono (nie rzuca)', async () => {
    const doh = dohOk();
    const f = vi.fn(async (u: string) => {
      if (u.startsWith('https://cloudflare-dns.com/')) return doh(u);
      throw new TypeError('network');
    });
    expect(await sprawdzPrzekierowanieHttps('https://firma.pl/', own, f)).toBe('nie_zmierzono');
  });

  it('budżet 3 s: zawieszony serwer → nie_zmierzono po 3 s, nie czekanie', async () => {
    expect(HTTPS_PROBE_BUDGET_MS).toBe(3_000);
    vi.useFakeTimers();
    const doh = dohOk();
    const f = vi.fn(async (u: string) =>
      u.startsWith('https://cloudflare-dns.com/') ? doh(u) : new Promise<Response>(() => {}),
    );
    let wynik: string | null = null;
    void sprawdzPrzekierowanieHttps('https://firma.pl/', own, f).then((w) => (wynik = w));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(wynik).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(wynik).toBe('nie_zmierzono');
  });

  it('budżet obejmuje DNS: zawieszone DoH → nie_zmierzono po 3 s, 0 żądań do celu', async () => {
    vi.useFakeTimers();
    const f = vi.fn(async (u: string) =>
      u.startsWith('https://cloudflare-dns.com/')
        ? new Promise<Response>(() => {})
        : new Response(''),
    );
    let wynik: string | null = null;
    void sprawdzPrzekierowanieHttps('https://firma.pl/', own, f).then((w) => (wynik = w));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(wynik).toBe('nie_zmierzono');
    expect(f.mock.calls.filter(([u]) => !String(u).includes('cloudflare-dns'))).toHaveLength(0);
  });

  // r2 B3: prawdziwe zegary — fałszywe nie obejmują AbortSignal.timeout (mutanty V6, V12).
  it('budżet (prawdziwe zegary): DNS po budżecie → 0 żądań do celu także później', async () => {
    const doh = dohOk();
    const f = vi.fn(async (u: string) => {
      if (u.startsWith('https://cloudflare-dns.com/')) {
        await new Promise((r) => setTimeout(r, 120));
        return doh(u);
      }
      return new Response('', { status: 301, headers: { location: 'https://firma.pl/' } });
    });
    expect(await sprawdzPrzekierowanieHttps('https://firma.pl/', own, f, {}, 40)).toBe(
      'nie_zmierzono',
    );
    await new Promise((r) => setTimeout(r, 250));
    expect(f.mock.calls.filter(([u]) => !String(u).includes('cloudflare-dns'))).toHaveLength(0);
  });

  it('budżet (prawdziwe zegary): zawieszone żądanie do celu przerwane po budżecie', async () => {
    const doh = dohOk();
    let sygnal: AbortSignal | undefined;
    const f = vi.fn(async (u: string, i?: RequestInit) => {
      if (u.startsWith('https://cloudflare-dns.com/')) return doh(u);
      sygnal = i?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    expect(await sprawdzPrzekierowanieHttps('https://firma.pl/', own, f, {}, 40)).toBe(
      'nie_zmierzono',
    );
    await new Promise((r) => setTimeout(r, 60));
    expect(sygnal).toBeInstanceOf(AbortSignal);
    expect(sygnal?.aborted).toBe(true);
  });

  it('serwer odpowiada 200 po http (bez przekierowania) → brak', async () => {
    const doh = dohOk();
    const f = vi.fn(async (u: string) =>
      u.startsWith('https://cloudflare-dns.com/') ? doh(u) : new Response('<html>'),
    );
    expect(await sprawdzPrzekierowanieHttps('https://firma.pl/', own, f)).toBe('brak');
  });
});

// --- integracja z run_audit: szczegóły, nie wynik ogólny ---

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
let strona: Record<string, { status: number; headers: Record<string, string> }>;
let scrapeNaglowki: Record<string, string>;

beforeEach(() => {
  sygnalyCzytnika.length = 0;
  strona = {};
  scrapeNaglowki = { ...WZOR };
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      // MIX-2451 (scalenie z integracją, A17): siteverify zwraca host i akcję; audyt sprawdza je ściśle.
      return new Response(
        JSON.stringify({
          success: token === 'good',
          hostname: 'mixturemarketing.pl',
          action: 'audit_run',
        }),
      );
    }
    if (u.startsWith('https://cloudflare-dns.com/')) return dohOk()(u);
    if (u.includes('pagespeedonline')) return new Response(JSON.stringify(PSI_OK));
    if (u.includes('places.googleapis'))
      return new Response(JSON.stringify({ places: [{ rating: 4.8, userRatingCount: 1 }] }));
    const p = strona[u];
    if (p) return new Response('', { status: p.status, headers: p.headers });
    return new Response('<html><title>Firma</title></html>', {
      status: 200,
      // MIX-2451 (A10): scrape przyjmuje tylko text/html; reszta nagłówków = przypadek testu.
      headers: { 'content-type': 'text/html; charset=utf-8', ...scrapeNaglowki },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function run(url: string, env: Record<string, unknown> = {}) {
  const kv = createFakeKV();
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      ...env,
    },
    body: { url, companyName: 'Firma', captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as Handler)(ctx as never);
  await Promise.all(ctx._waitUntil);
  // MIX-2447: szczegóły (client.security_headers) z KV pod audit_id, nie z ciała odpowiedzi.
  return { res, json: zeSzczegolami(await res.json(), kv) };
}

const celowe = () =>
  fetchMock.mock.calls
    .map(([u]) => String(u))
    .filter((u) => !/cloudflare-dns|challenges\.cloudflare|googleapis/.test(u));

describe('run_audit: client.security_headers (szczegóły, P1)', () => {
  it('MIX-2451: fetch strony i czytnik A10 dzielą jeden sygnał (wspólny limit, czytnik anulowany)', async () => {
    const { res, json } = await run('https://firma.pl');
    expect(res.status).toBe(200);
    expect(json.data.client.security_headers.hsts).toBe('ok');
    const doCelu = fetchMock.mock.calls.filter(
      ([u]) => !/cloudflare-dns|challenges\.cloudflare|googleapis/.test(String(u)),
    );
    expect(doCelu).toHaveLength(1);
    const sygnalFetch = (doCelu[0][1] as RequestInit | undefined)?.signal;
    expect(sygnalFetch).toBeInstanceOf(AbortSignal);
    // osobny timeout Z6 w fetch (AbortSignal.timeout) = inny obiekt niż sygnał czytnika A10
    expect(sygnalyCzytnika).toContain(sygnalFetch);
  });

  it('wzorzec po https, bez flagi: 6 × ok, przekierowanie nie_zmierzono, 0 dodatkowych żądań', async () => {
    const { res, json } = await run('https://firma.pl');
    expect(res.status).toBe(200);
    const sh = json.data.client.security_headers;
    expect(sh).toMatchObject({
      hsts: 'ok',
      csp: 'ok',
      x_content_type_options: 'ok',
      referrer_policy: 'ok',
      permissions_policy: 'ok',
      ochrona_ramek: 'ok',
      przekierowanie_https: 'nie_zmierzono',
    });
    expect(sh.problemy).toEqual([]);
    expect(celowe()).toEqual(['https://firma.pl/']);
  });

  it('braki nagłówków NIE zmieniają wyniku ogólnego ani audit_results', async () => {
    const pelny = (await run('https://firma.pl')).json.data.client;
    scrapeNaglowki = {};
    const pusty = (await run('https://firma.pl')).json.data.client;
    expect(pusty.security_headers.problemy).toEqual([
      'hsts',
      'csp',
      'x_content_type_options',
      'referrer_policy',
      'permissions_policy',
      'ochrona_ramek',
    ]);
    expect(pusty.total_score).toBe(pelny.total_score);
    expect(pusty.audit_results).toEqual(pelny.audit_results);
  });

  it('AUDIT_SPRAWDZ_HTTP=1: jedno żądanie http:// (manual) i ocena ok', async () => {
    strona['http://firma.pl/'] = { status: 301, headers: { location: 'https://firma.pl/' } };
    const { json } = await run('https://firma.pl', { AUDIT_SPRAWDZ_HTTP: '1' });
    expect(json.data.client.security_headers.przekierowanie_https).toBe('ok');
    expect(celowe().sort()).toEqual(['http://firma.pl/', 'https://firma.pl/']);
    const probe = fetchMock.mock.calls.find(([u]) => String(u) === 'http://firma.pl/');
    expect((probe![1] as RequestInit).redirect).toBe('manual');
  });

  it('AUDIT_SPRAWDZ_HTTP=1: serwer zostaje na http → brak (problem)', async () => {
    const { json } = await run('https://firma.pl', { AUDIT_SPRAWDZ_HTTP: '1' });
    expect(json.data.client.security_headers.przekierowanie_https).toBe('brak');
    expect(json.data.client.security_headers.problemy).toEqual(['przekierowanie_https']);
  });

  it.each(['true', 'yes', ' 1', '0', ''])(
    'AUDIT_SPRAWDZ_HTTP=%j (nie dokładnie „1”) → bez żądania http://',
    async (v) => {
      await run('https://firma.pl', { AUDIT_SPRAWDZ_HTTP: v });
      expect(celowe()).toEqual(['https://firma.pl/']);
    },
  );

  it('adres http:// przekierowany na https: ocena z pierwszego skoku, 0 nowych żądań, HSTS z https', async () => {
    strona['http://firma.pl/'] = { status: 301, headers: { location: 'https://firma.pl/' } };
    const { json } = await run('http://firma.pl', { AUDIT_SPRAWDZ_HTTP: '1' });
    const sh = json.data.client.security_headers;
    expect(sh.przekierowanie_https).toBe('ok');
    expect(sh.hsts).toBe('ok');
    expect(celowe()).toEqual(['http://firma.pl/', 'https://firma.pl/']);
  });

  it('adres http:// bez przekierowania: przekierowanie brak, HSTS po http = zly', async () => {
    const { json } = await run('http://firma.pl');
    const sh = json.data.client.security_headers;
    expect(sh.przekierowanie_https).toBe('brak');
    expect(sh.hsts).toBe('zly');
    expect(celowe()).toEqual(['http://firma.pl/']);
  });

  it('adres https przekierowany na http (downgrade): HSTS z końcowego http = zly', async () => {
    strona['https://firma.pl/'] = { status: 302, headers: { location: 'http://firma.pl/' } };
    const { json } = await run('https://firma.pl');
    expect(json.data.client.security_headers.hsts).toBe('zly');
  });

  it('A3: przekierowanie http:// na adres prywatny → scrape odrzucony, 0 żądań do celu', async () => {
    strona['http://firma.pl/'] = {
      status: 302,
      headers: { location: 'http://169.254.169.254/' },
    };
    const { json } = await run('http://firma.pl');
    expect(json.data.client.unavailable).toContain('scrape');
    expect(json.data.client.security_headers).toBeNull();
    expect(celowe()).not.toContain('http://169.254.169.254/');
  });

  it('scrape nieudany (HTTP 500) → security_headers null (nie zmierzono), nie zmyślone braki', async () => {
    strona['https://firma.pl/'] = { status: 500, headers: WZOR };
    const { json } = await run('https://firma.pl');
    expect(json.data.client.security_headers).toBeNull();
  });

  it('do wyniku nie trafia tekst ze strony (tylko stany z zamkniętej listy)', async () => {
    scrapeNaglowki = {
      'content-security-policy': "default-src 'self'; evil-src <img src=x onerror=alert(1)>",
      'referrer-policy': '<script>alert(1)</script>',
    };
    const { json } = await run('https://firma.pl');
    const s = JSON.stringify(json.data.client.security_headers);
    expect(s).not.toContain('<');
    expect(s).not.toContain('alert');
    for (const p of POZYCJE_NAGLOWKOW) {
      expect(['ok', 'brak', 'zly', 'nie_zmierzono']).toContain(
        json.data.client.security_headers[p],
      );
    }
  });
});
