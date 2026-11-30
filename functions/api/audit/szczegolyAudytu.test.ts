import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ID_AUDYTU_BAJTY,
  SZCZEGOLY_PREFIX,
  SZCZEGOLY_TTL_S,
  czytajSzczegoly,
  kluczSzczegolow,
  nowyIdAudytu,
  poprawnyIdAudytu,
  wynikOgolny,
  zapiszSzczegoly,
} from './_szczegolyAudytu';
import { AUDIT_CACHE_PREFIX } from '../_shared/auditCache';
import { createFakeKV } from '../../../tests/helpers/fakeD1';

afterEach(() => vi.restoreAllMocks());

describe('_szczegolyAudytu — identyfikator audytu (MIX-2447, m5)', () => {
  it('32 bajty (256 bitów ≥ 128) z crypto.getRandomValues, zapis hex 64 znaki', () => {
    expect(ID_AUDYTU_BAJTY).toBeGreaterThanOrEqual(16);
    expect(ID_AUDYTU_BAJTY).toBe(32);
    const spy = vi.spyOn(crypto, 'getRandomValues');
    const id = nowyIdAudytu();
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.calls[0][0] as Uint8Array).byteLength).toBe(32);
  });

  it('identyfikator to dokładnie bajty z CSPRNG (nie Math.random, nie czas, nie adres)', () => {
    const r = vi.spyOn(Math, 'random');
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(
      <T extends ArrayBufferView | null>(a: T) => {
        const b = a as unknown as Uint8Array;
        for (let i = 0; i < b.length; i += 1) b[i] = i;
        return a;
      },
    );
    expect(nowyIdAudytu()).toBe(
      Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join(''),
    );
    expect(r).not.toHaveBeenCalled();
  });

  it('1000 identyfikatorów bez powtórzeń, każdy w dokładnym kształcie', () => {
    const s = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      const id = nowyIdAudytu();
      expect(poprawnyIdAudytu(id)).toBe(true);
      s.add(id);
    }
    expect(s.size).toBe(1000);
  });

  it.each([
    ['za krótki (32 hex = 128 bitów, ale inny kształt)', 'a'.repeat(32)],
    ['63 znaki', 'a'.repeat(63)],
    ['65 znaków', 'a'.repeat(65)],
    ['wielkie litery', 'A'.repeat(64)],
    ['znak spoza hex', 'g'.repeat(64)],
    ['UUID', '123e4567-e89b-12d3-a456-426614174000'],
    ['ścieżka w kluczu KV', '../'.repeat(21) + 'a'],
    ['pusty', ''],
    ['liczba', 1234],
    ['null', null],
  ])('(−) poprawnyIdAudytu odrzuca: %s', (_n, v) => {
    expect(poprawnyIdAudytu(v)).toBe(false);
  });

  it('klucz KV szczegółów ma własny prefiks, inny niż cache wyniku', () => {
    expect(SZCZEGOLY_PREFIX).toBe('audyt:szczegoly:');
    expect(SZCZEGOLY_PREFIX.startsWith(AUDIT_CACHE_PREFIX)).toBe(false);
    expect(kluczSzczegolow('ab')).toBe('audyt:szczegoly:ab');
    expect(SZCZEGOLY_TTL_S).toBe(86_400);
  });
});

describe('_szczegolyAudytu — wynik ogólny (allowlista) i odczyt KV', () => {
  const PELNY = {
    client: {
      url: 'https://firma.pl/',
      generated_at: '2026-11-30T10:00:00.000Z',
      total_score: 70,
      partial: true,
      unavailable: ['scrape', 'cos_innego'],
      metrics: { speed_score: 50, scores: { seo: 90 }, opportunities: [{ id: 'x' }] },
      security_headers: { hsts: 'brak' },
      audit_results: { NO_PIXEL: true },
      nowe_pole_szczegolow: 'tajne',
    },
    competitor: { url: 'x', psi_score: 1 },
  };

  it('(−) tylko url, generated_at, total_score, partial, unavailable; nowe pola nie przechodzą', () => {
    expect(wynikOgolny(PELNY)).toEqual({
      client: {
        url: 'https://firma.pl/',
        generated_at: '2026-11-30T10:00:00.000Z',
        total_score: 70,
        partial: true,
        unavailable: ['scrape'],
      },
    });
  });

  it('zły kształt → total_score null, bez wyjątku', () => {
    expect(wynikOgolny(null)).toEqual({ client: { total_score: null } });
    expect(wynikOgolny({ client: { total_score: 'x' } })).toEqual({
      client: { total_score: null },
    });
  });

  it('zapis + odczyt; nieznany / zły kształt id / wpis bez client → null', async () => {
    const kv = createFakeKV();
    const id = nowyIdAudytu();
    expect(await zapiszSzczegoly(kv, id, PELNY)).toBe(true);
    expect(await czytajSzczegoly(kv, id)).toEqual(PELNY);
    expect(await czytajSzczegoly(kv, nowyIdAudytu())).toBeNull();
    expect(await czytajSzczegoly(kv, id.toUpperCase())).toBeNull();
    const id2 = nowyIdAudytu();
    kv.store.set(kluczSzczegolow(id2), JSON.stringify({ foo: 1 }));
    expect(await czytajSzczegoly(kv, id2)).toBeNull();
    expect(await czytajSzczegoly(createFakeKV({ failReads: true }), id)).toBeNull();
    expect(await czytajSzczegoly(undefined, id)).toBeNull();
  });
});
