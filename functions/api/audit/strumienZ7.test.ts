import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost, chceStrumienia } from './run_audit';
import { auditCacheKey } from '../_shared/auditCache';
import { KLUCZ_WYNIKU_MM, ZASADA_POROWNANIA, zbudujWpis } from './_wynikMm';
import { wynikOgolny } from './_szczegolyAudytu';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';

/**
 * MIX-2449 (Z7, spec MIX-1315 §2 i E2): `run_audit` przy fladze AUDIT_NA_ZYWO=1 i
 * `Accept: application/x-ndjson` oddaje strumień postępu NDJSON. Linie kroków w kolejności
 * UKOŃCZENIA (obietnice sterowane z testu), potem jedna linia końcowa w kształcie Z2 (wynik ogólny
 * + audit_id, bez szczegółów) albo linia błędu (bez zmyślonych liczb). Odmowy przed PSI zostają
 * zwykłym JSON-em ze statusem 400/403/429/503. Budżet: 10 prób z najgorszymi czasami kroków
 * (sztuczny zegar) kończy się ≤ 60 s.
 */

type Handler = (ctx: never) => Promise<Response>;
type KV = ReturnType<typeof createFakeKV>;
type Zrodlo = 'html' | 'psi' | 'maps';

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
    audits: {
      'largest-contentful-paint': { numericValue: 1800 },
      'render-blocking-resources': {
        details: { type: 'opportunity' },
        numericValue: 900,
        score: 0.2,
        title: 'Usuń zasoby blokujące renderowanie',
      },
    },
    categories: {
      performance: { score: 0.91 },
      accessibility: { score: 0.77 },
      seo: { score: 0.88 },
      'best-practices': { score: 0.6 },
    },
  },
};
const PLACES_OK = { places: [{ rating: 4.8, userRatingCount: 120 }] };

/** Odpowiedź źródła; domyślnie od razu. `sterowane` = test sam zwalnia źródło. */
let sterowane: Partial<Record<Zrodlo, { zwolnij: () => void; ruszyl: boolean }>>;
let opoznienia: Partial<Record<Zrodlo | 'siteverify', number>>;
let psiTryb: 'ok' | 'http500' | 'bez-lighthouse';
let htmlTryb: 'ok' | 'http500';
let fetchMock: ReturnType<typeof vi.fn>;

function cialoZrodla(z: Zrodlo): Response {
  if (z === 'html') {
    if (htmlTryb === 'http500') return new Response('err', { status: 500 });
    return new Response('<html><title>Firma</title></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
  if (z === 'psi') {
    if (psiTryb === 'http500') return new Response('err', { status: 500 });
    if (psiTryb === 'bez-lighthouse') return new Response('{}', { status: 200 });
    return new Response(JSON.stringify(PSI_OK), { status: 200 });
  }
  return new Response(JSON.stringify(PLACES_OK), { status: 200 });
}

function zrodlo(z: Zrodlo): Promise<Response> {
  const s = sterowane[z];
  if (s) {
    return new Promise((resolve) => {
      s.ruszyl = true;
      s.zwolnij = () => resolve(cialoZrodla(z));
    });
  }
  const ms = opoznienia[z];
  if (ms) return new Promise((resolve) => setTimeout(() => resolve(cialoZrodla(z)), ms));
  return Promise.resolve(cialoZrodla(z));
}

function steruj(...zrodla: Zrodlo[]) {
  for (const z of zrodla) sterowane[z] = { zwolnij: () => undefined, ruszyl: false };
}

beforeEach(() => {
  sterowane = {};
  opoznienia = {};
  psiTryb = 'ok';
  htmlTryb = 'ok';
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      const odp = () =>
        new Response(
          JSON.stringify({
            success: token === 'good',
            hostname: 'mixturemarketing.pl',
            action: 'audit_run',
          }),
        );
      const ms = opoznienia.siteverify;
      return ms ? new Promise<Response>((r) => setTimeout(() => r(odp()), ms)) : odp();
    }
    if (u.startsWith('https://cloudflare-dns.com/')) {
      const type = new URL(u).searchParams.get('type');
      const name = new URL(u).searchParams.get('name') ?? '';
      const ip = name.startsWith('prywatny-') ? '10.0.0.1' : '93.184.216.34';
      const answer = type === 'A' ? [{ type: 1, data: ip }] : [];
      return new Response(JSON.stringify({ Status: 0, Answer: answer }), { status: 200 });
    }
    if (u.includes('pagespeedonline')) return zrodlo('psi');
    if (u.includes('places.googleapis')) return zrodlo('maps');
    return zrodlo('html');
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

function kontekst(
  kv: KV,
  opts: { accept?: string | null; env?: Record<string, unknown>; body?: object; ip?: string } = {},
) {
  const headers: Record<string, string> = { 'cf-connecting-ip': opts.ip ?? '9.9.9.9' };
  const accept = opts.accept === undefined ? 'application/x-ndjson' : opts.accept;
  if (accept !== null) headers.Accept = accept;
  return fnContext({
    env: {
      CACHE: kv,
      // MIX-2578 (O6): wyróżniająca wartość klucza — szukana w KAŻDEJ linii strumienia.
      GOOGLE_BACKEND_KEY: KLUCZ_GOOGLE,
      // MIX-2586 (K1): krok `maps` istnieje na strumieniu tylko przy AUDIT_PLACES=1, a wtedy ocena
      // firmy zużywa budżet Places w D1 `rate_counters`; przy wyłączonym = brak linii
      // (strumienZ13.test.ts).
      AUDIT_PLACES: '1',
      DB: d1Sqlite(['0010_rate_counters.sql']).DB,
      TURNSTILE_SECRET: 'secret',
      AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      AUDIT_NA_ZYWO: '1',
      // MIX-2557: po Z10 (MIX-2500) audyt bez soli skrótu IP odmawia 503; ta sama sól co w
      // pozostałych zestawach audytu.
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      ...opts.env,
    },
    body: { url: 'https://firma.pl', companyName: 'Firma', captcha_token: 'good', ...opts.body },
    headers,
  }) as { _waitUntil: Promise<unknown>[] };
}

const start = (kv: KV, opts?: Parameters<typeof kontekst>[1]) => {
  const ctx = kontekst(kv, opts);
  return { ctx, p: (onRequestPost as unknown as Handler)(ctx as never) };
};

/** MIX-2578 (O6): wartość sekretu w środowisku testu; nie może pojawić się w żadnej linii. */
const KLUCZ_GOOGLE = 'KLUCZ-GOOGLE-TESTOWY-5d1e9b';

/** MIX-2550 (K1): dokładne zbiory pól każdego rodzaju linii strumienia (posortowane). */
const KLUCZE_KROKU = ['elapsed_ms', 'status', 'step', 'type'];
const KLUCZE_WYNIKU = ['audit_id', 'data', 'elapsed_ms', 'status', 'type'];
const KLUCZE_WYNIKU_CACHE = ['audit_id', 'data', 'elapsed_ms', 'source', 'status', 'type'];
const KLUCZE_BLEDU_PSI = ['code', 'elapsed_ms', 'message', 'status', 'type'];
const KLUCZE_BLEDU_WYJATKU = [
  'code',
  'elapsed_ms',
  'error',
  'message',
  'request_id',
  'status',
  'type',
];
const KLUCZE_WYNIKU_STALE = [
  'audit_id',
  'data',
  'elapsed_ms',
  'notice',
  'source',
  'stale',
  'status',
  'type',
];
const POLA_KLIENTA = ['url', 'generated_at', 'total_score', 'partial', 'unavailable'];

/**
 * MIX-2578 (W5, K1): format wartości `request_id` = format generatora (`crypto.randomUUID()`,
 * UUID v4 małymi literami). Allowlista formatu: base64, tekst wyjątku albo stała nie przejdą.
 */
const REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID_AUDYTU_RE = /^[0-9a-f]{64}$/;
const KROKI = ['pre_psi', 'html', 'psi', 'maps', 'score'];
const STATUSY_KROKU = ['ok', 'error', 'skipped'];
const KOMUNIKAT_WYJATKU = 'Nie udało się przeprowadzić audytu. Spróbuj ponownie za chwilę.';
const KOMUNIKAT_PSI =
  'Pomiar wydajności (PageSpeed Insights) chwilowo niedostępny — spróbuj ponownie za minutę.';

/**
 * Wynik ogólny linii końcowej: DOKŁADNIE `{ client }` (zasada C, MIX-2514: bez `mm`), klient
 * z allowlisty pól; MIX-2578 (O5): także wartości — total_score liczba 0–100, url http(s),
 * generated_at data ISO, partial tylko `true`, unavailable tylko scrape|reputation i tylko
 * razem z partial.
 */
function sprawdzDaneOgolne(data: unknown) {
  const d = data as { client: Record<string, unknown> };
  expect(Object.keys(d)).toEqual(['client']);
  const c = d.client;
  for (const pole of Object.keys(c)) expect(POLA_KLIENTA).toContain(pole);
  expect(typeof c.total_score).toBe('number');
  expect(Number.isFinite(c.total_score)).toBe(true);
  expect(c.total_score as number).toBeGreaterThanOrEqual(0);
  expect(c.total_score as number).toBeLessThanOrEqual(100);
  if ('url' in c) expect(c.url).toMatch(/^https?:\/\/[^\s"<>]+$/);
  if ('generated_at' in c) {
    expect(c.generated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/);
  }
  if ('partial' in c) expect(c.partial).toBe(true);
  expect('unavailable' in c).toBe('partial' in c);
  if ('unavailable' in c) {
    const u = c.unavailable as unknown[];
    expect(Array.isArray(u)).toBe(true);
    expect(u.length).toBeGreaterThan(0);
    for (const s of u) expect(['scrape', 'reputation']).toContain(s);
  }
}

/**
 * MIX-2578 (K1): wartości pól KAŻDEJ linii strumienia (nie tylko nazwy kluczy). `request_id`
 * wolno tylko w linii błędu wyjątku i tylko w formacie generatora; komunikaty błędów dosłowne.
 */
function sprawdzWartosciLinii(o: Record<string, unknown>, surowa: string) {
  expect(surowa).not.toContain(KLUCZ_GOOGLE);
  expect(Number.isInteger(o.elapsed_ms)).toBe(true);
  expect(o.elapsed_ms as number).toBeGreaterThanOrEqual(0);
  if ('request_id' in o) {
    expect(o.type).toBe('error');
    expect(o.code).toBe(500);
  }
  if (o.type === 'step') {
    expect(Object.keys(o).sort()).toEqual(KLUCZE_KROKU);
    expect(KROKI).toContain(o.step);
    expect(STATUSY_KROKU).toContain(o.status);
  } else if (o.type === 'result') {
    expect(o.status).toBe('success');
    expect(o.audit_id).toMatch(ID_AUDYTU_RE);
    if ('source' in o) expect(['cache', 'cache_stale']).toContain(o.source);
    const klucze =
      o.source === 'cache_stale'
        ? KLUCZE_WYNIKU_STALE
        : o.source === 'cache'
          ? KLUCZE_WYNIKU_CACHE
          : KLUCZE_WYNIKU.concat('partial' in o ? ['partial'] : []).sort();
    expect(Object.keys(o).sort()).toEqual(klucze);
    if ('partial' in o) expect(o.partial).toBe(true);
    if (o.source === 'cache_stale') {
      expect(o.stale).toBe(true);
      expect(typeof o.notice).toBe('string');
    }
    sprawdzDaneOgolne(o.data);
  } else if (o.type === 'error') {
    expect(o.status).toBe('error');
    if (o.code === 500) {
      expect(Object.keys(o).sort()).toEqual(KLUCZE_BLEDU_WYJATKU);
      expect(o.error).toBe('server_error');
      expect(o.request_id).toMatch(REQUEST_ID_RE);
      expect(o.message).toBe(
        `${KOMUNIKAT_WYJATKU} (kod błędu: ${(o.request_id as string).slice(0, 8)})`,
      );
    } else {
      expect(o.code).toBe(503);
      expect(Object.keys(o).sort()).toEqual(KLUCZE_BLEDU_PSI);
      expect(o.message).toBe(KOMUNIKAT_PSI);
    }
  } else {
    throw new Error(`nieznany typ linii: ${String(o.type)}`);
  }
}

/** Czytnik linii strumienia: kolejna pełna linia (JSON) albo null na końcu strumienia. */
function czytnik(res: Response) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let bufor = '';
  return async (): Promise<Record<string, unknown> | null> => {
    for (;;) {
      const nl = bufor.indexOf('\n');
      if (nl >= 0) {
        const l = bufor.slice(0, nl);
        bufor = bufor.slice(nl + 1);
        const o = JSON.parse(l) as Record<string, unknown>;
        // MIX-2550 (K1): linia kroku ma DOKŁADNIE te pola — żadnych wartości ze źródła.
        // MIX-2578 (K1): pola i WARTOŚCI każdej linii (format request_id, komunikaty, sekret).
        sprawdzWartosciLinii(o, l);
        return o;
      }
      const { done, value } = await reader.read();
      if (done) {
        expect(bufor).toBe(''); // każda linia zakończona znakiem nowej linii
        return null;
      }
      bufor += dec.decode(value, { stream: true });
    }
  };
}

async function wszystkieLinie(res: Response) {
  const nast = czytnik(res);
  const out: Record<string, unknown>[] = [];
  for (let l = await nast(); l; l = await nast()) out.push(l);
  return out;
}

const krokiZ = (linie: Record<string, unknown>[]) =>
  linie.filter((l) => l.type === 'step').map((l) => `${l.step}:${l.status}`);

/** Czeka (prawdziwe ticki), aż wszystkie sterowane źródła ruszą. */
async function czekajNaStart(...zrodla: Zrodlo[]) {
  await vi.waitFor(() => {
    for (const z of zrodla) expect(sterowane[z]?.ruszyl).toBe(true);
  });
}

describe('Z7: strumień NDJSON — linie w kolejności ukończenia', () => {
  it.each([
    [['maps', 'psi', 'html'] as Zrodlo[]],
    [['html', 'maps', 'psi'] as Zrodlo[]],
    [['psi', 'html', 'maps'] as Zrodlo[]],
  ])(
    'źródła kończą się w kolejności %j → linie kroków w tej samej kolejności, każda zaraz po ukończeniu',
    async (kolejnosc) => {
      steruj('html', 'psi', 'maps');
      const { p } = start(createFakeKV());
      const res = await p;
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('application/x-ndjson; charset=utf-8');
      const nast = czytnik(res);

      const pierwsza = await nast();
      expect(pierwsza).toMatchObject({ type: 'step', step: 'pre_psi', status: 'ok' });
      await czekajNaStart('html', 'psi', 'maps');
      // Linia kroku przychodzi, zanim pozostałe źródła się skończą (prawdziwy strumień).
      for (const z of kolejnosc) {
        sterowane[z]!.zwolnij();
        const l = await nast();
        expect(l).toMatchObject({ type: 'step', step: z, status: 'ok' });
        expect(typeof l!.elapsed_ms).toBe('number');
      }
      expect(await nast()).toMatchObject({ type: 'step', step: 'score', status: 'ok' });
      const koniec = await nast();
      expect(koniec).toMatchObject({ type: 'result', status: 'success' });
      expect(await nast()).toBeNull();
    },
  );

  it('elapsed_ms rośnie razem z kolejnością linii', async () => {
    const linie = await wszystkieLinie(await start(createFakeKV()).p);
    const czasy = linie.map((l) => l.elapsed_ms as number);
    for (let i = 1; i < czasy.length; i++) expect(czasy[i]).toBeGreaterThanOrEqual(czasy[i - 1]);
  });
});

describe('Z7: linia końcowa = wynik ogólny Z2, bez szczegółów', () => {
  it('dokładnie jedna linia końcowa, ostatnia; tylko wynik ogólny i audit_id', async () => {
    const kv = createFakeKV();
    const linie = await wszystkieLinie(await start(kv).p);
    const koncowe = linie.filter((l) => l.type !== 'step');
    expect(koncowe).toHaveLength(1);
    expect(linie[linie.length - 1]).toBe(koncowe[0]);
    const k = koncowe[0] as {
      status: string;
      audit_id: string;
      data: { client: Record<string, unknown> };
    };
    expect(k.status).toBe('success');
    expect(k.audit_id).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(k).sort()).toEqual(KLUCZE_WYNIKU);
    // Allowlista wyniku ogólnego: żadnych kategorii, metryk ani poprawek.
    sprawdzDaneOgolne(k.data);
    const tekst = JSON.stringify(linie);
    for (const szczegol of ['categories', 'metrics', 'speed_score', 'opportunit', 'reputation']) {
      expect(tekst).not.toContain(szczegol);
    }
    expect(tekst).not.toContain('Usuń zasoby blokujące');
    // Szczegóły leżą w KV pod identyfikatorem (capture-lead wyda je po e-mailu).
    const wpis = JSON.parse(kv.store.get(`audyt:szczegoly:${k.audit_id}`) ?? 'null');
    expect(wpis?.client?.metrics).toBeDefined();
  });

  it('Z8 zasada C (MIX-2514): linia końcowa bez naszego wyniku, 0 odczytów KV', async () => {
    expect(ZASADA_POROWNANIA).toBe('C');
    const kv = createFakeKV();
    const kat = { szybkosc: 91, dostepnosc: 80, seo: 100, bezpieczenstwo: 86 };
    kv.store.set(KLUCZ_WYNIKU_MM, JSON.stringify(zbudujWpis(88, kat, new Date())));
    const odczyty: string[] = [];
    const { get } = kv;
    kv.get = async (klucz: string, t?: 'json' | 'text') => {
      odczyty.push(klucz);
      return get(klucz, t);
    };
    // Zmienna zasady w env nie zmienia C ze stałej (kod nie czyta zasady ze środowiska).
    const linie = await wszystkieLinie(await start(kv, { env: { ZASADA_POROWNANIA: 'A' } }).p);
    const k = linie[linie.length - 1] as {
      type: string;
      data: { client: { total_score: number }; mm?: unknown };
    };
    expect(k.type).toBe('result');
    expect(Object.keys(k.data)).toEqual(['client']);
    expect(JSON.stringify(k)).not.toMatch(/"mm"|zmierzono|nieaktualny|"total_score":88/);
    expect(odczyty.filter((x) => x === KLUCZ_WYNIKU_MM)).toHaveLength(0);
    expect(typeof k.data.client.total_score).toBe('number');
  });

  it('trafienie w cache: pre_psi i linia końcowa source=cache, bez szczegółów', async () => {
    const kv = createFakeKV();
    await wszystkieLinie(await start(kv).p); // pierwszy pomiar zapisuje cache
    fetchMock.mockClear();
    const linie = await wszystkieLinie(await start(kv).p);
    expect(krokiZ(linie)).toEqual(['pre_psi:ok']);
    const k = linie[linie.length - 1] as {
      type: string;
      source: string;
      audit_id: string;
      data: object;
    };
    expect(k).toMatchObject({ type: 'result', status: 'success', source: 'cache' });
    // MIX-2550 (K1): ten sam kształt co świeża linia (+ source), nie pełny wynik z cache.
    expect(Object.keys(k).sort()).toEqual(KLUCZE_WYNIKU_CACHE);
    expect(k.audit_id).toMatch(/^[0-9a-f]{64}$/);
    sprawdzDaneOgolne(k.data);
    const tekst = JSON.stringify(linie);
    for (const szczegol of ['metrics', 'speed_score', 'opportunit', 'reputation', 'lighthouse']) {
      expect(tekst).not.toContain(szczegol);
    }
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('pagespeedonline'))).toBe(false);
  });

  it('Mapy bez nazwy firmy i placeId → krok maps „skipped”', async () => {
    const linie = await wszystkieLinie(
      await start(createFakeKV(), { body: { companyName: '' } }).p,
    );
    expect(krokiZ(linie)).toContain('maps:skipped');
  });
});

describe('Z7: porażka w strumieniu = linia błędu, bez zmyślonych liczb', () => {
  it.each(['http500', 'bez-lighthouse'] as const)(
    'PSI %s bez wyniku w cache → krok psi:error, linia końcowa error code 503, bez wyniku',
    async (tryb) => {
      psiTryb = tryb;
      const linie = await wszystkieLinie(await start(createFakeKV()).p);
      expect(krokiZ(linie)).toContain('psi:error');
      expect(krokiZ(linie)).not.toContain('score:ok');
      const k = linie[linie.length - 1];
      expect(k).toMatchObject({ type: 'error', status: 'error', code: 503 });
      // MIX-2578 (O6): komunikat dosłowny — dopisek do wartości dozwolonego klucza = czerwono.
      expect(k.message).toBe(KOMUNIKAT_PSI);
      // MIX-2550 (K1): dokładne pola linii błędu — dodatkowe pole (klucz, liczba) = czerwono.
      expect(Object.keys(k).sort()).toEqual(KLUCZE_BLEDU_PSI);
      expect(k).not.toHaveProperty('data');
      expect(k).not.toHaveProperty('audit_id');
      expect(JSON.stringify(k)).not.toContain('total_score');
      expect(linie.filter((l) => l.type !== 'step')).toHaveLength(1);
    },
  );

  it('PSI pada, a w cache jest wcześniejszy wynik → result source=cache_stale z datą', async () => {
    const kv = createFakeKV();
    const klucz = await auditCacheKey('https://firma.pl');
    const wpis = JSON.stringify({
      client: { url: 'https://firma.pl/', total_score: 66, generated_at: '2026-11-29T10:00:00Z' },
    });
    // Odczyt cache przed PSI = brak (wpis „dojechał” w trakcie pomiaru), odczyt po awarii PSI = wpis.
    const get0 = kv.get;
    let odczyty = 0;
    kv.get = async (k: string, typ?: 'json' | 'text') => {
      if (k === klucz) return odczyty++ === 0 ? null : typ === 'json' ? JSON.parse(wpis) : wpis;
      return get0(k, typ);
    };
    psiTryb = 'http500';
    const linie = await wszystkieLinie(await start(kv).p);
    expect(odczyty).toBe(2);
    expect(krokiZ(linie)).toContain('psi:error');
    const k = linie[linie.length - 1];
    expect(k).toMatchObject({
      type: 'result',
      status: 'success',
      source: 'cache_stale',
      stale: true,
    });
    expect(String(k.notice)).toContain('pomiar na żywo nie zdążył');
    // MIX-2585 (K2, uwaga 2 weryfikatora MIX-2578): dokładny tekst notice na ścieżce strumienia
    // (generated_at 10:00Z = 11:00 czasu Warszawy).
    expect(k.notice).toBe('Wynik z 29.11.2026, 11:00, pomiar na żywo nie zdążył.');
    expect((k.data as { client: { total_score: number } }).client.total_score).toBe(66);
    // MIX-2578: dokładne pola linii cache_stale (uwaga 2 weryfikatora MIX-2550 r1).
    expect(Object.keys(k).sort()).toEqual(KLUCZE_WYNIKU_STALE);
    expect(k.data).toEqual({
      client: { url: 'https://firma.pl/', total_score: 66, generated_at: '2026-11-29T10:00:00Z' },
    });
  });

  it('MIX-2578 (O5): wynikOgolny — unavailable tylko scrape|reputation, wejście nietknięte', () => {
    const pelny = {
      client: {
        url: 'https://firma.pl/',
        total_score: 71,
        partial: true,
        unavailable: ['scrape', 'speed_score:91', 'reputation', KLUCZ_GOOGLE],
        metrics: { lcp: 1800 },
      },
    };
    const kopia = structuredClone(pelny);
    const o = wynikOgolny(pelny);
    expect(o).toEqual({
      client: {
        url: 'https://firma.pl/',
        total_score: 71,
        partial: true,
        unavailable: ['scrape', 'reputation'],
      },
    });
    // Wynik ogólny nie może dopisywać niczego do pełnego wyniku (szczegóły w KV, cache).
    expect(pelny).toEqual(kopia);
  });

  it('MIX-2578 (O5): HTML pada → wynik częściowy: partial true, unavailable dokładnie [scrape]', async () => {
    htmlTryb = 'http500';
    const linie = await wszystkieLinie(await start(createFakeKV()).p);
    expect(krokiZ(linie)).toContain('html:error');
    const k = linie[linie.length - 1] as {
      type: string;
      partial: unknown;
      data: { client: Record<string, unknown> };
    };
    expect(k.type).toBe('result');
    expect(k.partial).toBe(true);
    expect(k.data.client.partial).toBe(true);
    expect(k.data.client.unavailable).toEqual(['scrape']);
    expect(Object.keys(k.data.client).sort()).toEqual([
      'generated_at',
      'partial',
      'total_score',
      'unavailable',
      'url',
    ]);
  });

  const MARKER = 'ZNACZNIK-WYJATKU-7f3a9c';

  it('wyjątek w trakcie pomiaru → linia error code 500 (z kodem zgłoszenia), strumień zamknięty', async () => {
    const kv = createFakeKV();
    // Zapis szczegółów rzuca synchronicznie poza obsługą fail-open (symulacja błędu kodu).
    const crypto0 = globalThis.crypto;
    // MIX-2585 (K1, uwaga 1 weryfikatora MIX-2578): generator zwraca stały wartownik, więc
    // request_id musi być DOKŁADNIE nim (nie tylko „wyglądać jak UUID”) — zabija V1/V8/W5*.
    const WARTOWNIK = '3f2a9c1e-7b4d-4e8a-9f06-5c1d2e3a4b5c';
    let wywolaniaUuid = 0;
    vi.stubGlobal('crypto', {
      subtle: crypto0.subtle,
      randomUUID: () => {
        wywolaniaUuid++;
        return WARTOWNIK;
      },
      getRandomValues: () => {
        throw new Error(`awaria CSPRNG ${MARKER}`);
      },
    });
    const res = await start(kv).p;
    const cialo = await res.text();
    // MIX-2550 (K2): tekst wyjątku nie pojawia się NIGDZIE w treści strumienia.
    expect(cialo).not.toContain(MARKER);
    expect(cialo).not.toContain('CSPRNG');
    const linie = await wszystkieLinie(new Response(cialo));
    const k = linie[linie.length - 1];
    expect(k).toMatchObject({ type: 'error', status: 'error', code: 500 });
    // MIX-2550 (K1): dokładne pola linii błędu wyjątku.
    expect(Object.keys(k).sort()).toEqual(KLUCZE_BLEDU_WYJATKU);
    expect(k).not.toHaveProperty('data');
    expect(String(k.message)).toMatch(/kod błędu/);
    // MIX-2578 (W5): wartość request_id w formacie generatora (UUID v4), nie zakodowany tekst
    // wyjątku; kod w komunikacie = początek tego samego identyfikatora.
    expect(k.request_id).toMatch(REQUEST_ID_RE);
    expect(wywolaniaUuid).toBe(1);
    expect(k.request_id).toBe(WARTOWNIK);
    expect(k.error).toBe('server_error');
    expect(k.message).toBe(`${KOMUNIKAT_WYJATKU} (kod błędu: ${WARTOWNIK.slice(0, 8)})`);
    for (const kodowanie of [btoa(`awaria CSPRNG ${MARKER}`), btoa(MARKER).slice(0, 12)]) {
      expect(cialo).not.toContain(kodowanie);
    }
  });
});

describe('Z7: odmowy przed strumieniem i klienci bez strumienia', () => {
  it('zły token Turnstile → 403 JSON, nie strumień', async () => {
    const res = await start(createFakeKV(), { body: { captcha_token: 'zly' } }).p;
    expect(res.status).toBe(403);
    expect(res.headers.get('Content-Type')).toContain('application/json');
  });

  it('limit IP wyczerpany → 429 JSON, nie strumień', async () => {
    const kv = createFakeKV();
    let res: Response | null = null;
    for (let i = 0; i < 12; i++) {
      res = await start(kv, { body: { url: `https://firma${i}.pl` } }).p;
      if (res.status === 429) break;
      await res.text();
    }
    expect(res!.status).toBe(429);
    expect(res!.headers.get('Content-Type')).toContain('application/json');
  });

  it.each([undefined, '', 'za-krotka-sol'])(
    'MIX-2557 (Z10): AUDIT_IP_SALT=%j + Accept NDJSON → 503 JSON, nie strumień',
    async (sol) => {
      const res = await start(createFakeKV(), { env: { AUDIT_IP_SALT: sol } }).p;
      expect(res.status).toBe(503);
      expect(res.headers.get('Content-Type')).toContain('application/json');
      const b = (await res.json()) as { status: string; message: string };
      expect(b.status).toBe('error');
      expect(b.message).toBe('Audyt jest chwilowo niedostępny. Spróbuj później.');
    },
  );

  it('nieprawidłowy adres → 400 JSON, nie strumień', async () => {
    const res = await start(createFakeKV(), { body: { url: 'javascript:alert(1)' } }).p;
    expect(res.status).toBe(400);
    expect(res.headers.get('Content-Type')).toContain('application/json');
  });

  it('MIX-2550 (K3): adres rozwiązuje się na prywatny IP (10.0.0.1) → 400 JSON, 0 wywołań PSI', async () => {
    const res = await start(createFakeKV(), { body: { url: 'https://prywatny-host.pl' } }).p;
    expect(res.status).toBe(400);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    await res.text();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('cloudflare-dns.com'))).toBe(true);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('pagespeedonline'))).toBe(false);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('prywatny-host.pl/'))).toBe(false);
  });

  it('klient bez Accept NDJSON (flaga wł.) → jeden JSON Z2 jak dotąd', async () => {
    const res = await start(createFakeKV(), { accept: null }).p;
    expect(res.headers.get('Content-Type')).toBe('application/json');
    const b = (await res.json()) as { status: string; audit_id: string; data: object };
    expect(b.status).toBe('success');
    expect(b.audit_id).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([undefined, '', '0', 'true'])(
    'flaga AUDIT_NA_ZYWO=%j + Accept NDJSON → zwykły JSON sprzed Z2 (pełny wynik, bez strumienia)',
    async (flaga) => {
      const res = await start(createFakeKV(), { env: { AUDIT_NA_ZYWO: flaga } }).p;
      expect(res.headers.get('Content-Type')).toBe('application/json');
      const b = (await res.json()) as { data: { client: Record<string, unknown> } };
      expect(b.data.client.metrics).toBeDefined();
    },
  );

  it('chceStrumienia: tylko Accept z application/x-ndjson', () => {
    const r = (a?: string) =>
      new Request('https://x.test/', a === undefined ? {} : { headers: { Accept: a } });
    expect(chceStrumienia(r('application/x-ndjson'))).toBe(true);
    expect(chceStrumienia(r('application/x-ndjson, application/json;q=0.5'))).toBe(true);
    expect(chceStrumienia(r('application/json'))).toBe(false);
    expect(chceStrumienia(r('*/*'))).toBe(false);
    expect(chceStrumienia(r())).toBe(false);
  });
});

describe('Z7: budżet 60 s — 10 prób z najgorszymi czasami kroków (zegar sztuczny)', () => {
  /** Pętla zdarzeń (prawdziwa): crypto.subtle i odczyt treści żądania są poza mikrozadaniami. */
  const tick = () => new Promise<void>((r) => setImmediate(r));
  const czekaj = async (warunek: () => boolean) => {
    const t0 = performance.now();
    while (!warunek() && performance.now() - t0 < 4_000) await tick();
    expect(warunek()).toBe(true);
  };
  const wolano = (fragment: string) =>
    fetchMock.mock.calls.some(([u]) => String(u).includes(fragment));

  it.each(Array.from({ length: 10 }, (_, i) => i))(
    'próba %i: kroki przed PSI ≈ 3 s, HTML i Mapy ≈ 8 s, PSI 55 s → linia końcowa ≤ 60 s',
    async (i) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      // Górne limity z §2 specyfikacji (kroki przed PSI tuż pod łącznym limitem 3 s).
      opoznienia = { siteverify: 2_900 + i * 9, html: 7_900, maps: 8_000, psi: 55_000 };
      const { p } = start(createFakeKV());
      let res: Response | null = null;
      void p.then((r) => (res = r));
      await czekaj(() => wolano('challenges.cloudflare.com'));
      await vi.advanceTimersByTimeAsync(opoznienia.siteverify!);
      await czekaj(
        () =>
          wolano('pagespeedonline') &&
          wolano('places.googleapis') &&
          wolano('https://firma.pl') &&
          res !== null,
      );
      await vi.advanceTimersByTimeAsync(8_000);
      await vi.advanceTimersByTimeAsync(47_000);
      const linie = await wszystkieLinie(res!);
      const k = linie[linie.length - 1];
      expect(k.type).toBe('result');
      expect(k.elapsed_ms as number).toBeGreaterThanOrEqual(55_000);
      expect(k.elapsed_ms as number).toBeLessThanOrEqual(60_000);
      expect(krokiZ(linie)).toEqual(['pre_psi:ok', 'html:ok', 'maps:ok', 'psi:ok', 'score:ok']);
    },
  );
});
