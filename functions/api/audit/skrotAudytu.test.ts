import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  KODY_PROBLEMOW,
  MAX_BAJTOW_WYNIKU,
  czytajSkrotAudytu,
  kluczCacheAudytu,
  linieSkrotu,
  normalizujSkrot,
  skrotZWyniku,
} from './_skrotAudytu';
import { opisZadania, type LeadRow } from '../_linear';
import { getErrorDetails } from '../../../data/auditErrors';
import { sha256Hex } from '../_shared/security';

/** Wynik w kształcie z run_audit (calculateScore), z tekstami strony, które NIE mogą przejść dalej. */
function wynikAudytu(over: Record<string, unknown> = {}) {
  return {
    client: {
      url: 'https://firma.pl/',
      generated_at: '2026-11-25T17:00:00.000Z',
      total_score: 80,
      metrics: {
        lcp_value: 1.52,
        cls_value: 0.0123,
        speed_score: 100,
        scores: { performance: 100, accessibility: 96, seo: 100, best_practices: 100 },
        opportunities: [{ id: 'x', title: 'TYTUL_OKAZJI', savings: 10 }],
      },
      tech: { gtm: false, pixel: false, analytics: false, ssl: true, cms: ['WordPress'] },
      seo: { title: 'TYTUL_STRONY', h1: 'NAGLOWEK_H1', description: 'OPIS_STRONY', local: null },
      content: {
        images_count: 1,
        images_no_alt: 0,
        h1_count: 1,
        h2_count: 0,
        h3_count: 0,
        text_ratio: 10,
        word_count: 100,
        details: { images_missing_alt: [], headings: [{ tag: 'h1', text: 'NAGLOWEK_H1' }] },
      },
      social: {},
      reputation: { rating: 0, reviews_count: 0, score: 0 },
      audit_results: { NO_PIXEL: true, NO_ANALYTICS: true },
      screenshot: 'data:image/jpeg;base64,ZRZUT',
      ...over,
    },
  };
}

const SKROT = {
  wyniki: { wydajnosc: 100, seo: 100, dostepnosc: 96, dobre_praktyki: 100 },
  lcp_s: 1.5,
  cls: 0.012,
  ssl: true,
  ga4: false,
  gtm: false,
  piksel_meta: false,
  problemy: ['NO_PIXEL', 'NO_ANALYTICS'],
};

function strumien(tekst: string, kawalek = 1000): ReadableStream<Uint8Array> {
  const b = new TextEncoder().encode(tekst);
  let o = 0;
  return new ReadableStream({
    pull(c) {
      if (o >= b.length) return c.close();
      c.enqueue(b.subarray(o, o + kawalek));
      o += kawalek;
    },
  });
}

/** KV zwracające strumień (jak Workers KV przy `type: 'stream'`). */
function kvStrumien(wpisy: Record<string, string>) {
  const zapytania: Array<{ k: string; typ: unknown }> = [];
  return {
    zapytania,
    get: async (k: string, opcje?: unknown) => {
      zapytania.push({ k, typ: (opcje as { type?: string } | undefined)?.type });
      return k in wpisy ? strumien(wpisy[k]) : null;
    },
  } as unknown as KVNamespace & { zapytania: typeof zapytania };
}

afterEach(() => vi.restoreAllMocks());

describe('kluczCacheAudytu', () => {
  it('v9_live_ + pełny SHA-256 znormalizowanego URL (jak w run_audit, MIX-2200)', async () => {
    expect(await kluczCacheAudytu('https://firma.pl/')).toBe(
      `v9_live_${await sha256Hex('https://firma.pl/')}`,
    );
  });
});

describe('skrotZWyniku', () => {
  it('pełny wynik → tylko liczby, wartości logiczne i kody', () => {
    const s = skrotZWyniku(wynikAudytu());
    expect(s).toEqual(SKROT);
    const json = JSON.stringify(s);
    for (const t of ['TYTUL', 'NAGLOWEK', 'OPIS_STRONY', 'ZRZUT', 'WordPress', 'firma.pl'])
      expect(json).not.toContain(t);
  });

  it('wynik częściowy, zły kształt, brak client → null', () => {
    expect(skrotZWyniku(wynikAudytu({ partial: true }))).toBeNull();
    for (const x of [null, 5, 'x', [], {}, { client: null }, { client: [] }, { client: 'x' }])
      expect(skrotZWyniku(x)).toBeNull();
  });

  it('schema_org mierzone → ✅/❌; niemierzone → ?', () => {
    const t = { gtm: true, pixel: true, analytics: true, ssl: true, schema_org: true };
    expect(skrotZWyniku(wynikAudytu({ tech: t }))?.schema_org).toBe(true);
    expect(linieSkrotu(SKROT)[3]).toContain('schema.org ?');
  });
});

describe('normalizujSkrot (K5b: wartości z KV/D1 bez zaufania)', () => {
  it('wartości spoza zakresu i nie-liczby są pomijane', () => {
    const s = normalizujSkrot({
      wyniki: { wydajnosc: 101, seo: -1, dostepnosc: '96', dobre_praktyki: Number.NaN },
      lcp_s: Infinity,
      cls: 11,
      ssl: 'true',
      ga4: 1,
      gtm: true,
      problemy: [],
    });
    expect(s).toEqual({ wyniki: {}, gtm: true, problemy: [] });
  });

  it('granice zakresów: 0 i 100 przyjęte; 99.6 → 100 (zaokrąglenie), 100.4 odrzucone', () => {
    expect(
      normalizujSkrot({
        wyniki: { wydajnosc: 0, seo: 100, dostepnosc: 99.6, dobre_praktyki: 100.4 },
      }),
    ).toEqual({ wyniki: { wydajnosc: 0, seo: 100, dostepnosc: 100 }, problemy: [] });
    expect(normalizujSkrot({ lcp_s: 120, cls: 10 })).toMatchObject({ lcp_s: 120, cls: 10 });
    expect(normalizujSkrot({ lcp_s: 120.1, cls: 10.1 })).toBeNull();
  });

  it('nieznane kody i markdown/HTML w kodach odrzucone; znane w stałej kolejności, bez powtórzeń', () => {
    const s = normalizujSkrot({
      problemy: [
        'NO_ANALYTICS',
        '**[klik](https://zly.pl)**',
        '<img src=x onerror=alert(1)>',
        'NO_PIXEL',
        'NO_PIXEL',
        'NIEZNANY',
        { NO_SSL: true },
      ],
    });
    expect(s?.problemy).toEqual(['NO_PIXEL', 'NO_ANALYTICS']);
  });

  it('nic do pokazania → null; nie-obiekt → null', () => {
    for (const x of [null, undefined, 1, 'a', [], {}, { wyniki: 'x', problemy: 'NO_SSL' }])
      expect(normalizujSkrot(x)).toBeNull();
  });

  it('linieSkrotu: wstrzyknięty markdown w polach nie trafia do opisu', () => {
    const l = linieSkrotu({
      wyniki: { wydajnosc: '[x](https://zly.pl)', seo: 50 },
      lcp_s: '<b>1</b>',
      ssl: '**tak**',
      problemy: ['[a](b)', 'NO_SSL'],
    }).join('\n');
    expect(l).not.toMatch(/zly\.pl|<b>|\*\*tak|\[a\]/);
    expect(l).toContain('- SEO 50');
    expect(l).toContain('Problemy (1): Strona Niezabezpieczona');
  });
});

describe('linieSkrotu (K3: format opisu)', () => {
  it('format jak w przykładzie z karty', () => {
    expect(linieSkrotu(SKROT)).toEqual([
      '',
      '**Skrót audytu (pomiar serwera):**',
      '- Wydajność 100 · SEO 100 · Dostępność 96 · Dobre praktyki 100 · LCP 1,5 s',
      '- Wykryte: SSL ✅ GA4 ❌ GTM ❌ Piksel Meta ❌ schema.org ?',
      '- Problemy (2): Ślepota Facebooka; Brak Analityki',
    ]);
  });

  it('nazwy problemów z mapy raportu PDF (jedno źródło) dla każdego kodu', () => {
    const mapa = getErrorDetails(0, 0, 0);
    expect(KODY_PROBLEMOW).toEqual(Object.keys(mapa));
    for (const k of KODY_PROBLEMOW)
      expect(linieSkrotu({ problemy: [k] })).toContain(`- Problemy (1): ${mapa[k].title}`);
  });

  it('bez problemów → „brak”; zły skrót → brak linii', () => {
    expect(linieSkrotu({ ...SKROT, problemy: [] })).toContain('- Problemy (0): brak');
    expect(linieSkrotu(undefined)).toEqual([]);
    expect(linieSkrotu('Wydajność 100')).toEqual([]);
  });
});

describe('opisZadania z details.audyt (K1+K3)', () => {
  const r2 = 'audit/1764091070123_3f2a9c1e-8b7d-4e6a-9f01-2c3d4e5f6a7b.pdf';
  const lead: LeadRow = {
    id: 'lead-1',
    email: 'jan@firma.pl',
    company: 'Firma',
    website: 'https://firma.pl/',
    source: 'audit',
    source_url: 'https://firma.pl/',
    details: JSON.stringify({ score: 80, pdf_key: r2, audyt: SKROT }),
  };

  it('dokładny blok audytu: wynik, adres, PDF bez klucza, skrót', () => {
    const o = opisZadania(lead);
    expect(o.split('\n').slice(-9)).toEqual([
      '',
      '**Wynik audytu:** 80/100',
      '**Adres strony:** https://firma.pl/',
      '**Raport PDF:** zapisany (usuwany po 30 dniach)',
      '',
      '**Skrót audytu (pomiar serwera):**',
      '- Wydajność 100 · SEO 100 · Dostępność 96 · Dobre praktyki 100 · LCP 1,5 s',
      '- Wykryte: SSL ✅ GA4 ❌ GTM ❌ Piksel Meta ❌ schema.org ?',
      '- Problemy (2): Ślepota Facebooka; Brak Analityki',
    ]);
    for (const czesc of [r2, 'audit/', '1764091070123', '3f2a9c1e', 'Pozostałe pola', '"wyniki"'])
      expect(o).not.toContain(czesc);
  });

  it('skrót tylko dla source=audit', () => {
    expect(opisZadania({ ...lead, source: 'website' })).not.toContain('Skrót audytu');
  });
});

describe('czytajSkrotAudytu (K4/K5c: odczyt z KV nigdy nie rzuca)', () => {
  const URL = 'https://firma.pl/';

  it('wpis jest → skrót; czytany jako strumień tym samym kluczem co run_audit', async () => {
    const klucz = await kluczCacheAudytu(URL);
    const kv = kvStrumien({ [klucz]: JSON.stringify(wynikAudytu()) });
    expect(await czytajSkrotAudytu(kv, URL)).toEqual(SKROT);
    expect(kv.zapytania).toEqual([{ k: klucz, typ: 'stream' }]);
  });

  it('brak KV, brak wpisu, wpis innego adresu → null', async () => {
    expect(await czytajSkrotAudytu(undefined, URL)).toBeNull();
    const inny = await kluczCacheAudytu('https://inna.pl/');
    expect(
      await czytajSkrotAudytu(kvStrumien({ [inny]: JSON.stringify(wynikAudytu()) }), URL),
    ).toBeNull();
  });

  it('błąd KV → null, log tylko z nazwą błędu (bez treści, klucza i adresu)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const kv = {
      get: async () => {
        throw new TypeError('TAJNA_TRESC v8_live_abc https://firma.pl/');
      },
    } as unknown as KVNamespace;
    expect(await czytajSkrotAudytu(kv, URL)).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    const tekst = log.mock.calls.flat().join(' ');
    expect(tekst).toBe('[audit:skrot] odczyt KV: TypeError');
  });

  it('uszkodzony JSON → null, log z nazwą błędu', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const kv = kvStrumien({ [await kluczCacheAudytu(URL)]: '{"client": TAJNE' });
    expect(await czytajSkrotAudytu(kv, URL)).toBeNull();
    expect(log.mock.calls.flat().join(' ')).toBe('[audit:skrot] JSON: SyntaxError');
  });

  it('wynik częściowy w KV → null', async () => {
    const kv = kvStrumien({
      [await kluczCacheAudytu(URL)]: JSON.stringify(wynikAudytu({ partial: true })),
    });
    expect(await czytajSkrotAudytu(kv, URL)).toBeNull();
  });

  it('bardzo duży wpis → null bez wyjątku, czytanie przerwane po limicie', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const duzy = JSON.stringify(wynikAudytu({ screenshot: 'A'.repeat(4 * MAX_BAJTOW_WYNIKU) }));
    let odczytane = 0;
    let anulowane = false;
    const b = new TextEncoder().encode(duzy);
    const kv = {
      get: async () =>
        new ReadableStream<Uint8Array>({
          pull(c) {
            if (odczytane >= b.length) return c.close();
            c.enqueue(b.subarray(odczytane, odczytane + 65536));
            odczytane += 65536;
          },
          cancel() {
            anulowane = true;
          },
        }),
    } as unknown as KVNamespace;
    expect(await czytajSkrotAudytu(kv, URL)).toBeNull();
    expect(anulowane).toBe(true);
    expect(odczytane).toBeLessThan(b.length);
    // bliźniak: ten sam wynik pod limitem → skrót
    const maly = JSON.stringify(wynikAudytu());
    const kv2 = kvStrumien({ [await kluczCacheAudytu(URL)]: maly });
    expect(await czytajSkrotAudytu(kv2, URL, maly.length)).toEqual(SKROT);
    expect(await czytajSkrotAudytu(kv2, URL, maly.length - 1)).toBeNull();
  });

  it('KV zwracające tekst zamiast strumienia: limit też działa', async () => {
    const klucz = await kluczCacheAudytu(URL);
    const tekst = JSON.stringify(wynikAudytu());
    const kv = { get: async (k: string) => (k === klucz ? tekst : null) } as unknown as KVNamespace;
    expect(await czytajSkrotAudytu(kv, URL)).toEqual(SKROT);
    expect(await czytajSkrotAudytu(kv, URL, tekst.length - 1)).toBeNull();
  });
});
