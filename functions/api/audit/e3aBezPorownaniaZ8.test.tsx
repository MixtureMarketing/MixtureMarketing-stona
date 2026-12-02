import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AuditOgolny } from '@/services/auditService';
import AuditWynikOgolny from '@/components/features/audit/AuditWynikOgolny';
import { onRequestPost } from './run_audit';
import { KLUCZ_WYNIKU_MM, ZASADA_POROWNANIA } from './_wynikMm';
import { safeHttpUrl } from '../_shared/security';
import { auditCacheKey } from '../_shared/auditCache';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

/**
 * MIX-2514 (decyzja właściciela MIX-2509 11C, P6 = C): E3a bez porównania z naszą stroną.
 * Od końca do końca: świeży wpis naszego wyniku w KV, flaga audytu na żywo włączona (jak na
 * Preview) → odpowiedź `run_audit` bez pola naszego wyniku, zero odczytów klucza w KV, a E3a
 * renderowany z TEJ odpowiedzi nie ma sekcji porównania, liczby ani daty naszego pomiaru.
 */
const URL_TESTU = 'https://firma.pl';
const WYNIK_ODWIEDZAJACEGO = {
  client: {
    url: 'https://firma.pl/',
    generated_at: '2026-11-30T10:15:00.000Z',
    total_score: 77,
    metrics: { speed_score: 66 },
  },
};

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

async function audytZeSwiezymWpisem() {
  const kv = createFakeKV();
  kv.store.set(
    KLUCZ_WYNIKU_MM,
    JSON.stringify({
      wersja: 1,
      zmierzono: new Date(Date.now() - 3_600_000).toISOString(),
      total_score: 93,
      kategorie: { szybkosc: 91, dostepnosc: 80, seo: 100, bezpieczenstwo: 86 },
    }),
  );
  kv.store.set(
    await auditCacheKey(safeHttpUrl(URL_TESTU) as string),
    JSON.stringify(WYNIK_ODWIEDZAJACEGO),
  );
  const odczyty: string[] = [];
  const { get } = kv;
  kv.get = async (k: string, t?: 'json' | 'text') => {
    odczyty.push(k);
    return get(k, t);
  };
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      AUDIT_NA_ZYWO: '1',
      // Uwaga weryfikatora r1 (V3): zmienna zasady w env nie zmienia C ze stałej.
      ZASADA_POROWNANIA: 'A',
    },
    body: { url: URL_TESTU, captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (onRequestPost as unknown as (c: never) => Promise<Response>)(ctx as never);
  await Promise.all(ctx._waitUntil);
  const tekst = await res.text();
  return { res, tekst, odczyty };
}

describe('E3a przy zasadzie C (MIX-2514): bez porównania z mixturemarketing.pl', () => {
  it('świeży wpis w KV: API bez naszego wyniku, zero odczytów KV, DOM bez porównania', async () => {
    expect(ZASADA_POROWNANIA).toBe('C');
    const { res, tekst, odczyty } = await audytZeSwiezymWpisem();
    expect(res.status).toBe(200);
    const cialo = JSON.parse(tekst) as { status: string; data: AuditOgolny };
    expect(cialo.status).toBe('success');
    expect(Object.keys(cialo.data)).toEqual(['client']);
    expect(tekst).not.toMatch(/"mm"|zmierzono|nieaktualny|"total_score":93/);
    expect(odczyty.filter((k) => k === KLUCZ_WYNIKU_MM)).toHaveLength(0);

    render(
      <AuditWynikOgolny
        ogolny={cialo.data}
        email=""
        setEmail={() => {}}
        telefon=""
        setTelefon={() => {}}
        zgoda={false}
        setZgoda={() => {}}
        onSubmit={(e) => e.preventDefault()}
        wysylanie={false}
        blad={null}
      />,
    );
    expect(screen.getByTestId('wynik-ogolny').textContent).toBe('77');
    expect(screen.queryByTestId('wynik-mm')).toBeNull();
    expect(screen.queryByTestId('wynik-mm-liczba')).toBeNull();
    expect(screen.queryByTestId('wynik-mm-data')).toBeNull();
    expect(screen.queryByTestId('wynik-t7')).toBeNull();
    expect(screen.queryByText(/mixturemarketing\.pl/)).toBeNull();
    expect(screen.queryByText(/Nasza strona/)).toBeNull();
  });
});
