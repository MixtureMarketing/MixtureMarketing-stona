// MIX-2424 K2: niepoprawny wpis w config/audytHostyWlasne.json = audyt 503 (fail-closed),
// 0 żądań i 0 KV, nie cichy pominięty wpis. Plik podmieniany przez vi.doMock (świeży moduł na
// każdy przypadek). Tylko neutralne hosty przykładowe (strażnik tests/archiwumCrm.test.ts).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

type Handler = (ctx: never) => Promise<Response>;
const PLIK = '../../../config/audytHostyWlasne.json';

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.doUnmock(PLIK);
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function zPlikiem(tresc: unknown) {
  vi.resetModules();
  vi.doMock(PLIK, () => ({ default: tresc }));
  const { onRequestPost } = await import('./run_audit');
  const { ownHostsFor } = await import('../_shared/publicUrl');
  return { onRequestPost: onRequestPost as unknown as Handler, ownHostsFor };
}

async function run(handler: Handler, envOver: Record<string, unknown> = {}) {
  const kv = createFakeKV();
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
      TURNSTILE_SECRET: 'secret',
      ...envOver,
    },
    body: { url: 'https://firma.pl/', captcha_token: 'good' },
    headers: { 'cf-connecting-ip': '9.9.9.9' },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await handler(ctx as never);
  await Promise.all(ctx._waitUntil);
  return { res, kv };
}

describe('MIX-2424 K2: zły plik config/audytHostyWlasne.json = 503, nie pominięcie', () => {
  it.each([
    ['gwiazdka wśród dobrych', { hosty: ['ok.example', '*.zly.example'] }, '"*.zly.example"'],
    ['schemat', { hosty: ['https://a.example'] }, '"https://a.example"'],
    ['port', { hosty: ['ok.example', 'b.example:443'] }, '"b.example:443"'],
    ['jedna etykieta', { hosty: ['localhost'] }, '"localhost"'],
    ['pusty wpis', { hosty: ['ok.example', ''] }, '""'],
    ['nie-tekst', { hosty: ['ok.example', 7] }, '7'],
    ['pusta tablica', { hosty: [] }, 'brak niepustej tablicy'],
    ['brak klucza hosty', { inne: ['a.example'] }, 'brak niepustej tablicy'],
    ['hosty jako tekst', { hosty: 'a.example' }, 'brak niepustej tablicy'],
  ])('%s → 503, 0 żądań, 0 KV (także z poprawną zmienną)', async (_n, tresc, fragment) => {
    const { onRequestPost, ownHostsFor } = await zPlikiem(tresc);
    const r = ownHostsFor(undefined);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain('config/audytHostyWlasne.json: ');
    expect(!r.ok && r.error).toContain(fragment);
    for (const env of [{}, { AUDYT_HOSTY_WLASNE_DOD: 'ok2.example' }]) {
      const { res, kv } = await run(onRequestPost, env);
      expect(res.status).toBe(503);
      expect(kv.ops).toEqual({ get: 0, put: 0, delete: 0 });
    }
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it('bliźniak: poprawny plik (neutralne hosty) → lista = kod + plik (wpisy znormalizowane)', async () => {
    const { ownHostsFor } = await zPlikiem({
      hosty: [' Plik-Przyklad.EXAMPLE. ', 'drugi.example'],
    });
    const r = ownHostsFor(undefined);
    expect(r.ok && r.hosts.slice(-2)).toEqual(['plik-przyklad.example', 'drugi.example']);
  });
});
