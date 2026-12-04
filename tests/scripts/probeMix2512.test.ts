// MIX-2512: klasyfikacja żądań w pomiarze HAR (od niej zależą liczby trafień w raporcie)
// oraz czyste funkcje main(): decyzja o żądaniu (tylko odczyt), liczenie trafień, HAR, analiza dokumentu.
import { describe, expect, it } from 'vitest';
import {
  analyzeDocument,
  buildHar,
  decideRequest,
  entryHit,
  guestInBar,
  harHeaders,
  has,
  isAnalytics,
  isBeacon,
  isZaraz,
  requestHeaders,
  scrubSecrets,
  snippet,
  summarizeScenario,
} from '../../scripts/probe-mix2512-har.mjs';

const PROD = 'https://mixturemarketing.pl';
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

describe('probe-mix2512: isAnalytics', () => {
  it.each([
    'https://integracja.mixturemarketing-stona.pages.dev/cdn-cgi/zaraz/i.js',
    'https://mixturemarketing.pl/cdn-cgi/zaraz/t',
    'https://mixturemarketing.pl/CDN-CGI/ZARAZ/t',
    'https://mixturemarketing.pl/cdn-cgi/zaraz/s.js?z=abc',
    'https://www.google-analytics.com/g/collect?v=2',
    'https://region1.google-analytics.com/g/collect',
    'https://www.googletagmanager.com/gtag/js?id=G-X',
    'https://region1.analytics.google.com/g/collect',
    'https://stats.g.doubleclick.net/g/collect',
    'https://www.google.com/ccm/collect?x=1',
    'https://www.google.com/pagead/1p-user-list/1',
    'https://www.google.pl/ads/ga-audiences?t=sr',
    'https://www.google.com/ads/ga-audiences?v=1',
  ])('analityka: %s', (u) => expect(isAnalytics(u)).toBe(true));

  it.each([
    'https://integracja.mixturemarketing-stona.pages.dev/audyt-360/?url=https://example.com',
    'https://challenges.cloudflare.com/turnstile/v0/api.js',
    'https://azuef2ua.api.sanity.io/v1/data/query',
    'https://www.google.com/maps/embed',
    'https://evilgoogle-analytics.com/collect',
    'https://google-analytics.com.evil.example/collect',
    'https://integracja.mixturemarketing-stona.pages.dev/cdn-cgi/zarazx/i.js',
    'data:text/plain,x',
    'blob:https://mixturemarketing.pl/1',
    'nie-adres',
  ])('nie analityka: %s', (u) => expect(isAnalytics(u)).toBe(false));
});

describe('probe-mix2512: isZaraz', () => {
  it('ścieżka Zaraz bez względu na wielkość liter, % i //', () => {
    expect(isZaraz(`${PROD}/cdn-cgi/zaraz/s.js?z=1`)).toBe(true);
    expect(isZaraz(`${PROD}/CDN-CGI/Zaraz/t`)).toBe(true);
    expect(isZaraz(`${PROD}//cdn-cgi//zaraz/t`)).toBe(true);
    expect(isZaraz(`${PROD}/cdn%2Dcgi/zaraz/t`)).toBe(true);
  });
  it('inne ścieżki i zły adres to nie Zaraz', () => {
    expect(isZaraz(`${PROD}/cdn-cgi/zarazx/i.js`)).toBe(false);
    expect(isZaraz('https://www.google-analytics.com/g/collect')).toBe(false);
    expect(isZaraz('nie-adres')).toBe(false);
  });
});

describe('probe-mix2512: isBeacon', () => {
  it('i.js to skrypt, s.js?z= i t to wysyłka', () => {
    expect(isBeacon(`${PROD}/cdn-cgi/zaraz/i.js`, 'GET')).toBe(false);
    expect(isBeacon(`${PROD}/cdn-cgi/zaraz/s.js?z=abc`, 'GET')).toBe(true);
    expect(isBeacon(`${PROD}/cdn-cgi/zaraz/t`, 'POST')).toBe(true);
    expect(isBeacon(`${PROD}/CDN-CGI/ZARAZ/t`, 'GET')).toBe(true);
  });
  it('collect / ga-audiences to beacon, gtag.js nie (chyba że POST)', () => {
    expect(isBeacon('https://region1.google-analytics.com/g/collect?v=2', 'GET')).toBe(true);
    expect(isBeacon('https://www.google.com/ccm/collect', 'GET')).toBe(true);
    expect(isBeacon('https://www.google.pl/ads/ga-audiences?v=1', 'GET')).toBe(true);
    expect(isBeacon('https://www.googletagmanager.com/gtag/js?id=G-X', 'GET')).toBe(false);
    expect(isBeacon('https://www.googletagmanager.com/gtag/js?id=G-X', 'post')).toBe(true);
  });
  it('żądanie spoza analityki nie jest beaconem', () => {
    expect(isBeacon(`${PROD}/api/audit/collect`, 'POST')).toBe(false);
    expect(isBeacon('https://challenges.cloudflare.com/x', 'POST')).toBe(false);
  });
});

describe('probe-mix2512: has (trafienie example.com)', () => {
  const loc = `${PROD}/audyt-360/?url=https://example.com`;
  it.each([
    'dl=https://example.com/',
    'dl=https%3A%2F%2Fexample.com%2F',
    'dl=https%253A%252F%252FEXAMPLE.COM',
    '{"url":"https://ExAmPlE.CoM"}',
    'example%2Ecom',
    'example%252Ecom',
  ])('trafienie: %s', (s) => expect(has(s)).toBe(true));

  it('Zaraz s.js?z=<base64(JSON)> z adresem strony (WB1)', () => {
    const z = b64(JSON.stringify({ l: loc, t: 'Audyt' }));
    expect(has(`${PROD}/cdn-cgi/zaraz/s.js?z=${z}`)).toBe(true);
    expect(has(`${PROD}/cdn-cgi/zaraz/s.js?z=${encodeURIComponent(z)}`)).toBe(true);
  });
  it('base64 z zakodowanym procentowo JSON i base64url', () => {
    expect(has(`z=${b64(encodeURIComponent(JSON.stringify({ l: loc })))}`)).toBe(true);
    expect(has(`z=${b64url(JSON.stringify({ l: loc, x: '??>>' }))}&v=1`)).toBe(true);
  });
  it('base64 z czystym adresem to brak trafienia', () => {
    const z = b64(JSON.stringify({ l: `${PROD}/audyt-360/`, t: 'Audyt' }));
    expect(has(`${PROD}/cdn-cgi/zaraz/s.js?z=${z}`)).toBe(false);
  });
  it('snippet pokazuje kontekst także z base64', () => {
    const z = b64(JSON.stringify({ l: loc }));
    expect(snippet(`s.js?z=${z}`)).toContain('example.com');
    expect(snippet('bez trafienia')).toBeNull();
    expect(snippet(null)).toBeNull();
  });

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

  it('obcy origin: nagłówki Access już obecne w żądaniu są zdejmowane (WA1)', () => {
    const withAccess = {
      accept: '*/*',
      'cf-access-client-id': 'ID-TEST',
      'CF-Access-Client-Secret': 'SEKRET-TEST',
      'cf-access-token': 'T',
    };
    const h = requestHeaders('https://evil.example/', base, withAccess, access);
    expect(h).toEqual({ accept: '*/*' });
  });

  it('obcy origin: zdejmuje też nagłówki o nazwach z access spoza wzorca cf-access-', () => {
    const h = requestHeaders(
      'https://evil.example/',
      base,
      { accept: '*/*', 'x-token': 'S' },
      { 'X-Token': 'S' },
    );
    expect(h).toEqual({ accept: '*/*' });
  });

  it('nie zmienia obiektu nagłówków żądania', () => {
    const r = { accept: '*/*' };
    requestHeaders(`${base}/`, base, r, access);
    requestHeaders('https://evil.example/', base, r, access);
    expect(r).toEqual({ accept: '*/*' });
  });

  it('HAR bez cookies, Authorization i nagłówków Access (bez względu na wielkość liter)', () => {
    const h = harHeaders({
      Cookie: 'CF_Authorization=x',
      authorization: 'Bearer y',
      'CF-Access-Client-Id': 'ID-TEST',
      'cf-access-client-secret': 'SEKRET-TEST',
      'Cf-Access-Jwt-Assertion': 'jwt',
      'cf-access-token': 'tok',
      CF_Authorization: 'z',
      referer: 'https://h/audyt-360/',
      'content-type': 'text/plain',
    });
    expect(h).toEqual({ referer: 'https://h/audyt-360/', 'content-type': 'text/plain' });
  });

  it('wartości tokenu zamienione na *** w każdym miejscu tekstu (też zakodowane %)', () => {
    expect(scrubSecrets('a SEKRET-TEST b SEKRET-TEST ID-TEST', ['ID-TEST', 'SEKRET-TEST'])).toBe(
      'a *** b *** ***',
    );
    expect(scrubSecrets('x=a%2Bb%2Fc&y=a+b/c', ['a+b/c'])).toBe('x=***&y=***');
    expect(scrubSecrets(null, ['X'])).toBe('');
    expect(scrubSecrets('bez zmian', ['', 'X'])).toBe('bez zmian');
  });
});

describe('probe-mix2512: decideRequest (tylko odczyt + analityka przerwana)', () => {
  const base = 'https://integracja.mixturemarketing-stona.pages.dev';
  const access = { 'CF-Access-Client-Id': 'ID-TEST' };

  it('POST run_audit na stronie jest przerywany jako zapis (pomiar niczego nie zapisuje)', () => {
    expect(decideRequest(`${PROD}/api/audit/run`, 'POST', {}, PROD, {})).toEqual({
      action: 'abort',
      kind: 'zapis',
    });
    expect(decideRequest(`${PROD}/api/x`, 'put', {}, PROD, {}).action).toBe('abort');
    expect(decideRequest(`${PROD}/api/x`, 'OPTIONS', {}, PROD, {}).action).toBe('abort');
    expect(decideRequest('https://challenges.cloudflare.com/x', 'POST', {}, PROD, {}).kind).toBe(
      'zapis',
    );
  });

  it('analityka (GET i POST) przerwana i zapisana jako analityka', () => {
    expect(decideRequest(`${PROD}/cdn-cgi/zaraz/i.js`, 'GET', {}, PROD, {})).toEqual({
      action: 'abort',
      kind: 'analityka',
    });
    expect(decideRequest(`${PROD}/cdn-cgi/zaraz/t`, 'POST', {}, PROD, {}).kind).toBe('analityka');
    expect(decideRequest('https://www.google.pl/ads/ga-audiences', 'GET', {}, PROD, {}).kind).toBe(
      'analityka',
    );
  });

  it('GET/HEAD strony idzie dalej; nagłówki Access tylko do originu bazowego', () => {
    const own = decideRequest(`${base}/audyt-360/`, 'GET', { accept: '*/*' }, base, access);
    expect(own).toEqual({
      action: 'continue',
      kind: 'strona',
      headers: { accept: '*/*', ...access },
    });
    const foreign = decideRequest(
      'https://cdn.sanity.io/a.png',
      'HEAD',
      { accept: '*/*', 'cf-access-client-id': 'ID-TEST' },
      base,
      access,
    );
    expect(foreign).toEqual({ action: 'continue', kind: 'strona', headers: { accept: '*/*' } });
  });
});

describe('probe-mix2512: summarizeScenario (liczby w raporcie)', () => {
  const z = b64(JSON.stringify({ l: `${PROD}/audyt-360/?url=https://example.com` }));
  const entries = [
    // faza zgody: trafienie, ale się nie liczy
    { phase: 'zgoda', method: 'GET', url: `${PROD}/cdn-cgi/zaraz/s.js?z=${z}`, headers: {} },
    // scenariusz: trafienie tylko w Referer i.js
    {
      phase: 'scenariusz',
      method: 'GET',
      url: `${PROD}/cdn-cgi/zaraz/i.js`,
      headers: { referer: `${PROD}/audyt-360/?url=https%3A%2F%2Fexample.com` },
    },
    // scenariusz: trafienie w base64 s.js?z=
    { phase: 'scenariusz', method: 'GET', url: `${PROD}/cdn-cgi/zaraz/s.js?z=${z}`, headers: {} },
    // scenariusz: trafienie w treści POST do Google
    {
      phase: 'scenariusz',
      method: 'POST',
      url: 'https://region1.google-analytics.com/g/collect',
      headers: {},
      postData: 'dl=https%3A%2F%2Fexample.com',
    },
    // scenariusz: bez trafienia
    {
      phase: 'scenariusz',
      method: 'GET',
      url: `${PROD}/cdn-cgi/zaraz/t?dl=${encodeURIComponent(`${PROD}/audyt-360/`)}`,
      headers: { referer: `${PROD}/audyt-360/` },
    },
  ];

  it('liczy tylko fazę scenariusza; trafienia w adresie, base64, treści i Referer', () => {
    const s = summarizeScenario(entries);
    expect(s.analyticsRequests).toBe(5);
    expect(s.analyticsRequestsScenario).toBe(4);
    // ścieżka audytu: Referer i.js, base64 s.js, dl= w t (treść Google ma tylko example.com)
    expect(s.auditPathSeenScenario).toBe(3);
    expect(s.zarazRequestsScenario).toBe(3);
    expect(s.otherRequestsScenario).toBe(1);
    expect(s.beaconsScenario).toBe(3);
    expect(s.hits).toEqual({ total: 3, zaraz: 2, google: 1, inUrl: 1, inBody: 1, inReferer: 1 });
    expect(s.hitSamples).toHaveLength(3);
    expect(s.hitSamples[0].referer).toContain('example.com');
    expect(s.hitSamples[1].url).toContain('example.com');
    expect(s.hitSamples[2].body).toContain('example.com');
    expect(s.pathsScenario).toContain('GET mixturemarketing.pl/cdn-cgi/zaraz/i.js');
  });

  it('zero trafień przy czystym ruchu; brak wpisów = zera', () => {
    expect(summarizeScenario([entries[4]]).hits.total).toBe(0);
    const empty = summarizeScenario([]);
    expect(empty.analyticsRequestsScenario).toBe(0);
    expect(empty.auditPathSeenScenario).toBe(0);
    const clean = b64(JSON.stringify({ l: `${PROD}/AUDYT-360/` }));
    const one = summarizeScenario([
      { phase: 'scenariusz', method: 'GET', url: `${PROD}/cdn-cgi/zaraz/s.js?z=${clean}` },
      { phase: 'zgoda', method: 'GET', url: `${PROD}/cdn-cgi/zaraz/s.js?z=${clean}` },
      { phase: 'scenariusz', method: 'GET', url: `${PROD}/cdn-cgi/zaraz/s.js?z=x` },
    ]);
    expect(one.auditPathSeenScenario).toBe(1);
    expect(one.hits.total).toBe(0);
    expect(empty.hits.total).toBe(0);
  });

  it('entryHit: każde z trzech miejsc osobno', () => {
    expect(entryHit({ url: 'https://h/?u=example.com', headers: {} })).toBe(true);
    expect(entryHit({ url: 'https://h/', postData: 'example.com', headers: {} })).toBe(true);
    expect(entryHit({ url: 'https://h/', headers: { referer: 'https://h/?u=example.com' } })).toBe(
      true,
    );
    expect(entryHit({ url: 'https://h/', headers: { 'x-ref': 'example.com' } })).toBe(false);
  });
});

describe('probe-mix2512: guestInBar (oś czasu paska)', () => {
  it('czas od pierwszego wpisu z adresem gościa do pierwszego czystego', () => {
    const tl = [
      { ms: 0, href: '/marketing/seo/' },
      { ms: 888, href: '/audyt-360/?url=https%3A%2F%2Fexample.com' },
      { ms: 972, href: '/audyt-360/' },
    ];
    expect(guestInBar(tl)).toEqual({ ever: true, ms: 84 });
  });
  it('adres do końca pomiaru i brak adresu', () => {
    expect(guestInBar([{ ms: 0, href: '/audyt-360/?url=https://EXAMPLE.com' }])).toEqual({
      ever: true,
      ms: 'do końca pomiaru',
    });
    expect(guestInBar([{ ms: 0, href: '/' }])).toEqual({ ever: false, ms: 0 });
  });
});

describe('probe-mix2512: analyzeDocument (kolejność skryptów w <head>)', () => {
  const scrub = '<script>window.__mmAuditDeepLink=location.search;</script>';
  const zInline =
    '<script>(function(w,d){w.zaraz={};var s=d.createElement("script");s.src="/cdn-cgi/zaraz/s.js?z="+btoa(1);d.head.appendChild(s)})(window,document)</script>';

  it('skrypt czyszczący pierwszy, Zaraz inline po nim', () => {
    const a = analyzeDocument(`<head>${scrub}${zInline}<script src="/a.js"></script></head>`);
    expect(a).toMatchObject({
      scripts: 3,
      scrubIdx: 0,
      scrubIsFirstScript: true,
      zarazIdx: 1,
      zarazBeforeScrub: false,
      zarazInline: true,
      zarazHistoryHook: false,
      accessLogin: false,
    });
  });

  it('Zaraz przed skryptem czyszczącym (znacznik src) i haki historii', () => {
    const a = analyzeDocument(
      `<head><script src="/CDN-CGI/ZARAZ/i.js"></script>${scrub}<script>/cdn-cgi/zaraz/ history.pushState</script></head>`,
    );
    expect(a.zarazIdx).toBe(0);
    expect(a.zarazBeforeScrub).toBe(true);
    expect(a.zarazInline).toBe(false);
    expect(a.scrubIsFirstScript).toBe(false);
    const b = analyzeDocument(
      `<head><script>/cdn-cgi/zaraz/s.js;addEventListener("popstate",f)</script>${scrub}</head>`,
    );
    expect(b.zarazHistoryHook).toBe(true);
  });

  it('i.js tylko w komentarzu HTML to brak Zaraz; strona logowania Access wykrywana', () => {
    const a = analyzeDocument(
      `<head>${scrub}<!-- <script src="/cdn-cgi/zaraz/i.js"></script> --></head>`,
    );
    expect(a.zarazIdx).toBe(-1);
    expect(a.zarazBeforeScrub).toBe(false);
    expect(analyzeDocument('<a href="https://x.cloudflareaccess.com/">').accessLogin).toBe(true);
    expect(analyzeDocument(null).scripts).toBe(0);
  });

  it('Zaraz bez skryptu czyszczącego liczy się jako „przed”', () => {
    expect(analyzeDocument(zInline).zarazBeforeScrub).toBe(true);
  });
});

describe('probe-mix2512: buildHar (artefakt bez tokenu i ciasteczek)', () => {
  it('HAR bez cookies/Access, token zamieniony na ***, faza w komentarzu', () => {
    const text = buildHar(
      [
        {
          phase: 'scenariusz',
          t: 0,
          method: 'POST',
          url: `${PROD}/cdn-cgi/zaraz/t?k=SEKRET-TEST`,
          headers: {
            cookie: 'a=b',
            'cf-access-client-secret': 'SEKRET-TEST',
            referer: `${PROD}/?s=SEKRET-TEST`,
            'content-type': 'application/json',
          },
          postData: '{"k":"SEKRET-TEST"}',
        },
      ],
      (s: string) => scrubSecrets(s, ['SEKRET-TEST']),
    );
    expect(text).not.toContain('SEKRET-TEST');
    expect(text).not.toContain('a=b');
    const har = JSON.parse(text);
    const e = har.log.entries[0];
    expect(har.log.version).toBe('1.2');
    expect(e.request.headers.map((h: { name: string }) => h.name)).toEqual([
      'referer',
      'content-type',
    ]);
    expect(e.request.postData).toEqual({ mimeType: 'application/json', text: '{"k":"***"}' });
    expect(e.request.url).toBe(`${PROD}/cdn-cgi/zaraz/t?k=***`);
    expect(e.comment).toBe('faza=scenariusz');
    expect(e.response.status).toBe(0);
  });
});
