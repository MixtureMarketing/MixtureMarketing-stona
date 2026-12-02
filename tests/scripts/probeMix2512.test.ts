// MIX-2512: klasyfikacja żądań w pomiarze HAR (od niej zależą liczby trafień w raporcie).
import { describe, expect, it } from 'vitest';
import {
  harHeaders,
  has,
  isAnalytics,
  isBeacon,
  requestHeaders,
  scrubSecrets,
} from '../../scripts/probe-mix2512-har.mjs';

describe('probe-mix2512: isAnalytics', () => {
  it.each([
    'https://integracja.mixturemarketing-stona.pages.dev/cdn-cgi/zaraz/i.js',
    'https://mixturemarketing.pl/cdn-cgi/zaraz/t',
    'https://www.google-analytics.com/g/collect?v=2',
    'https://region1.google-analytics.com/g/collect',
    'https://www.googletagmanager.com/gtag/js?id=G-X',
    'https://region1.analytics.google.com/g/collect',
    'https://stats.g.doubleclick.net/g/collect',
    'https://www.google.com/ccm/collect?x=1',
    'https://www.google.com/pagead/1p-user-list/1',
  ])('analityka: %s', (u) => expect(isAnalytics(u)).toBe(true));

  it.each([
    'https://integracja.mixturemarketing-stona.pages.dev/audyt-360/?url=https://example.com',
    'https://challenges.cloudflare.com/turnstile/v0/api.js',
    'https://azuef2ua.api.sanity.io/v1/data/query',
    'https://www.google.com/maps/embed',
    'https://evilgoogle-analytics.com/collect',
    'https://google-analytics.com.evil.example/collect',
    'https://integracja.mixturemarketing-stona.pages.dev/cdn-cgi/zarazx/i.js',
    'nie-adres',
  ])('nie analityka: %s', (u) => expect(isAnalytics(u)).toBe(false));
});

describe('probe-mix2512: isBeacon', () => {
  it('skrypty Zaraz to nie beacony', () => {
    expect(isBeacon('https://h.pages.dev/cdn-cgi/zaraz/i.js', 'GET')).toBe(false);
    expect(isBeacon('https://h.pages.dev/cdn-cgi/zaraz/s.js', 'GET')).toBe(false);
  });
  it('wysyłka Zaraz to beacon', () => {
    expect(isBeacon('https://h.pages.dev/cdn-cgi/zaraz/t', 'POST')).toBe(true);
    expect(isBeacon('https://h.pages.dev/cdn-cgi/zaraz/t', 'GET')).toBe(true);
  });
  it('collect Google to beacon, gtag.js nie', () => {
    expect(isBeacon('https://region1.google-analytics.com/g/collect?v=2', 'GET')).toBe(true);
    expect(isBeacon('https://www.google.com/ccm/collect', 'GET')).toBe(true);
    expect(isBeacon('https://www.googletagmanager.com/gtag/js?id=G-X', 'GET')).toBe(false);
    expect(isBeacon('https://www.googletagmanager.com/gtag/js?id=G-X', 'POST')).toBe(true);
  });
  it('żądanie spoza analityki nie jest beaconem (nie przerywamy strony)', () => {
    expect(isBeacon('https://h.pages.dev/api/audit/collect', 'POST')).toBe(false);
    expect(isBeacon('https://challenges.cloudflare.com/x', 'POST')).toBe(false);
  });
});

describe('probe-mix2512: has (trafienie example.com)', () => {
  it.each([
    'dl=https://example.com/',
    'dl=https%3A%2F%2Fexample.com%2F',
    'dl=https%253A%252F%252FEXAMPLE.COM',
    '{"url":"https://ExAmPlE.CoM"}',
    'example%2Ecom',
    'example%252Ecom',
  ])('trafienie: %s', (s) => expect(has(s)).toBe(true));

  it.each([
    null,
    undefined,
    '',
    'dl=https://mixturemarketing.pl/audyt-360/',
    'examplexcom',
    'example . com',
    'example%25252Ecom',
  ])('brak trafienia: %s', (s) => expect(has(s)).toBe(false));

  it('zły zapis procentowy nie wywraca liczenia', () => {
    expect(has('%E0%A4%A example.com')).toBe(true);
    expect(has('%E0%A4%A')).toBe(false);
  });
});

describe('probe-mix2512: nagłówki Access tylko do Preview (forma ataku: wyciek tokenu)', () => {
  const base = 'https://integracja.mixturemarketing-stona.pages.dev';
  const access = { 'CF-Access-Client-Id': 'ID-TEST', 'CF-Access-Client-Secret': 'SEKRET-TEST' };
  const req = { accept: '*/*' };

  it('ten sam origin dostaje nagłówki Access', () => {
    expect(requestHeaders(`${base}/audyt-360/?x=1`, base, req, access)).toEqual({
      ...req,
      ...access,
    });
  });

  it.each([
    'https://www.googletagmanager.com/gtag/js',
    'https://challenges.cloudflare.com/turnstile/v0/api.js',
    'https://integracja.mixturemarketing-stona.pages.dev.evil.example/',
    'https://evil.example/?u=https://integracja.mixturemarketing-stona.pages.dev',
    'http://integracja.mixturemarketing-stona.pages.dev/',
    'https://integracja.mixturemarketing-stona.pages.dev:8443/',
    'https://dev.mixturemarketing-stona.pages.dev/',
    'https://user@evil.example/',
    'https://evilintegracja.mixturemarketing-stona.pages.dev/',
    'https://x.integracja.mixturemarketing-stona.pages.dev/',
    'data:text/plain,x',
    'blob:https://integracja.mixturemarketing-stona.pages.dev/1',
    'nie-adres',
  ])('obcy origin bez nagłówków Access: %s', (u) => {
    const h = requestHeaders(u, base, req, access);
    expect(h).toEqual(req);
    expect(JSON.stringify(h)).not.toContain('SEKRET-TEST');
  });

  it('nie zmienia obiektu nagłówków żądania', () => {
    const r = { accept: '*/*' };
    requestHeaders(`${base}/`, base, r, access);
    expect(r).toEqual({ accept: '*/*' });
  });

  it('HAR bez cookies, Authorization i nagłówków Access (bez względu na wielkość liter)', () => {
    const h = harHeaders({
      Cookie: 'CF_Authorization=x',
      authorization: 'Bearer y',
      'CF-Access-Client-Id': 'ID-TEST',
      'cf-access-client-secret': 'SEKRET-TEST',
      'Cf-Access-Jwt-Assertion': 'jwt',
      referer: 'https://h/audyt-360/',
      'content-type': 'text/plain',
    });
    expect(h).toEqual({ referer: 'https://h/audyt-360/', 'content-type': 'text/plain' });
  });

  it('wartości tokenu zamienione na *** w każdym miejscu tekstu', () => {
    expect(scrubSecrets('a SEKRET-TEST b SEKRET-TEST ID-TEST', ['ID-TEST', 'SEKRET-TEST'])).toBe(
      'a *** b *** ***',
    );
    expect(scrubSecrets(null, ['X'])).toBe('');
    expect(scrubSecrets('bez zmian', ['', 'X'])).toBe('bez zmian');
  });
});
