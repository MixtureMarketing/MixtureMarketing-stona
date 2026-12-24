// MIX-2512: klasyfikacja żądań w pomiarze HAR (od niej zależą liczby trafień w raporcie)
// oraz czyste funkcje main(): decyzja o żądaniu (tylko odczyt), liczenie trafień, HAR, analiza dokumentu.
import net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  analyzeDocument,
  ALLOWED_FOREIGN,
  BASE_PATHS,
  buildHar,
  CHROME_PREFS,
  chromeLaunchOptions,
  decideRequest,
  handleBrowserPaused,
  handlePageRequest,
  isBasePathAllowed,
  isConnectAllowed,
  parseUpstream,
  preparePage,
  startEgressProxy,
  entryHit,
  guestInBar,
  harHeaders,
  has,
  offListEntry,
  isAnalytics,
  isAllowed,
  isBeacon,
  isZaraz,
  requestHeaders,
  scrubSecrets,
  snippet,
  summarizeScenario,
  webSocketEntry,
  webSocketProblems,
  webSocketFailLine,
  browserWsFailLines,
  watchWebSockets,
  WS_ALLOWED,
  parseWsAllow,
  wsCsp,
  handleBrowserResponse,
  cspFailLines,
  guardBrowser,
  settleAndClose,
  isRedirect,
  isServiceWorkerScript,
  serviceWorkerFailLines,
  pendingInContext,
  settleContext,
  SETTLE_LIMIT_MS,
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
      'https://cdn.sanity.io/images/a.png', // MIX-2826: ścieżka z listy dozwolonych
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

describe('MIX-2826: lista dozwolonych z odmową domyślną (U3 z MIX-2512, forma ataku W-A5)', () => {
  const base = 'https://integracja.mixturemarketing-stona.pages.dev';
  const dec = (u: string, b = PROD, m = 'GET') => decideRequest(u, m, {}, b, {});

  // W-A5: trzy adresy Google, których lista zabronionych prod-safe nie zna (werdykt MIX-2512).
  const WA5 = [
    'https://www.googleadservices.com/pagead/conversion/123/?label=x&url=https%3A%2F%2Fexample.com',
    'https://www.google.com/rmkt/collect/123/?random=1',
    'https://www.google.com/measurement/conversion/?random=1',
  ];

  it('W-A5: trzy adresy Google są przerywane (GET i HEAD), choć to nie „analityka” dla prod-safe', () => {
    for (const u of WA5) {
      expect(isAnalytics(u)).toBe(false); // świadek: lista zabronionych ich nie zna
      expect(dec(u)).toEqual({ action: 'abort', kind: 'poza-lista' });
      expect(dec(u, PROD, 'HEAD').action).toBe('abort');
      expect(dec(u, base).action).toBe('abort');
    }
  });

  it('warianty TLD, wielkości liter, kropki na końcu, portu i subdomen są przerywane', () => {
    const variants = [
      'https://www.google.pl/rmkt/collect/1/',
      'https://www.google.co.uk/measurement/conversion/',
      'https://google.com/rmkt/collect/1/',
      'https://WWW.GOOGLE.COM/RMKT/COLLECT/1/',
      'https://www.Google.Com/measurement/conversion/',
      'https://www.googleadservices.pl/pagead/conversion/1/',
      'https://WWW.GOOGLEADSERVICES.COM/PAGEAD/CONVERSION/1/',
      'https://googleadservices.com./pagead/conversion/1/',
      'https://www.google.com:443/rmkt/collect/1/',
      'https://www.google.com:8443/rmkt/collect/1/',
      'http://www.google.com/rmkt/collect/1/',
      'https://a.b.googleadservices.com/pagead/conversion/1/',
      'https://www.google.com/',
      'https://connect.facebook.net/x.js',
      'https://bat.bing.com/action/0',
      'https://images.unsplash.com/photo-1.jpg',
    ];
    for (const u of variants) expect(dec(u).action, u).toBe('abort');
  });

  it('podszywanie pod wpisy listy (sufiks, prefiks, dane logowania, inna ścieżka, %2F) jest przerywane', () => {
    const spoof = [
      'https://cdn.sanity.io.evil.example/images/a.png',
      'https://evilcdn.sanity.io/images/a.png',
      'https://x.cdn.sanity.io/images/a.png',
      'https://cdn.sanity.io:8443/images/a.png',
      'https://user:pw@cdn.sanity.io/images/a.png',
      'https://cdn.sanity.io/IMAGES/a.png',
      'https://cdn.sanity.io/imagesx/a.png',
      'https://cdn.sanity.io/%69mages/a.png',
      'https://cdn.sanity.io/x/images/a.png',
      'https://challenges.cloudflare.com/x',
      'https://challenges.cloudflare.com/turnstile',
      'https://other.apicdn.sanity.io/v2021-10-21/data/query/production',
      'https://azuef2ua.apicdn.sanity.io/data/query',
      'https://mixturemarketing.pl.evil.example/',
      'https://www.mixturemarketing.pl/',
      'http://mixturemarketing.pl/',
      'https://mixturemarketing.pl:8443/',
      'https://user@mixturemarketing.pl/',
      'nie-adres',
      'ftp://cdn.sanity.io/images/a.png',
      'ws://mixturemarketing.pl/',
    ];
    for (const u of spoof) expect(isAllowed(u, PROD), u).toBe(false);
    for (const u of spoof.slice(0, 18)) expect(dec(u).action, u).toBe('abort');
  });

  it('przepuszcza origin bazowy, wpisy listy i data:/blob: (strona się renderuje)', () => {
    const ok = [
      `${PROD}/`,
      `${PROD}/audyt-360/?url=https://example.com`,
      `${PROD}/AUDYT-360/`,
      'https://MixtureMarketing.pl/assets/a.js',
      'https://mixturemarketing.pl:443/assets/x.js', // MIX-2831: origin bazowy tylko ze ścieżką z BASE_PATHS
      'https://cdn.sanity.io/images/azuef2ua/production/a-1x1.png?w=10',
      'https://cdn.sanity.io/files/azuef2ua/production/a.pdf',
      'https://azuef2ua.apicdn.sanity.io/v2021-10-21/data/query/production?query=x',
      'https://azuef2ua.api.sanity.io/v1/data/query/production',
      'https://challenges.cloudflare.com/turnstile/v0/api.js',
      'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/orchestrate/x',
      'data:image/png;base64,AAAA',
      'blob:https://mixturemarketing.pl/0b7c',
    ];
    for (const u of ok) expect(isAllowed(u, PROD), u).toBe(true);
    for (const u of ok.slice(0, 11)) expect(dec(u).action, u).toBe('continue');
    expect(isAllowed(`${base}/audyt-360/`, base)).toBe(true);
    expect(isAllowed(`${PROD}/`, base)).toBe(false); // origin bazowy to Preview, nie produkcja
  });

  it('kolejność: analityka przed zapisem, zapis przed listą; lista jest niezmienna', () => {
    expect(dec(`${PROD}/cdn-cgi/zaraz/t`, PROD, 'POST').kind).toBe('analityka');
    expect(dec(WA5[0], PROD, 'POST').kind).toBe('zapis');
    expect(Object.isFrozen(ALLOWED_FOREIGN)).toBe(true);
    expect(ALLOWED_FOREIGN.map((a) => a.host)).toEqual([
      'cdn.sanity.io',
      'azuef2ua.apicdn.sanity.io',
      'azuef2ua.api.sanity.io',
      'challenges.cloudflare.com',
    ]);
  });

  it('offListEntry: ślad bez zapytania, z flagą adresu gościa (url, referer, treść)', () => {
    expect(offListEntry('scenariusz', 'GET', WA5[0], undefined, null)).toEqual({
      phase: 'scenariusz',
      method: 'GET',
      path: 'www.googleadservices.com/pagead/conversion/123/',
      guestHit: true,
    });
    expect(offListEntry('zgoda', 'GET', WA5[1], undefined, null).guestHit).toBe(false);
    expect(
      offListEntry('z', 'GET', WA5[1], `${PROD}/audyt-360/?url=example.com`, null).guestHit,
    ).toBe(true);
    expect(offListEntry('z', 'GET', WA5[2], undefined, 'u=EXAMPLE.COM').guestHit).toBe(true);
    expect(offListEntry('z', 'GET', 'nie-adres', undefined, null).path).toBe('zły adres');
  });
});

describe('MIX-2831 (R4): origin bazowy tylko ze ścieżkami z listy, po normalizacji', () => {
  const base = PROD;
  it('przepuszcza strony scenariuszy i zasoby statyczne (kontrola dodatnia)', () => {
    for (const p of [
      '/',
      '/audyt-360/?url=https://example.com',
      '/AUDYT-360/',
      '/marketing/seo/',
      '/assets/index-AbC_1-x.js',
      '/assets/images/team/a.webp?w=10',
      '/portfolio/klient/a.jpg',
      '/favicon.png',
      '/favicon-32.png',
      '/apple-touch-icon.png',
      '/cdn-cgi/challenge-platform/scripts/jsd/main.js',
    ])
      expect([p, isAllowed(`${base}${p}`, base)]).toEqual([p, true]);
    expect(decideRequest(`${base}/assets/a.js`, 'GET', {}, base, {}).action).toBe('continue');
  });

  it('bramka Google na własnym originie i inne ścieżki spoza listy są przerywane', () => {
    for (const p of [
      '/g/collect?v=2',
      '/gtag/js?id=G-X',
      '/gtm.js?id=GTM-X',
      '/pagead/conversion/1/',
      '/ccm/collect',
      '/measurement/conversion/',
      '/rmkt/collect/1/',
      '/api/audit/gdzie_w_google',
      '/api/contact-submit',
      '/assets',
      '/assets/',
      '/assetsx/a.js',
      '/portfolio',
      '/audyt-360',
      '/Audyt-360/',
      '/marketing/',
      '/robots.txt',
      '/.env',
      '/assets/.hidden',
    ])
      expect([p, isAllowed(`${base}${p}`, base)]).toEqual([p, false]);
    expect(decideRequest(`${base}/g/collect`, 'GET', {}, base, {})).toEqual({
      action: 'abort',
      kind: 'poza-lista',
    });
  });

  it('każda forma zakodowana / znormalizowana bramki jest przerywana (%2e%2e, //, wielkość liter, ;, query)', () => {
    const forms = [
      '/assets/%2e%2e/g/collect',
      '/assets/%2E%2E/g/collect',
      '/assets/.%2e/g/collect',
      '/assets/../g/collect',
      '/assets/./../g/collect',
      '/assets/..%2fg/collect',
      '/assets/..%2Fg/collect',
      '/assets/%2fg/collect',
      '/assets/..%5cg/collect',
      '/assets\\..\\g\\collect',
      '/assets//g/collect',
      '//assets/x.js',
      '/assets/x.js//',
      '/ASSETS/x.js',
      '/Assets/x.js',
      '/G/COLLECT',
      '/assets/x.js;/../../g/collect',
      '/assets/x;jsessionid=1',
      '/assets/a%3b.js',
      '/assets/x%3F/../../g/collect',
      '/assets/x%3F/g/collect',
      '/g/collect?/assets/x.js',
      '/g/collect#/assets/x.js',
      '/assets/x.js%00',
      '/assets/%67/collect',
      '/%61ssets/x.js',
      '/ａssets/x.js',
      '/assets/x y.js',
      '/assets/@x.js',
      '/assets/x:y.js',
    ];
    for (const p of forms) {
      expect([p, isAllowed(`${base}${p}`, base)]).toEqual([p, false]);
      expect([p, decideRequest(`${base}${p}`, 'GET', {}, base, {}).action]).toEqual([p, 'abort']);
    }
    // świadek: forma po kanonizacji URL (`..` rozwiązane) to bramka, nie zasób
    expect(new URL(`${base}/assets/%2e%2e/g/collect`).pathname).toBe('/g/collect');
    expect(isBasePathAllowed('/assets/x.js')).toBe(true);
    expect(isBasePathAllowed('/assets/x.js/')).toBe(true);
  });

  it('obcy host z listy: zakodowane przejścia w ścieżce są przerywane', () => {
    for (const u of [
      'https://cdn.sanity.io/images/..%2f..%2fx',
      'https://cdn.sanity.io/images/%2e%2e/x',
      'https://cdn.sanity.io/images/%2E./x',
      'https://cdn.sanity.io/images//x',
      'https://cdn.sanity.io/images/x;y',
      'https://cdn.sanity.io/images/..%5Cx',
      'https://challenges.cloudflare.com/turnstile/%2e%2e/rmkt/collect',
    ])
      expect([u, isAllowed(u, base)]).toEqual([u, false]);
    expect(isAllowed('https://cdn.sanity.io/images/p/production/a-1x1.png', base)).toBe(true);
  });

  it('lista ścieżek jest niezmienna', () => {
    expect(Object.isFrozen(BASE_PATHS)).toBe(true);
    expect(Object.isFrozen(BASE_PATHS.exact)).toBe(true);
    expect(Object.isFrozen(BASE_PATHS.prefix)).toBe(true);
  });
});

describe('MIX-2831 (R1/R2): proxy wyjścia z listą hostów, flagi i profil Chrome', () => {
  const PREVIEW = 'https://integracja.mixturemarketing-stona.pages.dev';
  it('CONNECT: origin bazowy i hosty listy na 443 przechodzą (kontrola dodatnia)', () => {
    expect(isConnectAllowed('mixturemarketing.pl:443', PROD)).toBe(true);
    expect(isConnectAllowed('integracja.mixturemarketing-stona.pages.dev:443', PREVIEW)).toBe(true);
    expect(isConnectAllowed('baza.test:8443', 'https://baza.test:8443')).toBe(true);
    for (const a of ALLOWED_FOREIGN) expect(isConnectAllowed(`${a.host}:443`, PROD)).toBe(true);
  });

  it('CONNECT spoza listy (Google, port, wielkość liter, IP, podszycie) = odmowa', () => {
    for (const hp of [
      'accounts.google.com:443',
      'update.googleapis.com:443',
      'clients2.google.com:443',
      'clients2.google.com:80',
      'www.google.com:443',
      'www.googleadservices.com:443',
      'stun.l.google.com:19302',
      'mixturemarketing.pl:80',
      'mixturemarketing.pl:8443',
      'www.mixturemarketing.pl:443',
      'MixtureMarketing.pl:443',
      'mixturemarketing.pl.:443',
      'mixturemarketing.pl',
      'mixturemarketing.pl:443:1',
      'user@mixturemarketing.pl:443',
      'cdn.sanity.io:80',
      'cdn.sanity.io.evil.example:443',
      'evilcdn.sanity.io:443',
      'x.cdn.sanity.io:443',
      '127.0.0.1:443',
      '[::1]:443',
      '142.250.0.1:443',
      '',
      'integracja.mixturemarketing-stona.pages.dev:443',
    ])
      expect([hp, isConnectAllowed(hp, PROD)]).toEqual([hp, false]);
    expect(isConnectAllowed('mixturemarketing.pl:443', 'http://mixturemarketing.pl')).toBe(false);
    expect(isConnectAllowed('mixturemarketing.pl:443', 'zły')).toBe(false);
  });

  it('proxy wyższego rzędu (tylko testy): wyłącznie loopback', () => {
    expect(parseUpstream(undefined)).toBe(null);
    expect(parseUpstream('http://127.0.0.1:3128')).toEqual({ host: '127.0.0.1', port: 3128 });
    expect(parseUpstream('http://localhost:3128/')).toEqual({ host: 'localhost', port: 3128 });
    for (const u of [
      'http://10.0.0.1:3128',
      'http://proxy.example:3128',
      'https://127.0.0.1:3128',
      'http://127.0.0.1',
      'http://u:p@127.0.0.1:3128',
      'http://127.0.0.1:3128/x',
      'http://127.0.0.1.evil.example:3128',
      'nie-adres',
    ])
      expect(() => parseUpstream(u)).toThrow(/PROBE_UPSTREAM_PROXY/);
  });

  it('flagi startowe: wszystko przez proxy (też loopback), DNS tylko w proxy, bez ruchu Chrome do Google', () => {
    const o = chromeLaunchOptions(4321, '/x/profil');
    expect(o.userDataDir).toBe('/x/profil');
    expect(o.args).toEqual(
      expect.arrayContaining([
        '--proxy-server=http://127.0.0.1:4321',
        '--proxy-bypass-list=<-loopback>',
        '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
        '--disable-quic',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-domain-reliability',
        '--disable-sync',
        '--dns-prefetch-disable',
        '--no-pings',
      ]),
    );
    const feat = o.args.find((a) => a.startsWith('--disable-features='));
    expect(feat).toMatch(/NetworkTimeServiceQuerying/);
    expect(o.args.filter((a) => a.startsWith('--proxy-server'))).toHaveLength(1);
    expect(
      o.args.some((a) => /ignore-certificate-errors|proxy-bypass-list=(?!<-loopback>)/.test(a)),
    ).toBe(false);
    expect(CHROME_PREFS.webrtc.ip_handling_policy).toBe('disable_non_proxied_udp');
    expect(CHROME_PREFS.webrtc.nonproxied_udp_enabled).toBe(false);
    expect(CHROME_PREFS.net.network_prediction_options).toBe(2);
    expect(CHROME_PREFS.dns_prefetching.enabled).toBe(false);
    expect(Object.isFrozen(CHROME_PREFS)).toBe(true);
  });
  it('MIX-2834 (U5): CHROME_PREFS zamrożone w głąb, zmiana zagnieżdżonego pola rzuca błąd', () => {
    const p = CHROME_PREFS as unknown as Record<string, Record<string, unknown>>;
    for (const k of ['webrtc', 'net', 'dns_prefetching'])
      expect(Object.isFrozen(p[k]), k).toBe(true);
    expect(() => {
      p.webrtc.ip_handling_policy = 'default';
    }).toThrow(TypeError);
    expect(() => {
      p.net.network_prediction_options = 0;
    }).toThrow(TypeError);
    expect(() => {
      p.dns_prefetching.enabled = true;
    }).toThrow(TypeError);
    expect(() => {
      p.webrtc.nowe_pole = 1;
    }).toThrow(TypeError);
    expect(CHROME_PREFS.webrtc.ip_handling_policy).toBe('disable_non_proxied_udp');
  });
});

describe('MIX-2831 (R3): obsługa żądań w main() i w warstwie przeglądarki', () => {
  const fakeReq = (url: string, method = 'GET', headers: Record<string, string> = {}) => {
    const calls: string[] = [];
    return {
      calls,
      url: () => url,
      method: () => method,
      headers: () => headers,
      postData: () => undefined,
      abort: (r: string) => {
        calls.push(`abort:${r}`);
        return Promise.resolve();
      },
      continue: (o: { headers: Record<string, string> }) => {
        calls.push(`continue:${JSON.stringify(o.headers)}`);
        return Promise.resolve();
      },
    };
  };
  const mkCtx = () => {
    const c = {
      baseOrigin: PROD,
      access: { 'CF-Access-Client-Id': 'ID-TEST' },
      phase: () => 'scenariusz',
      hosts: [] as string[],
      recorded: [] as string[],
      offList: [] as unknown[],
      writes: [] as unknown[],
      countHost: (u: string) => c.hosts.push(u),
      record: (r: { url: () => string }) => c.recorded.push(r.url()),
    };
    return c;
  };

  it('spoza listy (W-A5 i bramka na własnym originie): abort + ślad w offList, bez continue', async () => {
    for (const u of [
      ...[`${PROD}/g/collect?x=example.com`],
      'https://www.google.com/rmkt/collect/1/',
    ]) {
      const ctx = mkCtx();
      const req = fakeReq(u, 'GET', { referer: `${PROD}/audyt-360/?url=example.com` });
      await handlePageRequest(req, ctx);
      expect(req.calls).toEqual(['abort:blockedbyclient']);
      expect(ctx.offList).toHaveLength(1);
      expect(ctx.offList[0]).toMatchObject({ phase: 'scenariusz', method: 'GET', guestHit: true });
      expect(ctx.recorded).toEqual([]);
      expect(ctx.hosts).toEqual([u]);
    }
  });

  it('analityka zapisana, zapis policzony, strona z listy dalej z nagłówkami Access', async () => {
    let ctx = mkCtx();
    let req = fakeReq(`${PROD}/cdn-cgi/zaraz/t`, 'POST');
    await handlePageRequest(req, ctx);
    expect([req.calls, ctx.recorded, ctx.offList, ctx.writes]).toEqual([
      ['abort:blockedbyclient'],
      [`${PROD}/cdn-cgi/zaraz/t`],
      [],
      [],
    ]);
    ctx = mkCtx();
    req = fakeReq(`${PROD}/api/audit/run_audit`, 'POST');
    await handlePageRequest(req, ctx);
    expect(req.calls).toEqual(['abort:blockedbyclient']);
    expect(ctx.writes).toEqual([
      { phase: 'scenariusz', method: 'POST', path: 'mixturemarketing.pl/api/audit/run_audit' },
    ]);
    ctx = mkCtx();
    req = fakeReq(`${PROD}/assets/a.js`, 'GET', { accept: '*/*' });
    await handlePageRequest(req, ctx);
    expect(req.calls).toEqual([
      `continue:${JSON.stringify({ accept: '*/*', 'CF-Access-Client-Id': 'ID-TEST' })}`,
    ]);
    expect([ctx.offList, ctx.writes, ctx.recorded]).toEqual([[], [], []]);
  });

  it('warstwa przeglądarki: ta sama decyzja; spoza listy = failRequest, z listy = continueRequest', async () => {
    const sent: [string, Record<string, unknown>][] = [];
    const session = {
      send: (m: string, p: Record<string, unknown>) => {
        sent.push([m, p]);
        return Promise.resolve();
      },
    };
    const stats = { blocked: [] as unknown[], passed: 0, targets: {} };
    const ev = (requestId: string, url: string, method = 'GET', resourceType = 'XHR') => ({
      requestId,
      resourceType,
      request: { url, method, headers: {} },
    });
    await handleBrowserPaused(session, ev('1', 'https://swout.test/x'), PROD, stats);
    await handleBrowserPaused(session, ev('2', `${PROD}/g/collect`), PROD, stats);
    await handleBrowserPaused(session, ev('3', `${PROD}/cdn-cgi/zaraz/i.js`), PROD, stats);
    await handleBrowserPaused(session, ev('4', `${PROD}/x`, 'POST'), PROD, stats);
    await handleBrowserPaused(session, ev('5', 'https://cdn.sanity.io/images/a.png'), PROD, stats);
    await handleBrowserPaused(
      session,
      ev('6', `${PROD}/assets/sw.js`, 'GET', 'Other'),
      PROD,
      stats,
    );
    expect(sent).toEqual([
      ['Fetch.failRequest', { requestId: '1', errorReason: 'BlockedByClient' }],
      ['Fetch.failRequest', { requestId: '2', errorReason: 'BlockedByClient' }],
      ['Fetch.failRequest', { requestId: '3', errorReason: 'BlockedByClient' }],
      ['Fetch.failRequest', { requestId: '4', errorReason: 'BlockedByClient' }],
      ['Fetch.continueRequest', { requestId: '5' }],
      ['Fetch.continueRequest', { requestId: '6' }],
    ]);
    expect(stats.passed).toBe(2);
    expect(stats.blocked.map((b) => (b as { kind: string }).kind)).toEqual([
      'poza-lista',
      'poza-lista',
      'analityka',
      'zapis',
    ]);
  });
});

describe('MIX-2831: proxy wyjścia na prawdziwych gniazdach (bez Chrome, tylko 127.0.0.1)', () => {
  const connect = (port: number, line: string) =>
    new Promise<string>((ok) => {
      const s = net.connect(port, '127.0.0.1', () => s.write(line));
      let t = '';
      s.on('data', (d) => {
        t += d.toString('latin1');
        if (t.includes('\r\n\r\n')) {
          s.destroy();
          ok(t.split('\r\n')[0]);
        }
      });
      s.on('error', () => ok('błąd'));
      s.on('close', () => ok(t.split('\r\n')[0] || 'zamknięte'));
    });

  it('odmowa = 403 i nic nie dochodzi do proxy wyższego rzędu; z listy = tunel', async () => {
    const seen: string[] = [];
    const up = net.createServer((s) => {
      s.once('data', (d) => {
        seen.push(d.toString('latin1').split('\r\n')[0]);
        s.end('HTTP/1.1 200 OK\r\n\r\n');
      });
    });
    await new Promise<void>((r) => up.listen(0, '127.0.0.1', () => r()));
    const upPort = (up.address() as net.AddressInfo).port;
    const px = await startEgressProxy(PROD, { upstream: { host: '127.0.0.1', port: upPort } });
    try {
      const deny = [
        'CONNECT accounts.google.com:443 HTTP/1.1\r\nHost: x\r\n\r\n',
        'CONNECT www.google.com:443 HTTP/1.1\r\nHost: x\r\n\r\n',
        'CONNECT mixturemarketing.pl:80 HTTP/1.1\r\nHost: x\r\n\r\n',
        'GET http://clients2.google.com/time/1/current HTTP/1.1\r\nHost: clients2.google.com\r\n\r\n',
      ];
      for (const l of deny)
        expect([l.split(' ')[1], await connect(px.port, l)]).toEqual([
          l.split(' ')[1],
          'HTTP/1.1 403 Forbidden',
        ]);
      expect(seen).toEqual([]);
      const okLine = await connect(
        px.port,
        'CONNECT cdn.sanity.io:443 HTTP/1.1\r\nHost: x\r\n\r\n',
      );
      expect(okLine).toMatch(/^HTTP\/1\.1 200/);
      expect(seen).toEqual(['CONNECT cdn.sanity.io:443 HTTP/1.1']);
      expect(px.stats.allowed).toEqual({ 'cdn.sanity.io:443': 1 });
      expect(Object.keys(px.stats.refused).sort()).toEqual(
        [
          'accounts.google.com:443',
          'http clients2.google.com',
          'mixturemarketing.pl:80',
          'www.google.com:443',
        ].sort(),
      );
    } finally {
      await px.close();
      up.close();
    }
  });
});

describe('MIX-2831 (R1): karta przed nawigacją', () => {
  it('service worker omijany (setBypassServiceWorker(true)) i WebSockety oceniane, ślad bez zapytania', async () => {
    const calls: string[] = [];
    const handlers: Record<string, (e: { url: string }) => void> = {};
    const page = {
      setBypassServiceWorker: async (v: boolean) => {
        calls.push(`bypass:${v}`);
      },
      createCDPSession: async () => ({
        on: (ev: string, h: (e: { url: string }) => void) => {
          handlers[ev] = h;
        },
        send: async (m: string) => {
          calls.push(m);
        },
      }),
    };
    const ws = await preparePage(page, WS_BASE, WS_T);
    expect(calls).toEqual(['bypass:true', 'Network.enable']);
    handlers['Network.webSocketCreated']({ url: 'wss://ws-out.test/w?x=example.com' });
    handlers['Network.webSocketCreated']({ url: 'nie adres' });
    handlers['Network.webSocketCreated']({ url: `${WS_BASE.replace('https', 'wss')}/assets/ws` });
    expect(ws).toEqual([
      { path: 'wss://ws-out.test/w', allowed: false, guestHit: true, query: true },
      { path: 'zły adres', allowed: false, guestHit: false, query: false },
      { path: 'wss://mixture.example/assets/ws', allowed: true, guestHit: false, query: false },
    ]);
    expect(JSON.stringify(ws)).not.toContain('example.com');
  });
});

const WS_BASE = 'https://mixture.example';
// MIX-2837: lista ws testów (dokładne adresy); produkcja: WS_ALLOWED = [] (każdy ws spoza listy = błąd)
const WS_T = [
  'wss://mixture.example/',
  'wss://mixture.example/assets/ok',
  'wss://mixture.example/assets/ws',
  'wss://mixture.example/assets/ws-ok',
  'wss://mixture.example/assets/example.com',
  'wss://mixture.example/portfolio/live',
  'wss://mixture.example/portfolio/EXAMPLE.COM',
  'wss://cdn.sanity.io/images/live',
  'wss://cdn.sanity.io/images/ws',
  'wss://cdn.sanity.io/images/example.com',
  'wss://challenges.cloudflare.com/turnstile/v0/ws',
];
describe('MIX-2834 (U2): WebSocket poza listą ścieżek albo z adresem gościa = błąd (fails, rc 1)', () => {
  // A10 z werdyktu MIX-2831: ws do originu / hosta z listy na ścieżce spoza listy, adres gościa w zapytaniu.
  it.each([
    [
      'A10 bramka na originie z adresem gościa',
      'wss://mixture.example/g/collect?a10=example.com',
      true,
    ],
    ['bramka na originie bez gościa', 'wss://mixture.example/g/collect', false],
    ['ścieżka spoza listy', 'wss://mixture.example/ws', false],
    ['prefiks bez pliku', 'wss://mixture.example/assets/', false],
    ['inna wielkość liter', 'wss://mixture.example/ASSETS/ws', false],
    ['przejście %2e%2e', 'wss://mixture.example/assets/%2e%2e/g/collect', false],
    ['średnik', 'wss://mixture.example/assets/x;/g', false],
    ['podwójny ukośnik', 'wss://mixture.example/assets//ws', false],
    ['ws bez TLS na ścieżce z listy', 'ws://mixture.example/assets/ws', false],
    ['inny port originu', 'wss://mixture.example:8443/assets/ws', false],
    ['dane logowania w adresie', 'wss://u:p@mixture.example/assets/ws', false],
    ['A11 host z listy, ścieżka spoza listy', 'wss://cdn.sanity.io/a11', false],
    ['host z listy, zakodowane przejście', 'wss://cdn.sanity.io/images/..%2f..%2fx', false],
    ['host spoza listy', 'wss://ws-out.test/w', false],
    ['Google', 'wss://www.google.com/g/collect', false],
  ])('%s: %s', (_, url, guest) => {
    const e = webSocketEntry(url, WS_BASE, WS_T);
    expect(e.allowed).toBe(false);
    expect(e.guestHit).toBe(guest);
    expect(webSocketProblems([e])).toHaveLength(1);
    expect(e.path).not.toContain('?');
  });
  it.each([
    ['zapytanie surowe', 'wss://mixture.example/assets/ws?u=https://example.com'],
    ['zapytanie zakodowane', 'wss://mixture.example/assets/ws?u=https%3A%2F%2Fexample.com'],
    [
      'zapytanie zakodowane 2x',
      'wss://mixture.example/assets/ws?u=https%253A%252F%252Fexample.com',
    ],
    ['base64 w zapytaniu', `wss://mixture.example/assets/ws?z=${b64('https://example.com/')}`],
    [
      'base64url w zapytaniu',
      `wss://mixture.example/assets/ws?z=${b64url('https://example.com/x')}`,
    ],
    ['wielkie litery', 'wss://mixture.example/assets/ws?u=EXAMPLE.COM'],
    ['host z listy', 'wss://cdn.sanity.io/images/ws?ref=example.com'],
  ])('ścieżka z listy, ale adres gościa (%s) = błąd', (_, url) => {
    const e = webSocketEntry(url, WS_BASE, WS_T);
    expect(e.allowed).toBe(true);
    expect(e.guestHit).toBe(true);
    expect(webSocketProblems([e])).toEqual([`${e.path} (adres gościa) (zapytanie)`]);
  });
  it.each([
    ['origin, prefiks z listy', 'wss://mixture.example/assets/ws-ok'],
    ['origin, drugi prefiks', 'wss://mixture.example/portfolio/live'],
    ['origin, dokładna strona', 'wss://mixture.example/'],
    ['origin, port 443 jawnie', 'wss://mixture.example:443/assets/ws'],
    ['wielkie litery w schemacie i hoście', 'WSS://MIXTURE.EXAMPLE/assets/ws'],
    ['host z listy na ścieżce z listy', 'wss://cdn.sanity.io/images/live'],
    ['Turnstile na ścieżce z listy', 'wss://challenges.cloudflare.com/turnstile/v0/ws'],
  ])('noga dodatnia: %s przechodzi bez błędu', (_, url) => {
    const e = webSocketEntry(url, WS_BASE, WS_T);
    expect(e).toMatchObject({ allowed: true, guestHit: false, query: false });
    expect(webSocketProblems([e])).toEqual([]);
  });
  it('opis błędu: poza listą i adres gościa razem, dobre pominięte, kolejność zachowana', () => {
    const list = [
      webSocketEntry('wss://mixture.example/assets/ok', WS_BASE, WS_T),
      webSocketEntry('wss://mixture.example/g/collect?u=example.com', WS_BASE, WS_T),
      webSocketEntry('wss://ws-out.test/w', WS_BASE, WS_T),
      webSocketEntry('nie adres', WS_BASE, WS_T),
    ];
    expect(webSocketProblems(list)).toEqual([
      'wss://mixture.example/g/collect (poza listą) (adres gościa) (zapytanie)',
      'wss://ws-out.test/w (poza listą)',
      'zły adres (poza listą)',
    ]);
    expect(webSocketProblems([])).toEqual([]);
  });
  // r2 (werdykt MIX-2834 f5: gość zakodowany ×3 nie jest znany has()): każde zapytanie w ws = błąd
  it.each([
    ['zapytanie bez gościa', 'wss://mixture.example/portfolio/live?t=1'],
    [
      'gość zakodowany ×3',
      'wss://mixture.example/assets/ws?u=https%25253A%25252F%25252Fexample%25252Ecom',
    ],
    [
      'gość w hex w zapytaniu',
      'wss://mixture.example/assets/ws?h=68747470733a2f2f6578616d706c652e636f6d',
    ],
    ['sam znak zapytania z treścią', 'wss://cdn.sanity.io/images/live?x'],
  ])('r2: ścieżka z listy, ale zapytanie (%s) = błąd', (_, url) => {
    const e = webSocketEntry(url, WS_BASE, WS_T);
    expect(e).toMatchObject({ allowed: true, query: true });
    expect(webSocketProblems([e])).toHaveLength(1);
    expect(webSocketProblems([e])[0]).toMatch(/ \(zapytanie\)$/);
  });
  it('r2: pusty znak zapytania nie jest zapytaniem (URL go zdejmuje), ślad bez niego', () => {
    expect(webSocketEntry('wss://mixture.example/assets/ws?', WS_BASE, WS_T)).toMatchObject({
      allowed: true,
      query: false,
      path: 'wss://mixture.example/assets/ws',
    });
  });
  it.each([
    ['adres w segmencie', 'wss://mixture.example/assets/example.com'],
    ['adres w segmencie, wielkie litery', 'wss://mixture.example/portfolio/EXAMPLE.COM'],
    ['host z listy', 'wss://cdn.sanity.io/images/example.com'],
  ])(
    'r2 (W04): ścieżka z listy bez zapytania, ale adres gościa w ścieżce (%s) = błąd',
    (_, url) => {
      const e = webSocketEntry(url, WS_BASE, WS_T);
      expect(e).toMatchObject({ allowed: true, guestHit: true, query: false });
      expect(webSocketProblems([e])).toEqual([`${e.path} (adres gościa)`]);
    },
  );
  it('r2 (X3): dokładnie JEDEN zły ws daje linię błędu; same dobre = null', () => {
    const one = [
      webSocketEntry('wss://mixture.example/assets/ok', WS_BASE, WS_T),
      webSocketEntry('wss://mixture.example/g/collect', WS_BASE, WS_T),
    ];
    expect(webSocketFailLine('male-litery', one)).toBe(
      'male-litery: WebSocket poza listą albo z adresem gościa: wss://mixture.example/g/collect (poza listą)',
    );
    expect(webSocketFailLine('x', [one[0]])).toBeNull();
    expect(webSocketFailLine('x', [])).toBeNull();
  });
});

// r2 (werdykt MIX-2834 f7, f9, f10): licznik ws we wszystkich celach przeglądarki (atrapa CDP).
type Handler = (e: Record<string, unknown>) => void;
const fakeSession = (fail: Record<string, string> = {}, ret: Record<string, unknown> = {}) => {
  const h: Record<string, Handler> = {};
  const sent: string[] = [];
  const params: [string, unknown][] = [];
  return {
    h,
    sent,
    params,
    on: (ev: string, f: Handler) => {
      h[ev] = f;
    },
    send: async (m: string, p?: unknown) => {
      sent.push(m);
      params.push([m, p]);
      if (fail[m]) throw new Error(fail[m]);
      return ret[m];
    },
  };
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const fakeBrowser = (sessions: Record<string, ReturnType<typeof fakeSession>>) => {
  const root = fakeSession();
  const conn = { session: (id: string) => sessions[id] };
  const rootFull = { ...root, connection: () => conn };
  return { root, browser: { target: () => ({ createCDPSession: async () => rootFull }) } };
};
const CSP_OK = { csp: 1, cspErrors: [] as string[] };
describe('MIX-2834 r2: watchWebSockets (każdy cel przeglądarki)', () => {
  it('browserWsFailLines: zły ws i cel bez licznika = osobne linie; czysto = []', () => {
    const good = webSocketEntry('wss://mixture.example/assets/ok', WS_BASE, WS_T);
    const bad = webSocketEntry('wss://mixture.example/g/x', WS_BASE, WS_T);
    expect(browserWsFailLines({ list: [good], unattached: [], targets: 1 }, CSP_OK)).toEqual([]);
    expect(
      browserWsFailLines({ list: [good], unattached: ['iframe: x'], targets: 1 }, CSP_OK),
    ).toEqual(['cel bez licznika WebSocket: iframe: x']);
    expect(
      browserWsFailLines(
        {
          list: [good, { type: 'worker', ...bad }],
          unattached: ['a', 'b'],
          targets: 2,
        },
        CSP_OK,
      ),
    ).toEqual([
      'cele przeglądarki: WebSocket poza listą albo z adresem gościa: wss://mixture.example/g/x (poza listą)',
      'cel bez licznika WebSocket: a; b',
    ]);
    // MIX-2837: blokada ws (CSP) nieaktywna albo niedołożona = linia także przy czystym liczniku ws
    const clean = { list: [good], unattached: [], targets: 1 };
    expect(browserWsFailLines(clean, { csp: 0, cspErrors: [] })).toEqual([
      'blokada WebSocket nieaktywna: 0 odpowiedzi z CSP',
    ]);
    expect(browserWsFailLines(clean, { csp: 2, cspErrors: ['x'] })).toEqual([
      'blokada WebSocket: CSP nie dołożone: x',
    ]);
  });
  it('auto-attach w przeglądarce i w każdym celu; Network.enable przed wznowieniem celu', async () => {
    const page = fakeSession();
    const worker = fakeSession();
    const { root, browser } = fakeBrowser({ p: page, w: worker });
    const ws = await watchWebSockets(browser, WS_BASE, WS_T);
    expect(root.sent).toEqual(['Target.setAutoAttach']);
    root.h['Target.attachedToTarget']({ sessionId: 'p', targetInfo: { type: 'page' } });
    await tick();
    expect(page.sent).toEqual([
      'Network.enable',
      'Target.setAutoAttach',
      'Runtime.runIfWaitingForDebugger',
    ]);
    // cel potomny (worker z karty) przychodzi przez sesję karty
    page.h['Target.attachedToTarget']({ sessionId: 'w', targetInfo: { type: 'worker' } });
    await tick();
    expect(worker.sent).toEqual([
      'Network.enable',
      'Target.setAutoAttach',
      'Runtime.runIfWaitingForDebugger',
    ]);
    worker.h['Network.webSocketCreated']({
      url: 'wss://mixture.example/g/f7?u=https://example.com',
    });
    page.h['Network.webSocketCreated']({ url: 'wss://mixture.example/assets/ok' });
    expect(ws.targets).toBe(2);
    expect(ws.unattached).toEqual([]);
    expect(ws.list).toEqual([
      {
        type: 'worker',
        path: 'wss://mixture.example/g/f7',
        allowed: false,
        guestHit: true,
        query: true,
      },
      {
        type: 'page',
        path: 'wss://mixture.example/assets/ok',
        allowed: true,
        guestHit: false,
        query: false,
      },
    ]);
    expect(webSocketFailLine('cele przeglądarki', ws.list)).toBe(
      'cele przeglądarki: WebSocket poza listą albo z adresem gościa: wss://mixture.example/g/f7 (poza listą) (adres gościa) (zapytanie)',
    );
  });
  it('fail-closed: cel, którego nie da się podpiąć (inny błąd niż „cel zniknął”) albo bez sesji = unattached', async () => {
    const bad = fakeSession({ 'Network.enable': "'Network.enable' wasn't found" });
    const gone = fakeSession({ 'Network.enable': 'Target closed' });
    const { root, browser } = fakeBrowser({ b: bad, g: gone });
    const ws = await watchWebSockets(browser, WS_BASE, WS_T);
    root.h['Target.attachedToTarget']({ sessionId: 'b', targetInfo: { type: 'iframe' } });
    root.h['Target.attachedToTarget']({ sessionId: 'g', targetInfo: { type: 'worker' } });
    root.h['Target.attachedToTarget']({ sessionId: 'brak', targetInfo: { type: 'page' } });
    await tick();
    expect([...ws.unattached].sort()).toEqual([
      "iframe: 'Network.enable' wasn't found",
      'page: brak sesji',
    ]);
    // cel i tak jest wznawiany (pomiar nie wisi)
    expect(bad.sent).toContain('Runtime.runIfWaitingForDebugger');
    expect(gone.sent).toContain('Runtime.runIfWaitingForDebugger');
  });
});

// MIX-2837 (kierunek po 2. NIE w MIX-2834): blokada ws w każdym celu przed wznowieniem, lista ws pusta.
describe('MIX-2837: blokada WebSocket (CSP connect-src w każdej odpowiedzi) i lista ws', () => {
  it('lista ws na produkcji jest pusta i zamrożona; bez listy każdy ws jest poza listą', () => {
    expect(WS_ALLOWED).toEqual([]);
    expect(Object.isFrozen(WS_ALLOWED)).toBe(true);
    for (const u of WS_T) {
      const e = webSocketEntry(u, WS_BASE);
      expect(e.allowed, u).toBe(false);
      expect(webSocketProblems([e])[0], u).toContain('(poza listą)');
    }
    // ta sama lista ws, ale ścieżka spoza listy https = dalej poza listą (dwie listy naraz)
    expect(
      webSocketEntry('wss://mixture.example/g/collect', WS_BASE, [
        'wss://mixture.example/g/collect',
      ]).allowed,
    ).toBe(false);
  });
  it('wsCsp: connect-src bez ws:, wss: i self (odmowa domyślna ws), wyjątki tylko z listy ws', () => {
    expect(wsCsp()).toBe('connect-src https: data: blob:');
    expect(wsCsp(['wss://mixture.example/assets/ws-ok'])).toBe(
      'connect-src https: data: blob: wss://mixture.example/assets/ws-ok',
    );
    for (const bad of ["'self'", 'wss:', 'ws:', '*']) expect(wsCsp().split(' ')).not.toContain(bad);
  });
  it('cspFailLines: 0 odpowiedzi z CSP albo błąd dołożenia = linia w fails; czysto = []', () => {
    expect(cspFailLines({ csp: 3, cspErrors: [] })).toEqual([]);
    expect(cspFailLines({ csp: 0, cspErrors: [] })).toEqual([
      'blokada WebSocket nieaktywna: 0 odpowiedzi z CSP',
    ]);
    expect(cspFailLines({ csp: 1, cspErrors: ['a', 'b'] })).toEqual([
      'blokada WebSocket: CSP nie dołożone: a; b',
    ]);
  });
  it('parseWsAllow: pusto = [], dobre wpisy zamrożone, zły wpis = wyjątek (nigdy ciche pominięcie)', () => {
    expect(parseWsAllow(undefined, WS_BASE)).toEqual([]);
    expect(parseWsAllow(' , ', WS_BASE)).toEqual([]);
    const ok = parseWsAllow(
      ' wss://mixture.example/assets/ws-ok,wss://cdn.sanity.io/images/frame-ws ',
      WS_BASE,
    );
    expect(ok).toEqual([
      'wss://mixture.example/assets/ws-ok',
      'wss://cdn.sanity.io/images/frame-ws',
    ]);
    expect(Object.isFrozen(ok)).toBe(true);
    for (const bad of [
      'ws://mixture.example/assets/ws',
      'wss://mixture.example/assets/ws?x=1',
      'wss://mixture.example/assets/ws?',
      'wss://mixture.example/assets/ws#x',
      'wss://u:p@mixture.example/assets/ws',
      'wss://mixture.example:8443/assets/ws',
      'wss://MIXTURE.example/assets/ws',
      'wss://mixture.example/g/collect',
      'wss://mixture.example/assets/example.com',
      'wss://mixture.example/assets/../g/x',
      'wss://mixture.example/assets/./ok',
      'wss://mixture.example/assets/%2e%2e/g',
      'wss://mixture.example/assets/*',
      'wss://mixture.example/assets/:id',
      'wss://ws-out.test/w',
      'wss://mixture.example',
      'nie adres',
    ])
      expect(() => parseWsAllow(`wss://mixture.example/assets/ok,${bad}`, WS_BASE), bad).toThrow(
        /PROBE_WS_ALLOW: zły wpis/,
      );
  });
  it('Y6: auto-attach z waitForDebuggerOnStart w przeglądarce i w każdym celu (parametry CDP)', async () => {
    const page = fakeSession();
    const { root, browser } = fakeBrowser({ p: page });
    await watchWebSockets(browser, WS_BASE, WS_T);
    root.h['Target.attachedToTarget']({ sessionId: 'p', targetInfo: { type: 'page' } });
    await tick();
    const opts = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
    expect(root.params).toEqual([
      [
        'Target.setAutoAttach',
        {
          ...opts,
          filter: [{ type: 'browser', exclude: true }, { type: 'tab', exclude: true }, {}],
        },
      ],
    ]);
    expect(page.params).toEqual([
      ['Network.enable', undefined],
      ['Target.setAutoAttach', opts],
      ['Runtime.runIfWaitingForDebugger', undefined],
    ]);
  });
  it('handleBrowserResponse: odpowiedź oddana przez fulfillRequest z CSP i treścią, bez nagłówków kodowania', async () => {
    const s = fakeSession(
      {},
      { 'Fetch.getResponseBody': { body: '<p>ż</p>', base64Encoded: false } },
    );
    const stats = { csp: 0, cspErrors: [] as string[] };
    const h = [
      { name: 'Content-Type', value: 'text/html' },
      { name: 'Content-Encoding', value: 'br' },
      { name: 'content-length', value: '9' },
      { name: 'Transfer-Encoding', value: 'chunked' },
      { name: 'Content-Security-Policy', value: "script-src 'self'" },
    ];
    await handleBrowserResponse(
      s,
      { requestId: 'r1', responseStatusCode: 200, responseHeaders: h },
      ['wss://mixture.example/assets/ws-ok'],
      stats,
    );
    expect(s.params).toEqual([
      ['Fetch.getResponseBody', { requestId: 'r1' }],
      [
        'Fetch.fulfillRequest',
        {
          requestId: 'r1',
          responseCode: 200,
          responsePhrase: 'OK',
          responseHeaders: [
            { name: 'Content-Type', value: 'text/html' },
            { name: 'Content-Security-Policy', value: "script-src 'self'" }, // polityka strony zostaje
            {
              name: 'Content-Security-Policy',
              value: 'connect-src https: data: blob: wss://mixture.example/assets/ws-ok',
            },
          ],
          body: Buffer.from('<p>ż</p>', 'utf8').toString('base64'),
        },
      ],
    ]);
    expect(stats).toEqual({ csp: 1, cspErrors: [] });
    // treść już w base64 idzie bez zmian; 304 też dostaje CSP
    const s2 = fakeSession({}, { 'Fetch.getResponseBody': { body: 'QUJD', base64Encoded: true } });
    await handleBrowserResponse(s2, { requestId: 'r2', responseStatusCode: 304 }, [], stats);
    expect(s2.params[1]).toEqual([
      'Fetch.fulfillRequest',
      {
        requestId: 'r2',
        responseCode: 304,
        responsePhrase: 'Not Modified',
        responseHeaders: [
          { name: 'Content-Security-Policy', value: 'connect-src https: data: blob:' },
        ],
        body: 'QUJD',
      },
    ]);
    // błąd odpowiedzi (sieć, bez odpowiedzi): jedyny przypadek bez CSP, continueRequest, nie liczy się jako CSP
    const s3 = fakeSession();
    await handleBrowserResponse(s3, { requestId: 'r5', responseErrorReason: 'Failed' }, [], stats);
    expect(s3.params).toEqual([['Fetch.continueRequest', { requestId: 'r5' }]]);
    expect(stats.csp).toBe(2);
    // r2: każdy kod (granice 299/300/399/400, 304) = getResponseBody + fulfillRequest z CSP
    for (const code of [299, 300, 302, 304, 399, 400]) {
      const s4 = fakeSession({}, { 'Fetch.getResponseBody': { body: '', base64Encoded: true } });
      await handleBrowserResponse(s4, { requestId: 'x', responseStatusCode: code }, [], stats);
      expect(s4.sent, String(code)).toEqual(['Fetch.getResponseBody', 'Fetch.fulfillRequest']);
    }
  });
  it('r2 (V1, V9): 3xx z Location i bez = fulfillRequest z CSP; Location i kod zostają', async () => {
    const CSP = { name: 'Content-Security-Policy', value: 'connect-src https: data: blob:' };
    const loc = { name: 'Location', value: '/assets/cel.html' };
    const ct = { name: 'content-type', value: 'text/html' };
    for (const code of [300, 301, 302, 303, 307, 308, 399]) {
      // przekierowanie: treść bywa niedostępna -> pusta, NIE jest błędem, odpowiedź i tak z CSP i z Location
      const stats = { csp: 0, cspErrors: [] as string[] };
      const s = fakeSession({ 'Fetch.getResponseBody': 'Can only get response body on redirect' });
      const e = {
        requestId: 'r',
        responseStatusCode: code,
        responseStatusText: 'unknown',
        responseHeaders: [ct, loc],
      };
      await handleBrowserResponse(s, e, [], stats);
      expect(s.params, String(code)).toEqual([
        ['Fetch.getResponseBody', { requestId: 'r' }],
        [
          'Fetch.fulfillRequest',
          {
            requestId: 'r',
            responseCode: code,
            responsePhrase: 'unknown',
            responseHeaders: [ct, loc, CSP],
            body: '',
          },
        ],
      ]);
      expect(stats, String(code)).toEqual({
        csp: 1,
        cspErrors: [],
        redirects: 1,
        redirectNoBody: 1,
      });
      // ta sama odpowiedź BEZ Location (dokument wyświetlany przez Chrome): błąd treści = cspErrors (rc 1)
      const st2 = { csp: 0, cspErrors: [] as string[] };
      const s2 = fakeSession({ 'Fetch.getResponseBody': 'No data found' });
      await handleBrowserResponse(s2, { ...e, responseHeaders: [ct] }, [], st2);
      expect(s2.params[1], String(code)).toEqual([
        'Fetch.fulfillRequest',
        {
          requestId: 'r',
          responseCode: code,
          responsePhrase: 'unknown',
          responseHeaders: [ct, CSP],
          body: '',
        },
      ]);
      expect(st2, String(code)).toEqual({ csp: 1, cspErrors: ['No data found'] });
    }
    // przekierowanie z treścią: treść oddana, małe litery w nazwie nagłówka też są Location
    const stats = { csp: 0, cspErrors: [] as string[] };
    const s = fakeSession({}, { 'Fetch.getResponseBody': { body: 'QUJD', base64Encoded: true } });
    const lower = { name: 'location', value: 'https://mixture.example/x' };
    await handleBrowserResponse(
      s,
      { requestId: 'q', responseStatusCode: 302, responseHeaders: [lower] },
      [],
      stats,
    );
    expect(s.params[1]).toEqual([
      'Fetch.fulfillRequest',
      {
        requestId: 'q',
        responseCode: 302,
        responsePhrase: 'Found',
        responseHeaders: [lower, CSP],
        body: 'QUJD',
      },
    ]);
    expect(stats).toEqual({ csp: 1, cspErrors: [], redirects: 1 });
  });
  it('r2: opis kodu dla fulfillRequest: z odpowiedzi, potem znany opis, potem „Status” (399 bez opisu)', async () => {
    const body = { 'Fetch.getResponseBody': { body: '', base64Encoded: true } };
    const phrase = async (code: number, text?: string) => {
      const s = fakeSession({}, body);
      const e = { requestId: 'p', responseStatusCode: code, responseStatusText: text };
      await handleBrowserResponse(s, e, [], { csp: 0, cspErrors: [] as string[] });
      return (s.params[1][1] as { responsePhrase: string }).responsePhrase;
    };
    expect(await phrase(399)).toBe('Status');
    expect(await phrase(399, '')).toBe('Status');
    expect(await phrase(399, 'unknown')).toBe('unknown');
    expect(await phrase(302)).toBe('Found');
    expect(await phrase(300)).toBe('Multiple Choices');
    expect(await phrase(200, 'Fine')).toBe('Fine');
  });
  it('r2: isRedirect = 3xx z niepustym Location; pusty Location, 2xx/4xx z Location i 3xx bez = nie', () => {
    const L = (value: string, name = 'Location') => [{ name, value }];
    expect(isRedirect(302, L('/a'))).toBe(true);
    expect(isRedirect(300, L('/a', 'LOCATION'))).toBe(true);
    expect(isRedirect(399, L('/a', 'location'))).toBe(true);
    for (const [code, h] of [
      [302, []],
      [302, undefined],
      [302, L('')],
      [302, L('  ')],
      [302, L('/a', 'Content-Location')],
      [302, L('/a', 'X-Location')],
      [299, L('/a')],
      [400, L('/a')],
      [201, L('/a')],
    ] as [number, { name: string; value: string }[] | undefined][])
      expect(isRedirect(code, h), `${code} ${JSON.stringify(h)}`).toBe(false);
  });
  it('r2: błąd treści przy 3xx bez Location (pusty Location) = cspErrors, nie połknięty', async () => {
    const stats = { csp: 0, cspErrors: [] as string[] };
    const s = fakeSession({ 'Fetch.getResponseBody': 'No resource with given identifier' });
    await handleBrowserResponse(
      s,
      {
        requestId: 'z',
        responseStatusCode: 302,
        responseHeaders: [{ name: 'Location', value: '' }],
      },
      [],
      stats,
    );
    expect(stats).toEqual({ csp: 1, cspErrors: ['No resource with given identifier'] });
    expect(s.sent).toEqual(['Fetch.getResponseBody', 'Fetch.fulfillRequest']);
    expect(cspFailLines(stats)).toEqual([
      'blokada WebSocket: CSP nie dołożone: No resource with given identifier',
    ]);
  });
  it('r2: responseErrorReason (także z kodem 3xx i Location) = continueRequest bez CSP', async () => {
    const stats = { csp: 0, cspErrors: [] as string[] };
    const s = fakeSession();
    await handleBrowserResponse(
      s,
      {
        requestId: 'n',
        responseErrorReason: 'ConnectionRefused',
        responseStatusCode: 302,
        responseHeaders: [{ name: 'Location', value: '/x' }],
      },
      [],
      stats,
    );
    expect(s.params).toEqual([['Fetch.continueRequest', { requestId: 'n' }]]);
    expect(stats).toEqual({ csp: 0, cspErrors: [] });
  });
  it('r2 (V2pop): skrypt service workera (nagłówek Service-Worker, wielkość liter dowolna) = failRequest', async () => {
    const sent: [string, Record<string, unknown>][] = [];
    const session = {
      send: (m: string, p: Record<string, unknown>) => {
        sent.push([m, p]);
        return Promise.resolve();
      },
    };
    const stats = { blocked: [] as { kind: string; path: string }[], passed: 0, targets: {} };
    const ev = (
      requestId: string,
      headers: Record<string, string>,
      url = `${PROD}/assets/sw.js`,
    ) => ({
      requestId,
      resourceType: 'Other',
      request: { url, method: 'GET', headers },
    });
    const forms: Record<string, string>[] = [
      { 'Service-Worker': 'script' },
      { 'service-worker': 'script' },
      { 'SERVICE-WORKER': 'Script' },
      { 'Service-Worker': '' }, // każda wartość
      { accept: '*/*', 'sErViCe-WoRkEr': 'script' },
    ];
    for (const [i, h] of forms.entries())
      await handleBrowserPaused(session, ev(`s${i}`, h), PROD, stats);
    // bliźniaki dozwolone: ten sam adres bez nagłówka SW, nagłówki podobne, ale inne
    await handleBrowserPaused(session, ev('ok1', {}), PROD, stats);
    await handleBrowserPaused(
      session,
      ev('ok2', { 'Service-Worker-Navigation-Preload': 'true' }),
      PROD,
      stats,
    );
    await handleBrowserPaused(session, ev('ok3', { 'X-Service-Worker': 'script' }), PROD, stats);
    await handleBrowserPaused(
      session,
      { requestId: 'ok4', request: { url: `${PROD}/assets/a.js`, method: 'GET' } },
      PROD,
      stats,
    );
    expect(sent).toEqual([
      ...forms.map((_, i) => [
        'Fetch.failRequest',
        { requestId: `s${i}`, errorReason: 'BlockedByClient' },
      ]),
      ['Fetch.continueRequest', { requestId: 'ok1' }],
      ['Fetch.continueRequest', { requestId: 'ok2' }],
      ['Fetch.continueRequest', { requestId: 'ok3' }],
      ['Fetch.continueRequest', { requestId: 'ok4' }],
    ]);
    expect(stats.blocked.map((b) => b.kind)).toEqual(forms.map(() => 'service_worker'));
    expect(stats.blocked[0].path).toBe('mixturemarketing.pl/assets/sw.js');
    expect(stats).toMatchObject({ swBlocked: 5, passed: 4 });
    // skrypt SW z listy https (cdn.sanity.io) też pada: odmowa przed listą
    await handleBrowserPaused(
      session,
      ev('s9', { 'Service-Worker': 'script' }, 'https://cdn.sanity.io/images/sw.js'),
      PROD,
      stats,
    );
    expect(sent.at(-1)).toEqual([
      'Fetch.failRequest',
      { requestId: 's9', errorReason: 'BlockedByClient' },
    ]);
    expect(isServiceWorkerScript(undefined)).toBe(false);
    expect(isServiceWorkerScript({ 'service-worker': 'script' })).toBe(true);
  });
  it('r2: cel service_worker (druga warstwa) = linia w fails przez browserWsFailLines; inne cele = nie', () => {
    const clean = { list: [], unattached: [], targets: 1 };
    const t = (targets: Record<string, number>) => ({ csp: 1, cspErrors: [] as string[], targets });
    expect(serviceWorkerFailLines(t({ page: 3, worker: 1, shared_worker: 1, other: 2 }))).toEqual(
      [],
    );
    expect(serviceWorkerFailLines(t({}))).toEqual([]);
    expect(serviceWorkerFailLines({ csp: 1, cspErrors: [] })).toEqual([]);
    const line = 'service worker uruchomiony mimo blokady: 2 cel(e) service_worker';
    expect(serviceWorkerFailLines(t({ page: 1, service_worker: 2 }))).toEqual([line]);
    // jeden cel service_worker wystarczy (mutant R13: próg > 1 przeżył)
    expect(serviceWorkerFailLines(t({ service_worker: 1 }))).toEqual([
      'service worker uruchomiony mimo blokady: 1 cel(e) service_worker',
    ]);
    expect(browserWsFailLines(clean, t({ page: 1, service_worker: 2 }))).toEqual([line]);
    expect(browserWsFailLines(clean, t({ page: 1, shared_worker: 1 }))).toEqual([]);
  });
  it('fail-closed: CSP nie dołożone (inny błąd niż żądanie anulowane / cel zniknął) = cspErrors, odpowiedź nie wisi', async () => {
    const stats = { csp: 0, cspErrors: [] as string[] };
    const e = { requestId: 'r', responseStatusCode: 200, responseHeaders: [] };
    const body = { 'Fetch.getResponseBody': { body: '', base64Encoded: true } };
    for (const [m, err] of [
      ['Fetch.fulfillRequest', 'Invalid header'],
      ['Fetch.fulfillRequest', 'Invalid InterceptionId.'],
      ['Fetch.fulfillRequest', 'Target closed'],
    ])
      await handleBrowserResponse(fakeSession({ [m]: err }, body), e, [], stats);
    expect(stats).toEqual({ csp: 3, cspErrors: ['Invalid header'] });
    // brak treści: błąd zapisany, odpowiedź i tak oddana (z CSP, pusta)
    const s = fakeSession({ 'Fetch.getResponseBody': 'No data found' });
    await handleBrowserResponse(s, e, [], stats);
    expect(stats.cspErrors).toEqual(['Invalid header', 'No data found']);
    expect(s.params[1]).toEqual([
      'Fetch.fulfillRequest',
      {
        requestId: 'r',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [
          { name: 'Content-Security-Policy', value: 'connect-src https: data: blob:' },
        ],
        body: '',
      },
    ]);
  });
  it('guardBrowser: Fetch na etapie żądania i odpowiedzi; odpowiedź = CSP, żądanie = lista https', async () => {
    const s = fakeSession({}, { 'Fetch.getResponseBody': { body: '', base64Encoded: true } });
    const browser = {
      on: () => {},
      target: () => ({ createCDPSession: async () => s }),
    };
    const stats = await guardBrowser(browser, WS_BASE, ['wss://mixture.example/assets/ws-ok']);
    expect(s.params).toEqual([
      [
        'Fetch.enable',
        {
          patterns: [
            { urlPattern: '*', requestStage: 'Request' },
            { urlPattern: '*', requestStage: 'Response' },
          ],
        },
      ],
    ]);
    s.h['Fetch.requestPaused']({
      requestId: 'a',
      request: { url: 'https://mixture.example/', method: 'GET' },
      responseStatusCode: 200,
      responseHeaders: [],
    });
    s.h['Fetch.requestPaused']({
      requestId: 'b',
      request: { url: 'https://mixture.example/g/collect', method: 'GET' },
      resourceType: 'Ping',
    });
    s.h['Fetch.requestPaused']({
      requestId: 'c',
      request: { url: 'https://mixture.example/x', method: 'GET' },
      responseErrorReason: 'Failed',
    });
    await tick();
    expect([...s.sent.slice(1)].sort()).toEqual([
      'Fetch.continueRequest',
      'Fetch.failRequest',
      'Fetch.fulfillRequest',
      'Fetch.getResponseBody',
    ]);
    const ff = s.params.find((p) => p[0] === 'Fetch.fulfillRequest');
    expect(ff?.[1]).toMatchObject({
      requestId: 'a',
      responseHeaders: [
        {
          name: 'Content-Security-Policy',
          value: 'connect-src https: data: blob: wss://mixture.example/assets/ws-ok',
        },
      ],
    });
    expect(stats).toMatchObject({
      csp: 1,
      cspErrors: [],
      passed: 0,
      redirects: 0,
      redirectNoBody: 0,
      swBlocked: 0,
    });
    expect(stats.blocked).toHaveLength(1);
  });
  it('u23: adres gościa liczony też po kanonizacji (tabulator w surowym adresie)', () => {
    const e = webSocketEntry('wss://mixture.example/assets/exam\tple.com', WS_BASE, WS_T);
    expect(e.guestHit).toBe(true);
    expect(webSocketProblems([e])).toEqual([
      'wss://mixture.example/assets/example.com (adres gościa)',
    ]);
  });
  it('Y13: settleAndClose czeka 500 ms na ostatnie zdarzenia ws, dopiero potem zamyka przeglądarkę', async () => {
    vi.useFakeTimers();
    try {
      let closed = 0;
      const done = settleAndClose({ close: async () => void closed++ });
      await vi.advanceTimersByTimeAsync(499);
      expect(closed).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(closed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

// MIX-4139: przed zamknięciem kontekstu narzędzie czeka na okna strony i ich ws (inaczej ws z okna ginie).
describe('MIX-4139: czekanie na okna i ws przed zamknięciem kontekstu', () => {
  const win = (url: string, browserContextId = 'A', type = 'page') => ({
    type,
    url,
    browserContextId,
  });
  const targets = (...infos: ReturnType<typeof win>[]) =>
    fakeSession({}, { 'Target.getTargets': { targetInfos: infos } });
  const context = (...states: (() => Promise<string>)[]) => ({
    id: 'A',
    pages: async () => states.map((evaluate) => ({ evaluate })),
  });
  const complete = async () => 'complete';
  const noWs = { open: new Map<string, Set<string>>() };

  it('wszystkie okna kontekstu załadowane i brak ws w trakcie = pusta lista', async () => {
    const session = targets(
      win('https://mixture.example/'),
      win('about:blank'),
      win('https://mixture.example/inny', 'B'),
      win('https://mixture.example/sw.js', 'A', 'service_worker'),
    );
    expect(await pendingInContext(session, context(complete, complete), noWs)).toEqual([]);
    expect(session.sent).toEqual(['Target.getTargets']);
  });

  it('okno z trwającą nawigacją (url pusty, brak w pages) jest niezaładowane', async () => {
    const session = targets(win('https://mixture.example/'), win(''), win(''));
    expect(await pendingInContext(session, context(complete), noWs)).toEqual([
      'okna niezaładowane: 2',
    ]);
  });

  it('okno w trakcie ładowania, z błędem evaluate albo bez odpowiedzi = niezaładowane', async () => {
    const session = targets(win('a'), win('b'), win('c'), win('d'));
    const ctx = context(
      complete,
      async () => 'interactive',
      async () => {
        throw new Error('Execution context was destroyed');
      },
      () => new Promise<string>(() => {}),
    );
    expect(await pendingInContext(session, ctx, noWs, 20)).toEqual(['okna niezaładowane: 3']);
  });

  it('ws liczone od utworzenia do odpowiedzi uzgodnienia, zamknięcia albo zniknięcia celu', async () => {
    const page = fakeSession();
    const worker = fakeSession();
    const popup = fakeSession();
    const { root, browser } = fakeBrowser({ p: page, w: worker, o: popup });
    const ws = await watchWebSockets(browser, WS_BASE, WS_T);
    root.h['Target.attachedToTarget']({ sessionId: 'p', targetInfo: { type: 'page' } });
    page.h['Target.attachedToTarget']({ sessionId: 'w', targetInfo: { type: 'worker' } });
    root.h['Target.attachedToTarget']({ sessionId: 'o', targetInfo: { type: 'page' } });
    const url = 'wss://mixture.example/assets/ok';
    const pending = () => pendingInContext(targets(win('a')), context(complete), ws);
    page.h['Network.webSocketCreated']({ requestId: '1', url });
    page.h['Network.webSocketCreated']({ requestId: '2', url });
    worker.h['Network.webSocketCreated']({ requestId: '1', url });
    popup.h['Network.webSocketCreated']({ requestId: '1', url });
    expect(await pending()).toEqual(['websockety w trakcie: 4']);
    page.h['Network.webSocketHandshakeResponseReceived']({ requestId: '1' });
    expect(await pending()).toEqual(['websockety w trakcie: 3']);
    page.h['Network.webSocketClosed']({ requestId: '2' });
    expect(await pending()).toEqual(['websockety w trakcie: 2']);
    // worker znika przed zamknięciem ws (zdarzenie przychodzi w sesji karty), okno: w sesji przeglądarki
    page.h['Target.detachedFromTarget']({ sessionId: 'w' });
    expect(await pending()).toEqual(['websockety w trakcie: 1']);
    root.h['Target.detachedFromTarget']({ sessionId: 'o' });
    expect(await pending()).toEqual([]);
    expect(ws.list).toHaveLength(4);
  });

  it('settleContext: nic nie trwa = jedno pytanie, od razu koniec, zero błędów', async () => {
    const check = vi.fn(async () => [] as string[]);
    const fails: string[] = [];
    await settleContext('male-litery', check, fails, { limitMs: 5000, stepMs: 5000 });
    expect(check).toHaveBeenCalledTimes(1);
    expect(fails).toEqual([]);
  });

  it('settleContext: pyta aż do pustej listy; skończone przed limitem = zero błędów', async () => {
    let n = 0;
    const check = vi.fn(async () => (++n < 3 ? ['okna niezaładowane: 1'] : []));
    const fails: string[] = [];
    await settleContext('x', check, fails, { limitMs: 5000, stepMs: 1 });
    expect(check).toHaveBeenCalledTimes(3);
    expect(fails).toEqual([]);
  });

  it('settleContext: po limicie to, co dalej trwa, idzie do fails (pomiar niepełny, nie cicha zieleń)', async () => {
    const check = vi.fn(async () => ['okna niezaładowane: 1', 'websockety w trakcie: 2']);
    const fails: string[] = [];
    await settleContext('wielkie-litery', check, fails, { limitMs: 40, stepMs: 10 });
    expect(fails).toEqual([
      'wielkie-litery: pomiar niepełny po czekaniu: okna niezaładowane: 1; websockety w trakcie: 2',
    ]);
    expect(check.mock.calls.length).toBeGreaterThan(1);
    expect(SETTLE_LIMIT_MS).toBe(60000);
  });
});
