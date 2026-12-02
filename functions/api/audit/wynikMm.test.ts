// MIX-2448 (Z8, spec MIX-1315 E3a): wynik mixturemarketing.pl z dobowego pomiaru. Tu: wpis w KV
// (kształt, granica aktualności 26 h), zasada porównania A/B/C, kategorie (Bezpieczeństwo z 7
// nagłówków) i odczyt w run_audit (flaga AUDIT_NA_ZYWO). Zapis cronem: workers/wynik-mm.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  KLUCZ_WYNIKU_MM,
  LIMIT_AKTUALNOSCI_MS,
  TTL_WYNIKU_MM_S,
  ZASADA_POROWNANIA,
  czytajWynikMm,
  interpretujWpis,
  porownanieWlaczone,
  wynikMmDlaOdpowiedzi,
  zastosujZasade,
  zbudujWpis,
  type WynikMm,
} from './_wynikMm';
import { kategorieAudytu, wynikBezpieczenstwa } from './_pomiar';
import { POZYCJE_NAGLOWKOW } from './_naglowkiBezpieczenstwa';
import { onRequestPost } from './run_audit';
import { safeHttpUrl } from '../_shared/security';
import { auditCacheKey } from '../_shared/auditCache';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

const GODZINA = 3_600_000;
// Atrapa KV z tests/helpers nie ma pełnego typu KVNamespace (tsc dla funkcji sprawdza te testy ręcznie).
const jakoKv = (kv: unknown) => kv as unknown as KVNamespace;
const TERAZ = new Date('2026-11-30T12:00:00.000Z');
const KAT = { szybkosc: 91, dostepnosc: 80, seo: 100, bezpieczenstwo: 86 };
const wpisZ = (wiekMs: number, nad: Record<string, unknown> = {}) => ({
  wersja: 1,
  zmierzono: new Date(TERAZ.getTime() - wiekMs).toISOString(),
  total_score: 88,
  kategorie: KAT,
  ...nad,
});

describe('_wynikMm — wpis w KV i granica aktualności', () => {
  it('stałe: klucz, limit 26 h, TTL wpisu nie krótszy niż 7 dni', () => {
    expect(KLUCZ_WYNIKU_MM).toBe('audyt:wynik-mm:v1');
    expect(LIMIT_AKTUALNOSCI_MS).toBe(26 * GODZINA);
    expect(TTL_WYNIKU_MM_S).toBeGreaterThanOrEqual(7 * 86_400);
  });

  it('zbudujWpis: wersja, data ISO, wynik ogólny i 4 kategorie', () => {
    expect(zbudujWpis(88, KAT, TERAZ)).toEqual({
      wersja: 1,
      zmierzono: '2026-11-30T12:00:00.000Z',
      total_score: 88,
      kategorie: KAT,
    });
  });

  it.each([
    ['brak kategorii', 88, null],
    ['wynik ogólny NaN', Number.NaN, KAT],
    ['wynik ogólny > 100', 101, KAT],
    ['wynik ogólny ujemny', -1, KAT],
    ['wynik ogólny tekstem', '88', KAT],
    ['kategoria > 100', 88, { ...KAT, seo: 120 }],
    ['kategoria NaN', 88, { ...KAT, szybkosc: Number.NaN }],
  ])('(−) zbudujWpis odmawia: %s (nie zmyśla liczb)', (_n, ogolny, kat) => {
    expect(zbudujWpis(ogolny, kat as never, TERAZ)).toBeNull();
  });

  it('(−) zbudujWpis odmawia nieczytelnej daty', () => {
    expect(zbudujWpis(88, KAT, new Date('nie-data'))).toBeNull();
  });

  // m1: limit 26 h zmieniony (np. 24 h lub 48 h) musi czerwienić jedną z tych dwóch stron.
  it('granica 26 h: 25 h 59 min i DOKŁADNIE 26 h = aktualny; 26 h + 1 ms = nieaktualny', () => {
    expect(interpretujWpis(wpisZ(26 * GODZINA - 60_000), TERAZ)?.nieaktualny).toBe(false);
    expect(interpretujWpis(wpisZ(26 * GODZINA), TERAZ)?.nieaktualny).toBe(false);
    expect(interpretujWpis(wpisZ(26 * GODZINA + 1), TERAZ)?.nieaktualny).toBe(true);
  });

  it('limit 26 h ma dwie strony: 25 h aktualny (nie 24 h), 27 h i 47 h nieaktualny (nie 48 h)', () => {
    expect(interpretujWpis(wpisZ(25 * GODZINA), TERAZ)?.nieaktualny).toBe(false);
    expect(interpretujWpis(wpisZ(27 * GODZINA), TERAZ)?.nieaktualny).toBe(true);
    expect(interpretujWpis(wpisZ(47 * GODZINA), TERAZ)?.nieaktualny).toBe(true);
  });

  it('wynik zawiera datę pomiaru (ISO) i liczby z wpisu', () => {
    const w = interpretujWpis(wpisZ(2 * GODZINA), TERAZ);
    expect(w).toEqual({
      total_score: 88,
      kategorie: KAT,
      zmierzono: '2026-11-30T10:00:00.000Z',
      nieaktualny: false,
    });
  });

  it.each([
    ['null', null],
    ['tekst', 'abc'],
    ['zła wersja', wpisZ(GODZINA, { wersja: 2 })],
    ['brak daty', wpisZ(GODZINA, { zmierzono: undefined })],
    ['data nieczytelna', wpisZ(GODZINA, { zmierzono: 'wczoraj' })],
    ['data z przyszłości (+1 h)', wpisZ(-GODZINA)],
    ['wynik ogólny tekstem', wpisZ(GODZINA, { total_score: '88' })],
    ['wynik ogólny null', wpisZ(GODZINA, { total_score: null })],
    ['brak kategorii', wpisZ(GODZINA, { kategorie: undefined })],
    ['kategoria poza 0–100', wpisZ(GODZINA, { kategorie: { ...KAT, seo: 500 } })],
    ['kategorii brakuje', wpisZ(GODZINA, { kategorie: { szybkosc: 1, dostepnosc: 1, seo: 1 } })],
  ])('(−) zepsuty wpis → brak porównania: %s', (_n, v) => {
    expect(interpretujWpis(v, TERAZ)).toBeNull();
  });

  it('tolerancja zegara: wpis z przyszłości o 1 min jest jeszcze aktualny', () => {
    expect(interpretujWpis(wpisZ(-60_000), TERAZ)?.nieaktualny).toBe(false);
  });

  it('czytajWynikMm: brak wpisu, zepsuty JSON, błąd KV, brak KV → null, bez wyjątku', async () => {
    expect(await czytajWynikMm(jakoKv(createFakeKV()), TERAZ)).toBeNull();
    const zepsuty = createFakeKV();
    zepsuty.store.set(KLUCZ_WYNIKU_MM, '{nie-json');
    expect(await czytajWynikMm(jakoKv(zepsuty), TERAZ)).toBeNull();
    expect(await czytajWynikMm(jakoKv(createFakeKV({ failReads: true })), TERAZ)).toBeNull();
    expect(await czytajWynikMm(undefined, TERAZ)).toBeNull();
  });

  it('czytajWynikMm: poprawny wpis z KV', async () => {
    const kv = createFakeKV();
    kv.store.set(KLUCZ_WYNIKU_MM, JSON.stringify(wpisZ(3 * GODZINA)));
    expect((await czytajWynikMm(jakoKv(kv), TERAZ))?.zmierzono).toBe('2026-11-30T09:00:00.000Z');
  });
});

describe('_wynikMm — zasada porównania A/B/C (P6)', () => {
  const swiezy: WynikMm = { total_score: 88, kategorie: KAT, zmierzono: 'x', nieaktualny: false };
  const stary: WynikMm = { ...swiezy, nieaktualny: true };

  it('obowiązuje C (decyzja MIX-2509 11C, MIX-2514): porównanie wyłączone', () => {
    expect(ZASADA_POROWNANIA).toBe('C');
    expect(porownanieWlaczone(ZASADA_POROWNANIA)).toBe(false);
    expect(porownanieWlaczone('A')).toBe(true);
    expect(porownanieWlaczone('B')).toBe(true);
    expect(porownanieWlaczone('X' as never)).toBe(false);
  });

  it('A: pokazuje zawsze, także nieaktualny (z oznaczeniem) i gdy odwiedzający jest lepszy', () => {
    expect(zastosujZasade('A', swiezy, 99)).toBe(swiezy);
    expect(zastosujZasade('A', stary, 99)).toBe(stary);
    expect(zastosujZasade('A', stary, null)).toBe(stary);
    expect(zastosujZasade('A', null, 50)).toBeNull();
  });

  it('B: pokazuje tylko, gdy nasz wynik ≥ wyniku odwiedzającego (remis pokazany)', () => {
    expect(zastosujZasade('B', swiezy, 87)).toBe(swiezy);
    expect(zastosujZasade('B', swiezy, 88)).toBe(swiezy);
    expect(zastosujZasade('B', swiezy, 89)).toBeNull();
    expect(zastosujZasade('B', swiezy, null)).toBeNull();
    expect(zastosujZasade('B', swiezy, Number.NaN)).toBeNull();
    expect(zastosujZasade('B', null, 10)).toBeNull();
    expect(zastosujZasade('B', stary, 10)).toBe(stary);
  });

  it('C: nie pokazuje nigdy (świeży, nieaktualny, nasz lepszy, brak liczby odwiedzającego)', () => {
    expect(zastosujZasade('C', swiezy, 0)).toBeNull();
    expect(zastosujZasade('C', swiezy, 88)).toBeNull();
    expect(zastosujZasade('C', stary, 10)).toBeNull();
    expect(zastosujZasade('C', swiezy, null)).toBeNull();
  });

  it('wynikMmDlaOdpowiedzi: A czyta wpis z KV i go pokazuje (przełącznik działa)', async () => {
    const kv = createFakeKV();
    kv.store.set(KLUCZ_WYNIKU_MM, JSON.stringify(wpisZ(GODZINA)));
    const odczyty: string[] = [];
    const { get } = kv;
    kv.get = async (k: string, t?: 'json' | 'text') => {
      odczyty.push(k);
      return get(k, t);
    };
    const mm = await wynikMmDlaOdpowiedzi('A', jakoKv(kv), 99, TERAZ);
    expect(mm?.total_score).toBe(88);
    expect(mm?.nieaktualny).toBe(false);
    expect(odczyty).toEqual([KLUCZ_WYNIKU_MM]);
  });

  it('wynikMmDlaOdpowiedzi: C = null i ZERO odczytów KV mimo świeżego wpisu', async () => {
    const kv = createFakeKV();
    kv.store.set(KLUCZ_WYNIKU_MM, JSON.stringify(wpisZ(GODZINA)));
    const odczyty: string[] = [];
    const { get } = kv;
    kv.get = async (k: string, t?: 'json' | 'text') => {
      odczyty.push(k);
      return get(k, t);
    };
    expect(await wynikMmDlaOdpowiedzi('C', jakoKv(kv), 10, TERAZ)).toBeNull();
    expect(odczyty).toEqual([]);
  });

  it('(−) nieznana zasada = ukryj (fail-closed)', () => {
    expect(zastosujZasade('X' as never, swiezy, 10)).toBeNull();
  });
});

describe('_pomiar — Bezpieczeństwo z 7 nagłówków i 4 kategorie', () => {
  const wszystkie = (stan: string) =>
    Object.fromEntries(POZYCJE_NAGLOWKOW.map((p) => [p, stan])) as never;

  it('liczba „ok” z 7 → 0–100 (zaokrąglone), jedna funkcja', () => {
    expect(wynikBezpieczenstwa(wszystkie('ok'))).toBe(100);
    expect(wynikBezpieczenstwa(wszystkie('brak'))).toBe(0);
    expect(wynikBezpieczenstwa({ ...(wszystkie('ok') as object), hsts: 'brak' } as never)).toBe(86);
    const trzy = Object.fromEntries(
      POZYCJE_NAGLOWKOW.map((p, i) => [p, i < 3 ? 'ok' : 'zly']),
    ) as never;
    expect(wynikBezpieczenstwa(trzy)).toBe(43);
    // `nie_zmierzono` nie jest „ok”
    const bezProby = { ...(wszystkie('ok') as object), przekierowanie_https: 'nie_zmierzono' };
    expect(wynikBezpieczenstwa(bezProby as never)).toBe(86);
  });

  it('(−) brak oceny nagłówków = null, nie 0', () => {
    expect(wynikBezpieczenstwa(null)).toBeNull();
    expect(wynikBezpieczenstwa(undefined)).toBeNull();
  });

  const PSI = {
    lighthouseResult: {
      categories: {
        performance: { score: 0.91 },
        accessibility: { score: 0.8 },
        seo: { score: 1 },
      },
    },
  };

  it('kategorie: Szybkość, Dostępność, SEO z PSI, Bezpieczeństwo z nagłówków', () => {
    expect(kategorieAudytu(PSI, wszystkie('ok'))).toEqual({
      szybkosc: 91,
      dostepnosc: 80,
      seo: 100,
      bezpieczenstwo: 100,
    });
  });

  it.each([
    ['brak performance', { performance: undefined }],
    ['brak accessibility', { accessibility: undefined }],
    ['brak seo', { seo: undefined }],
    ['score null', { seo: { score: null } }],
    ['score > 1', { seo: { score: 4 } }],
  ])('(−) brak jednej liczby PSI (%s) = null, nie 0', (_n, zmiana) => {
    const psi = {
      lighthouseResult: { categories: { ...PSI.lighthouseResult.categories, ...zmiana } },
    };
    expect(kategorieAudytu(psi, wszystkie('ok'))).toBeNull();
  });

  it('(−) brak nagłówków albo brak lighthouseResult = null', () => {
    expect(kategorieAudytu(PSI, null)).toBeNull();
    expect(kategorieAudytu({}, wszystkie('ok'))).toBeNull();
    expect(kategorieAudytu(null, wszystkie('ok'))).toBeNull();
  });
});

// ---- run_audit: odczyt wpisu i flaga ----
type KV = ReturnType<typeof createFakeKV>;
const URL_TESTU = 'https://firma.pl';
const WYNIK_ODWIEDZAJACEGO = {
  client: {
    url: 'https://firma.pl/',
    generated_at: '2026-11-30T10:15:00.000Z',
    total_score: 77,
    metrics: { speed_score: 66 },
  },
};

async function wywolaj(kv: KV, flagi: Record<string, unknown> = {}) {
  // Trafienie w cache wyniku: nie potrzeba PSI, DNS ani scrape; Turnstile z atrapy.
  kv.store.set(
    await auditCacheKey(safeHttpUrl(URL_TESTU) as string),
    JSON.stringify(WYNIK_ODWIEDZAJACEGO),
  );
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      ...flagi,
    },
    body: { url: URL_TESTU, captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as (c: never) => Promise<Response>)(ctx as never);
  await Promise.all(ctx._waitUntil);
  const tekst = await res.text();
  return { res, tekst, cialo: JSON.parse(tekst) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describe('run_audit — nasz wynik (data.mm) przy fladze AUDIT_NA_ZYWO=1 (MIX-2448, zasada C: MIX-2514)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes('challenges.cloudflare.com')) {
          const token = new URLSearchParams(String(init?.body)).get('response');
          return new Response(
            JSON.stringify({
              success: token === 'good',
              hostname: 'mixturemarketing.pl',
              action: 'audit_run',
            }),
          );
        }
        throw new Error(`nieoczekiwane żądanie: ${String(url)}`);
      }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const FLAGA = { AUDIT_NA_ZYWO: '1' };
  const wpisTeraz = (wiekMs: number) => {
    const kv = createFakeKV();
    kv.store.set(
      KLUCZ_WYNIKU_MM,
      JSON.stringify({
        wersja: 1,
        zmierzono: new Date(Date.now() - wiekMs).toISOString(),
        total_score: 92,
        kategorie: KAT,
      }),
    );
    return kv;
  };

  const liczOdczyty = (kv: KV) => {
    const odczyty: string[] = [];
    const { get } = kv;
    kv.get = async (k: string, t?: 'json' | 'text') => {
      odczyty.push(k);
      return get(k, t);
    };
    return odczyty;
  };

  it('zasada C, świeży wpis (< 26 h): brak data.mm, zero odczytów klucza mm, wynik odwiedzającego bez zmian', async () => {
    const kv = wpisTeraz(3 * GODZINA);
    const odczyty = liczOdczyty(kv);
    const { res, cialo, tekst } = await wywolaj(kv, FLAGA);
    expect(res.status).toBe(200);
    expect(cialo.data.mm).toBeUndefined();
    expect(Object.keys(cialo.data)).toEqual(['client']);
    expect(cialo.data.client.total_score).toBe(77);
    expect(odczyty.filter((k) => k === KLUCZ_WYNIKU_MM)).toHaveLength(0);
    // żadnej liczby ani daty naszego pomiaru w całej odpowiedzi
    expect(tekst).not.toMatch(/"mm"|zmierzono|nieaktualny|"total_score":92/);
  });

  it('zasada C, wpis starszy niż 26 h: też brak mm i zero odczytów', async () => {
    const kv = wpisTeraz(27 * GODZINA);
    const odczyty = liczOdczyty(kv);
    const { cialo } = await wywolaj(kv, FLAGA);
    expect(cialo.data.mm).toBeUndefined();
    expect(odczyty).not.toContain(KLUCZ_WYNIKU_MM);
  });

  it('brak wpisu → brak mm, status 200 i wynik odwiedzającego bez zmian', async () => {
    const { res, cialo } = await wywolaj(createFakeKV(), FLAGA);
    expect(res.status).toBe(200);
    expect(cialo.data.mm).toBeUndefined();
    expect(Object.keys(cialo.data)).toEqual(['client']);
    expect(cialo.data.client.total_score).toBe(77);
  });

  it('zepsuty JSON w KV → brak mm, bez błędu', async () => {
    const kv = createFakeKV();
    kv.store.set(KLUCZ_WYNIKU_MM, '{nie-json');
    const { res, cialo } = await wywolaj(kv, FLAGA);
    expect(res.status).toBe(200);
    expect(cialo.data.mm).toBeUndefined();
  });

  it('błąd odczytu KV tylko dla klucza mm → brak mm, status 200', async () => {
    const kv = wpisTeraz(GODZINA);
    const { get } = kv;
    kv.get = async (k: string, t?: 'json' | 'text') => {
      if (k === KLUCZ_WYNIKU_MM) throw new Error('KV GET failed');
      return get(k, t);
    };
    const { res, cialo } = await wywolaj(kv, FLAGA);
    expect(res.status).toBe(200);
    expect(cialo.data.mm).toBeUndefined();
    expect(cialo.data.client.total_score).toBe(77);
  });

  it('flaga wyłączona: brak odczytu klucza mm, brak mm i odpowiedź bajt w bajt jak bez wpisu', async () => {
    const zWpisem = wpisTeraz(GODZINA);
    const odczyty: string[] = [];
    const { get } = zWpisem;
    zWpisem.get = async (k: string, t?: 'json' | 'text') => {
      odczyty.push(k);
      return get(k, t);
    };
    const a = await wywolaj(zWpisem, {});
    const b = await wywolaj(createFakeKV(), {});
    expect(odczyty).not.toContain(KLUCZ_WYNIKU_MM);
    expect(a.cialo.data.mm).toBeUndefined();
    expect(a.tekst).toBe(b.tekst);
    // inna wartość flagi niż dokładnie „1” też = wyłączona
    const c = await wywolaj(wpisTeraz(GODZINA), { AUDIT_NA_ZYWO: 'true' });
    expect(c.cialo.data.mm).toBeUndefined();
  });
});
