// MIX-2409 r2 (A7, druga warstwa): pełna lista własnych hostów (OWN_HOSTS + plik config +
// AUDYT_HOSTY_WLASNE_DOD) jedzie także do kontroli DNS (assertPublicUrl) w run_audit, nie tylko
// do bramki przed Turnstile. Bramka wcześniej odrzuca ten sam adres z tą samą listą, więc
// zachowania z zewnątrz nie widać — dlatego szpieg na wywołaniu (zabija mutant „DNS bez listy”).
// Tylko neutralne hosty przykładowe (strażnik tests/archiwumCrm.test.ts).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';

vi.mock('../_shared/publicUrl', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../_shared/publicUrl')>();
  return { ...orig, assertPublicUrl: vi.fn(orig.assertPublicUrl) };
});

import { onRequestPost } from './run_audit';
import { assertPublicUrl } from '../_shared/publicUrl';

type Handler = (ctx: never) => Promise<Response>;

// MIX-2437 (A10): scrape przyjmuje tylko text/html — atrapa strony wysyła ten nagłówek jak prawdziwa strona.
const HTML_CT = { 'content-type': 'text/html; charset=utf-8' };

class HTMLRewriterStub {
  on() {
    return this;
  }
  transform(res: Response) {
    return res;
  }
}

beforeEach(() => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      const token = new URLSearchParams(String(init?.body)).get('response');
      // MIX-2410 (A17): siteverify zwraca host i akcję; audyt sprawdza je ściśle.
      return new Response(
        JSON.stringify({
          success: token === 'good',
          hostname: 'mixturemarketing.pl',
          action: 'audit_run',
        }),
      );
    }
    if (u.startsWith('https://cloudflare-dns.com/')) {
      const type = new URL(u).searchParams.get('type');
      const Answer = type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [];
      return new Response(JSON.stringify({ Status: 0, Answer }));
    }
    if (u.includes('pagespeedonline')) {
      return new Response(
        JSON.stringify({
          lighthouseResult: { audits: {}, categories: { performance: { score: 0.9 } } },
        }),
      );
    }
    if (u.includes('places.googleapis')) return new Response(JSON.stringify({ places: [] }));
    return new Response('<html><title>Firma</title></html>', { status: 200, headers: HTML_CT });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(assertPublicUrl).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('A7 r2: lista własnych hostów także w kontroli DNS (druga warstwa)', () => {
  it('assertPublicUrl w run_audit dostaje pełną listę (OWN_HOSTS + zmienna), nie domyślną', async () => {
    const ctx = fnContext({
      env: {
        CACHE: createFakeKV(),
        GOOGLE_BACKEND_KEY: 'key',
        DB: {},
        AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
        TURNSTILE_SECRET: 'secret',
        AUDYT_HOSTY_WLASNE_DOD: 'wlasny-przyklad.example',
      },
      body: { url: 'https://firma-publiczna.pl/', captcha_token: 'good' },
      headers: { 'cf-connecting-ip': '9.9.9.9' },
    }) as { _waitUntil: Promise<unknown>[] };
    const res = await (onRequestPost as unknown as Handler)(ctx as never);
    await Promise.all(ctx._waitUntil);
    expect(res.status).toBe(200);
    const calls = vi.mocked(assertPublicUrl).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    // Każde wywołanie (DNS w handlerze i każdy skok scrape) niesie listę z hostem ze zmiennej.
    for (const [, , own] of calls) {
      expect(own).toContain('wlasny-przyklad.example');
      expect(own).toContain('mixturemarketing.pl');
    }
  });
});
