// MIX-2512: klasyfikacja żądań w pomiarze HAR (od niej zależą liczby trafień w raporcie).
import { describe, expect, it } from 'vitest';
import { has, isAnalytics, isBeacon } from '../../scripts/probe-mix2512-har.mjs';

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
  ])('trafienie: %s', (s) => expect(has(s)).toBe(true));

  it.each([null, undefined, '', 'dl=https://mixturemarketing.pl/audyt-360/', 'examplexcom', 'example . com', 'example%25252Ecom'])(
    'brak trafienia: %s',
    (s) => expect(has(s)).toBe(false),
  );

  it('zły zapis procentowy nie wywraca liczenia', () => {
    expect(has('%E0%A4%A example.com')).toBe(true);
    expect(has('%E0%A4%A')).toBe(false);
  });
});
