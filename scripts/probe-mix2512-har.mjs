#!/usr/bin/env node
// MIX-2512: HAR — czy adres strony gościa z audytu (example.com) trafia do Zaraz/GA4.
// Uwagi U1/U2 weryfikatora MIX-2502. Tylko pomiar, zero zmian w stronie.
//
//   node scripts/probe-mix2512-har.mjs <https://host> <katalog-wyjścia>
//   PROBE_ACCESS_ID_FILE / PROBE_ACCESS_SECRET_FILE: pliki tokenu usługi Cloudflare Access (oba albo żaden;
//   tylko dla Preview *.pages.dev; produkcja bez tokenu).
//   PROBE_WS_ALLOW: (MIX-2837) adresy wss dopuszczone mimo blokady ws, po przecinku; domyślnie pusta (strona
//   nie używa ws). Każdy wpis: wss://host/ścieżka bez zapytania, ścieżka z listy https; zły wpis = rc 2.
//
// Zasady:
// - nagłówki Access idą WYŁĄCZNIE do żądań na origin Preview; do obcych originów są zdejmowane; nigdy nie
//   trafiają do HAR ani na stdout;
// - zgoda analityczna przyjęta w banerze („Akceptuję wszystkie”) na stronie głównej, potem scenariusz;
// - blokada analityki z scripts/lib/prod-safe.mjs (wymóg repo) i druga linia w decideRequest: KAŻDE żądanie
//   analityki (także i.js, s.js?z=, gtm.js) jest ZAPISYWANE (adres, nagłówki, treść), a potem PRZERYWANE;
//   nic nie dochodzi do GA4;
// - lista dozwolonych (MIX-2826): poza originem bazowym tylko ALLOWED_FOREIGN; reszta przerwana i policzona;
// - MIX-2831 (R1-R4 z MIX-2826): origin bazowy tylko ze ścieżkami z BASE_PATHS; ta sama lista na poziomie całej
//   przeglądarki (Fetch: service worker, shared worker, okna, ramki OOPIF); cały ruch Chrome (też WebSocket i jego
//   własne połączenia z Google) idzie przez lokalne proxy z listą hostów (odmowa domyślna); profil Chrome bez UDP
//   WebRTC poza proxy, bez predykcji sieci; DNS w Chrome wyłączony (rozwiązuje tylko proxy);
// - TYLKO ODCZYT: każde żądanie inne niż GET/HEAD (np. POST run_audit, który kreator wysyła sam po wejściu
//   z ?url=) jest przerywane i liczone; na produkcji nic się nie zapisuje;
// - trafienie = „example.com” (bez wielkości liter) w adresie, treści POST albo nagłówku Referer żądania
//   analitycznego: surowo, po 1–2 krotnym dekodowaniu procentowym i w ciągach base64 (Zaraz s.js?z=).
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { createProdSafe, isAnalyticsUrl } from './lib/prod-safe.mjs';

const NEEDLE = 'example.com';
const GUEST = 'https://example.com';
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 MixtureE2E/1';
const DROP_HEADERS = /^(cookie|authorization|cf-access-[a-z-]*|cf_authorization)$/i;

function parse(u) {
  try {
    return new URL(String(u));
  } catch {
    return null;
  }
}

function normPath(p) {
  let cur = p;
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(cur);
      if (d === cur) break;
      cur = d;
    } catch {
      break;
    }
  }
  return cur.toLowerCase().replace(/\/{2,}/g, '/');
}

/** Analityka = to samo co prod-safe (jedno źródło prawdy), tylko dla adresów http(s). */
export function isAnalytics(u) {
  const x = parse(u);
  if (!x || (x.protocol !== 'https:' && x.protocol !== 'http:')) return false;
  return isAnalyticsUrl(x.href);
}

/** Żądanie do Zaraz (ścieżka /cdn-cgi/zaraz/ po normalizacji: wielkość liter, %, //). */
export function isZaraz(u) {
  const x = parse(u);
  return !!x && /^\/cdn-cgi\/zaraz(\/|$)/.test(normPath(x.pathname));
}

/** Wysyłka danych (nie skrypt): Zaraz poza i.js, collect/ccm/pagead/ga-audiences, POST do analityki. */
export function isBeacon(u, method) {
  if (!isAnalytics(u)) return false;
  const p = normPath(parse(u).pathname);
  if (isZaraz(u)) return !/\/i\.js$/.test(p); // s.js?z= niesie stronę i uruchamia narzędzia po stronie serwera
  return (
    String(method).toUpperCase() === 'POST' || /collect|\/ccm\/|\/pagead\/|ga-audiences/.test(p)
  );
}

const ACCESS_HEADER = /^cf-access-/i;

// Nagłówki Access dokładane WYŁĄCZNIE do żądań na dokładnie ten sam origin co Preview (schemat+host+port);
// do każdego innego originu nagłówki Access są zdejmowane, także te już obecne w żądaniu.
export function requestHeaders(url, baseOrigin, reqHeaders, access) {
  const x = parse(url);
  const origin = x && x.protocol === 'https:' ? x.origin : null; // blob:/data: mają origin rodzica
  if (origin !== null && origin !== 'null' && origin === baseOrigin)
    return { ...reqHeaders, ...access };
  const accessNames = new Set(Object.keys(access || {}).map((k) => k.toLowerCase()));
  return Object.fromEntries(
    Object.entries(reqHeaders || {}).filter(
      ([k]) => !ACCESS_HEADER.test(k) && !accessNames.has(k.toLowerCase()),
    ),
  );
}

// MIX-2826 (U3 z MIX-2512): lista dozwolonych z odmową domyślną (fail-closed). Lista zabronionych z prod-safe
// nie zna wszystkich adresów Google (np. googleadservices.com/pagead/conversion, google.com/rmkt/collect,
// google.com/measurement/conversion), więc poza originem bazowym przepuszczamy TYLKO te hosty i ścieżki,
// bez których strona się nie renderuje (obce hosty widziane na produkcji w MIX-2512: Turnstile i Sanity).
// Dopasowanie: dokładny host (bez portu, bez danych logowania w adresie) i prefiks surowej ścieżki
// (wielkość liter ma znaczenie, %2F nie jest ukośnikiem). Wszystko inne jest przerywane.
export const ALLOWED_FOREIGN = Object.freeze([
  { host: 'cdn.sanity.io', path: /^\/(images|files)\// },
  { host: 'azuef2ua.apicdn.sanity.io', path: /^\/v\d/ },
  { host: 'azuef2ua.api.sanity.io', path: /^\/v\d/ },
  { host: 'challenges.cloudflare.com', path: /^\/(turnstile\/|cdn-cgi\/challenge-platform\/)/ },
]);

// MIX-2831 (R4): origin bazowy też tylko z listy ścieżek (bramka Google na własnej ścieżce, np. /g/collect,
// nie przejdzie). Dokumenty: dokładnie strony scenariuszy; zasoby: prefiksy katalogów z plikami statycznymi.
// Ścieżka (już po kanonizacji URL: `..`, `%2e%2e`, `\` rozwiązane) musi mieć tylko znaki [A-Za-z0-9._-] w
// segmentach: `%` (każde kodowanie), `;`, `//`, pusty segment i inna wielkość liter = odmowa. Zapytanie się nie liczy.
export const BASE_PATHS = Object.freeze({
  exact: Object.freeze([
    '/',
    '/audyt-360/',
    '/AUDYT-360/',
    '/marketing/seo/',
    '/favicon.png',
    '/favicon-32.png',
    '/favicon.ico',
    '/apple-touch-icon.png',
  ]),
  prefix: Object.freeze(['/assets/', '/portfolio/', '/cdn-cgi/challenge-platform/']),
});

const SAFE_PATH = /^(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+\/?$/;

/** Ścieżka originu bazowego z listy (dokładna albo prefiks + bezpieczne segmenty). */
export function isBasePathAllowed(p) {
  const s = String(p);
  if (BASE_PATHS.exact.includes(s)) return true;
  if (!SAFE_PATH.test(s)) return false;
  return BASE_PATHS.prefix.some((pre) => s.startsWith(pre) && s.length > pre.length);
}

// Zakodowane przejścia i separatory w ścieżce obcego hosta (np. /images/..%2f..%2fx) = odmowa.
const ENCODED_TRICK = /%2e|%2f|%5c|\/\/|;/i;

/** true tylko dla originu bazowego z BASE_PATHS, wpisów ALLOWED_FOREIGN i data:/blob: (bez sieci). */
export function isAllowed(u, baseOrigin) {
  const x = parse(u);
  if (!x) return false;
  if (x.protocol === 'data:' || x.protocol === 'blob:') return true;
  if (x.protocol !== 'https:' || x.username || x.password) return false;
  if (x.origin === baseOrigin) return isBasePathAllowed(x.pathname);
  if (x.port) return false;
  if (ENCODED_TRICK.test(x.pathname)) return false;
  return ALLOWED_FOREIGN.some((a) => a.host === x.hostname && a.path.test(x.pathname));
}

/** CONNECT host:port w proxy: origin bazowy (host+port) albo host z ALLOWED_FOREIGN na 443; reszta = odmowa. */
export function isConnectAllowed(hostPort, baseOrigin) {
  const m = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*):([0-9]{1,5})$/.exec(String(hostPort));
  const b = parse(baseOrigin);
  if (!m || !b || b.protocol !== 'https:') return false;
  const [, host, port] = m;
  if (host === b.hostname && port === (b.port || '443')) return true;
  return port === '443' && ALLOWED_FOREIGN.some((a) => a.host === host);
}

/** Proxy wyższego rzędu tylko dla testów e2e: wyłącznie http://127.0.0.1|localhost:port (inaczej błąd). */
export function parseUpstream(s) {
  if (!s) return null;
  const x = parse(s);
  if (
    !x ||
    x.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(x.hostname) ||
    !x.port ||
    x.username ||
    x.password ||
    x.pathname !== '/' ||
    x.search
  )
    throw new Error(
      'PROBE_UPSTREAM_PROXY: tylko http://127.0.0.1:<port> albo http://localhost:<port>',
    );
  return { host: x.hostname, port: Number(x.port) };
}

const bump = (o, k) => {
  o[k] = (o[k] || 0) + 1;
};

function dial(hostPort, upstream, onReady, onFail) {
  if (!upstream) {
    const i = hostPort.lastIndexOf(':');
    const s = net.connect(Number(hostPort.slice(i + 1)), hostPort.slice(0, i), () =>
      onReady(s, null),
    );
    s.on('error', onFail);
    return;
  }
  const s = net.connect(upstream.port, upstream.host, () =>
    s.write(`CONNECT ${hostPort} HTTP/1.1\r\nHost: ${hostPort}\r\n\r\n`),
  );
  let buf = Buffer.alloc(0);
  const onData = (d) => {
    buf = Buffer.concat([buf, d]);
    const end = buf.indexOf('\r\n\r\n');
    if (end < 0) return;
    s.off('data', onData);
    if (!/^HTTP\/1\.[01] 200/.test(buf.subarray(0, end).toString('latin1'))) return onFail();
    onReady(s, buf.subarray(end + 4));
  };
  s.on('data', onData);
  s.on('error', onFail);
}

/**
 * Lokalne proxy wyjścia (R1/R2): Chrome dostaje je w --proxy-server, więc KAŻDE połączenie przeglądarki (strona,
 * workery, okna, WebSocket, ruch samego Chrome) przechodzi tutaj. Tylko CONNECT do hosta z listy; zwykłe żądania
 * HTTP przez proxy i CONNECT spoza listy = 403 i licznik odmów.
 *
 * @param {string} baseOrigin
 * @param {{ upstream?: { host: string, port: number } | null }} [opts]
 */
export async function startEgressProxy(baseOrigin, { upstream = null } = {}) {
  const stats = { allowed: {}, refused: {} };
  const server = http.createServer((req, res) => {
    const x = parse(req.url);
    bump(stats.refused, `http ${x ? x.host : '?'}`);
    res.writeHead(403);
    res.end();
  });
  server.on('upgrade', (req, sock) => {
    bump(stats.refused, `upgrade ${String(req.url).slice(0, 80)}`);
    sock.destroy();
  });
  server.on('connect', (req, sock, head) => {
    const hp = String(req.url);
    sock.on('error', () => {});
    if (!isConnectAllowed(hp, baseOrigin)) {
      bump(stats.refused, hp.slice(0, 120));
      sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    bump(stats.allowed, hp);
    dial(
      hp,
      upstream,
      (up, rest) => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (rest && rest.length) sock.write(rest);
        if (head && head.length) up.write(head);
        up.pipe(sock);
        sock.pipe(up);
        up.on('close', () => sock.destroy());
        sock.on('close', () => up.destroy());
      },
      () => sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'),
    );
  });
  const socks = new Set();
  server.on('connection', (c) => {
    socks.add(c);
    c.on('close', () => socks.delete(c));
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  const close = () =>
    new Promise((ok) => {
      server.close(ok);
      for (const c of socks) c.destroy();
    });
  return { port: server.address().port, stats, close };
}

/** Zamrożenie w głąb (MIX-2834, U5): zmiana zagnieżdżonego pola rzuca TypeError (moduł ESM = tryb ścisły). */
export function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}

// Profil Chrome (R1/R2): WebRTC bez UDP poza proxy (STUN omija proxy HTTP), bez predykcji sieci i DNS prefetch.
export const CHROME_PREFS = deepFreeze({
  webrtc: {
    ip_handling_policy: 'disable_non_proxied_udp',
    multiple_routes_enabled: false,
    nonproxied_udp_enabled: false,
  },
  net: { network_prediction_options: 2 },
  dns_prefetching: { enabled: false },
});

/** Opcje puppeteer.launch: wszystko przez proxy (także loopback), DNS tylko w proxy, bez własnego ruchu Chrome. */
export function chromeLaunchOptions(proxyPort, userDataDir) {
  return {
    headless: true,
    userDataDir,
    args: [
      '--no-sandbox',
      `--proxy-server=http://127.0.0.1:${proxyPort}`,
      '--proxy-bypass-list=<-loopback>',
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--disable-quic',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-domain-reliability',
      '--disable-sync',
      '--disable-default-apps',
      '--disable-client-side-phishing-detection',
      '--dns-prefetch-disable',
      '--no-pings',
      '--metrics-recording-only',
      '--disable-features=NetworkTimeServiceQuerying,OptimizationGuideModelDownloading,OptimizationHintsFetching,AutofillServerCommunication,CertificateTransparencyComponentUpdater,InterestFeedContentSuggestions,MediaRouter,Translate,LensOverlay,ChromeSignin,AccountConsistency',
    ],
  };
}

/** Tworzy świeży katalog profilu z CHROME_PREFS (przed startem Chrome). */
export async function prepareChromeProfile(parent) {
  const dir = await fs.mkdtemp(path.join(parent, 'chrome-profil-'));
  await fs.mkdir(path.join(dir, 'Default'), { recursive: true });
  await fs.writeFile(path.join(dir, 'Default', 'Preferences'), JSON.stringify(CHROME_PREFS));
  return dir;
}

/** Ślad żądania spoza listy (bez zapytania i treści) + czy niosło adres gościa. */
export function offListEntry(phase, method, url, referer, postData) {
  const x = parse(url);
  return {
    phase,
    method,
    path: x ? x.host + x.pathname : 'zły adres',
    guestHit: [url, referer, postData].some((s) => has(s)),
  };
}

/**
 * Decyzja dla żądania (poza prod-safe, który przerywa analitykę wcześniej):
 * analityka -> przerwij i zapisz; zapis (metoda inna niż GET/HEAD) -> przerwij i policz;
 * spoza listy dozwolonych -> przerwij i policz (fail-closed); reszta -> dalej.
 */
export function decideRequest(url, method, reqHeaders, baseOrigin, access) {
  if (isAnalytics(url)) return { action: 'abort', kind: 'analityka' };
  if (!/^(GET|HEAD)$/i.test(String(method))) return { action: 'abort', kind: 'zapis' };
  if (!isAllowed(url, baseOrigin)) return { action: 'abort', kind: 'poza-lista' };
  return {
    action: 'continue',
    kind: 'strona',
    headers: requestHeaders(url, baseOrigin, reqHeaders, access),
  };
}

/**
 * Obsługa żądania strony (handler prod-safe w main()): decyzja decideRequest, zapis analityki, licznik spoza listy
 * i zapisów; przerwane = abort, reszta = continue z nagłówkami (Access tylko do originu bazowego).
 */
export function handlePageRequest(req, ctx) {
  const u = req.url();
  ctx.countHost?.(u);
  const d = decideRequest(u, req.method(), req.headers(), ctx.baseOrigin, ctx.access);
  if (d.action === 'abort') {
    if (d.kind === 'analityka') ctx.record(req);
    else if (d.kind === 'poza-lista') {
      const h = req.headers();
      ctx.offList.push(offListEntry(ctx.phase(), req.method(), u, h.referer, req.postData()));
    } else {
      const x = parse(u);
      ctx.writes.push({
        phase: ctx.phase(),
        method: req.method(),
        path: x ? x.host + x.pathname : '?',
      });
    }
    return req.abort('blockedbyclient').catch(() => {});
  }
  return req.continue({ headers: d.headers }).catch(() => {});
}

// MIX-2837 r2: nagłówek, który Chrome dokłada do pobrania skryptu service workera (także importScripts).
const SW_SCRIPT_HEADER = /^service-worker$/i;

/** MIX-2837 r2: czy żądanie to skrypt service workera (nagłówek Service-Worker, wielkość liter dowolna). */
export function isServiceWorkerScript(headers) {
  return Object.keys(headers || {}).some((k) => SW_SCRIPT_HEADER.test(k));
}

/**
 * Warstwa całej przeglądarki (R1): Fetch.requestPaused z sesji przeglądarki widzi też service worker, shared
 * worker, okna i ramki OOPIF. Ta sama decyzja co dla strony; nagłówków nie zmienia (robi to warstwa strony).
 * MIX-2837 r2 (werdykt r1: V2pop, dokument z odpowiedzi syntetycznej SW nie przechodzi przez Fetch, więc bez CSP):
 * service workery z odmową domyślną. Pobranie skryptu SW (nagłówek Service-Worker, każda wartość) = failRequest,
 * więc rejestracja zawsze pada, zanim SW ruszy; wpis w stats.blocked (kind service_worker) i stats.swBlocked.
 * Druga warstwa: cel service_worker mimo to = linia w fails (serviceWorkerFailLines).
 */
export function handleBrowserPaused(session, e, baseOrigin, stats) {
  const { url, method, headers } = e.request;
  if (isServiceWorkerScript(headers)) {
    const x = parse(url);
    stats.swBlocked = (stats.swBlocked ?? 0) + 1;
    stats.blocked.push({
      kind: 'service_worker',
      type: e.resourceType,
      method,
      path: x ? x.host + x.pathname : '?',
    });
    return session
      .send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' })
      .catch(() => {});
  }
  const d = decideRequest(url, method, {}, baseOrigin, {});
  if (d.action === 'abort') {
    const x = parse(url);
    stats.blocked.push({
      kind: d.kind,
      type: e.resourceType,
      method,
      path: x ? x.host + x.pathname : '?',
    });
    return session
      .send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' })
      .catch(() => {});
  }
  stats.passed++;
  return session.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
}

/**
 * MIX-2834 (U2 z MIX-2831): ocena WebSocketu z karty. CDP nie przerywa ws (proxy sprawdza tylko host:port), więc
 * narzędzie ocenia go tą samą listą co https: wss -> https (ws bez TLS = poza listą), ścieżka z BASE_PATHS albo
 * ALLOWED_FOREIGN; adres gościa szukany w CAŁYM adresie (także w zapytaniu, w każdej postaci z has()).
 * r2 (werdykt MIX-2834: gość zakodowany ×3): ws z JAKIMKOLWIEK zapytaniem też jest zły (strona nie używa ws, więc
 * odmowa domyślna; has() nie zna każdego kodowania). Ślad bez zapytania. Zły ws main() wpisuje do fails (rc 1).
 */
export function webSocketEntry(url, baseOrigin, wsAllow = WS_ALLOWED) {
  const x = parse(url);
  // MIX-2837 (u23): także adres po kanonizacji (tabulator/nowa linia w surowym adresie znika dopiero w URL)
  const guestHit = has(url) || (!!x && has(x.href));
  if (!x) return { path: 'zły adres', allowed: false, guestHit, query: false };
  // MIX-2837: dozwolony tylko wss z listy ws (dokładny adres bez zapytania) I ze ścieżką z listy https
  const allowed =
    x.protocol === 'wss:' &&
    wsAllow.includes(`wss://${x.host}${x.pathname}`) &&
    isAllowed(`https:${x.href.slice(4)}`, baseOrigin);
  return {
    path: `${x.protocol}//${x.host}${x.pathname}`,
    allowed,
    guestHit,
    query: x.search !== '',
  };
}

/**
 * MIX-2837 (po 2. NIE w MIX-2834): ws jest BLOKOWANY w każdym celu, zanim jego kod ruszy (CSP z odpowiedzi), ocena
 * zdarzeń CDP zostaje jako druga warstwa (zdarzenie ws otwartego w pagehide ginie razem z dokumentem: BJ-R2, n12).
 * Lista dozwolonych ws: dokładne adresy wss bez zapytania; strona nie używa ws, więc pusta.
 */
export const WS_ALLOWED = Object.freeze([]);

// Wpis listy ws: tylko znaki bez znaczenia w CSP (bez spacji, `;`, `,`, `*`, `'`): dokładny adres wss.
const WS_ALLOW_ENTRY = /^wss:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(\/[A-Za-z0-9._-]*)+$/;

/** PROBE_WS_ALLOW -> lista ws (zamrożona). Zły wpis = wyjątek (main(): rc 2), nigdy ciche pominięcie. */
export function parseWsAllow(s, baseOrigin) {
  const out = [];
  for (const raw of String(s ?? '').split(',')) {
    const v = raw.trim();
    if (!v) continue;
    const x = parse(v);
    const ok =
      WS_ALLOW_ENTRY.test(v) &&
      !!x &&
      `wss://${x.host}${x.pathname}` === v &&
      !has(v) &&
      isAllowed(`https:${v.slice(4)}`, baseOrigin);
    if (!ok) throw new Error(`PROBE_WS_ALLOW: zły wpis ${JSON.stringify(v.slice(0, 80))}`);
    out.push(v);
  }
  return Object.freeze(out);
}

/**
 * Blokada ws: polityka CSP `connect-src` bez `ws:`, `wss:` i `'self'` (w CSP3 'self' dopuszcza ws do własnego hosta),
 * więc KAŻDY ws poza listą ws jest odrzucany przez Chrome, zanim powstanie (też w pagehide i beforeunload).
 * Network.setBlockedURLs NIE blokuje ws (pomiar Chrome 156, m2837-exp1: fetch zablokowany, UPGRADE doszedł we
 * wszystkich 7 wariantach `urls`/`urlPatterns`). Druga polityka CSP może tylko zaostrzyć politykę strony.
 * Wyjątek z listy: CSP nie widzi zapytania, więc ws z listy z zapytaniem łapie druga warstwa (webSocketEntry: query).
 */
export function wsCsp(wsAllow = WS_ALLOWED) {
  return ['connect-src', 'https:', 'data:', 'blob:', ...wsAllow].join(' ');
}

/**
 * Warstwa przeglądarki, etap odpowiedzi (Fetch, sesja przeglądarki: karty, okna, ramki OOPIF, skrypty workerów
 * i shared workera): KAŻDA odpowiedź (każdy kod, także 3xx i 304) jest oddawana przez Fetch.fulfillRequest z
 * nagłówkiem CSP z wsCsp. Fetch.continueResponse z nagłówkami NIE działa (Chrome nie przelicza CSP; m2837-exp2: ws
 * inline, srcdoc, worker blob i pagehide doszły), fulfillRequest działa (0 ws). Dokumenty i workery z adresów
 * lokalnych (about:blank, srcdoc, blob:, data:) dziedziczą politykę twórcy. Treść jest już zdekodowana, więc nagłówki
 * kodowania i długości są zdejmowane. Błąd inny niż „cel zniknął” / „żądanie anulowane” = wpis w stats.cspErrors
 * (main(): fails, rc 1). Tylko błąd sieci (responseErrorReason, bez odpowiedzi) idzie dalej przez continueRequest.
 * MIX-2837 r2 (werdykt r1: V1, V9): 3xx szło dalej bez CSP, a 3xx BEZ Location Chrome wyświetla jako dokument (ws
 * na starcie i w pagehide doszły, V9 z rc 0). Teraz 3xx też dostaje CSP. Przekierowanie (3xx z niepustym Location)
 * jest oddawane z tym samym kodem i nagłówkami (Location zostaje), więc Chrome idzie dalej za Location; jego treść
 * bywa niedostępna (getResponseBody) i to nie jest błąd (stats.redirectNoBody), bo i tak nie jest wyświetlana.
 */
export async function handleBrowserResponse(session, e, wsAllow, stats) {
  const code = e.responseStatusCode;
  const redirect = isRedirect(code, e.responseHeaders);
  if (e.responseErrorReason)
    return session.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
  stats.csp++;
  if (redirect) stats.redirects = (stats.redirects ?? 0) + 1;
  const fail = (err) => {
    const m = String(err?.message ?? err);
    if (!GONE.test(m) && !RESPONSE_GONE.test(m)) stats.cspErrors.push(m.slice(0, 80));
  };
  const responseHeaders = [
    ...(e.responseHeaders || []).filter((h) => !BODY_HEADERS.test(h.name)),
    { name: 'Content-Security-Policy', value: wsCsp(wsAllow) },
  ];
  // r2: kod bez opisu znanego Chrome (np. 399) bez responsePhrase = „Invalid http status code or phrase” (m2837r2-cel1)
  const responsePhrase = e.responseStatusText || http.STATUS_CODES[code] || 'Status';
  let body = '';
  try {
    const b = await session.send('Fetch.getResponseBody', { requestId: e.requestId });
    body = b.base64Encoded ? b.body : Buffer.from(b.body, 'utf8').toString('base64');
  } catch (err) {
    // bez treści: odpowiedź i tak odchodzi (z CSP), pomiar nie wisi; błąd = rc 1, poza przekierowaniem
    if (redirect) stats.redirectNoBody = (stats.redirectNoBody ?? 0) + 1;
    else fail(err);
  }
  return session
    .send('Fetch.fulfillRequest', {
      requestId: e.requestId,
      responseCode: code,
      responsePhrase,
      responseHeaders,
      body,
    })
    .catch(fail);
}

// Nagłówki opisujące surową treść (getResponseBody oddaje ją już zdekodowaną).
const BODY_HEADERS = /^(content-encoding|content-length|transfer-encoding)$/i;
const LOCATION = /^location$/i;

/** MIX-2837 r2: przekierowanie = kod 3xx z niepustym nagłówkiem Location (3xx bez Location Chrome wyświetla). */
export function isRedirect(code, headers) {
  return (
    code >= 300 &&
    code < 400 &&
    (headers || []).some((h) => LOCATION.test(h.name) && String(h.value ?? '').trim() !== '')
  );
}

/** Opisy złych WebSocketów (poza listą, z adresem gościa albo z zapytaniem); pusta lista = dobrze. */
export function webSocketProblems(webSockets) {
  return webSockets
    .filter((w) => !w.allowed || w.guestHit || w.query)
    .map(
      (w) =>
        `${w.path}${w.allowed ? '' : ' (poza listą)'}${w.guestHit ? ' (adres gościa)' : ''}${w.query ? ' (zapytanie)' : ''}`,
    );
}

/** Linia do fails dla złych ws (null = brak złych). */
export function webSocketFailLine(label, webSockets) {
  const bad = webSocketProblems(webSockets);
  return bad.length
    ? `${label}: WebSocket poza listą albo z adresem gościa: ${bad.join(', ')}`
    : null;
}

/**
 * Linie do fails z licznika celów przeglądarki: złe ws, cele bez licznika, (MIX-2837) blokada ws (CSP) nieaktywna
 * albo niedołożona i (r2) service worker uruchomiony mimo blokady (pusta lista = dobrze). Jedno wywołanie w main()
 * obejmuje wszystkie warstwy.
 */
export function browserWsFailLines(ws, csp) {
  const out = [...cspFailLines(csp), ...serviceWorkerFailLines(csp)];
  const bad = webSocketFailLine('cele przeglądarki', ws.list);
  if (bad) out.push(bad);
  if (ws.unattached.length) out.push(`cel bez licznika WebSocket: ${ws.unattached.join('; ')}`);
  return out;
}

// Błąd podpięcia, który znaczy tylko, że cel już zniknął (nie luka w liczniku).
const GONE = /closed|detached|no target|not found|session with given id/i;
// Odpowiedź, której już nie ma (żądanie anulowane, np. nawigacja): nie dojdzie do celu, więc nie jest luką w CSP.
const RESPONSE_GONE = /invalid interceptionid/i;

/**
 * MIX-2837 r2: druga warstwa blokady service workera (fail-closed). Cel service_worker z licznika celów
 * (guardBrowser: stats.targets) znaczy, że skrypt SW przeszedł mimo blokady, a jego odpowiedzi syntetyczne nie mają
 * CSP: linia w fails, rc 1.
 */
export function serviceWorkerFailLines(stats) {
  const n = stats.targets?.service_worker ?? 0;
  return n ? [`service worker uruchomiony mimo blokady: ${n} cel(e) service_worker`] : [];
}

/** MIX-2837: linie do fails, gdy blokada ws (CSP) nie zadziałała: 0 odpowiedzi z CSP albo błąd dołożenia. */
export function cspFailLines(stats) {
  const out = [];
  if (!stats.csp) out.push('blokada WebSocket nieaktywna: 0 odpowiedzi z CSP');
  if (stats.cspErrors.length)
    out.push(`blokada WebSocket: CSP nie dołożone: ${stats.cspErrors.join('; ')}`);
  return out;
}

/**
 * r2 (werdykt MIX-2834: ws z dedykowanego workera, ramki OOPIF i okna nie był oceniany): licznik ws we WSZYSTKICH
 * celach przeglądarki. Sesja przeglądarki z Target.setAutoAttach (flatten, waitForDebuggerOnStart): każdy cel
 * (karta, okno, ramka OOPIF, worker, service worker, shared worker) dostaje Network.enable i własny auto-attach
 * (cele potomne), a dopiero potem rusza (runIfWaitingForDebugger), więc ws ze startu celu też jest widoczny.
 * Cel, którego nie dało się podpiąć (inny błąd niż „cel zniknął”) = wpis w unattached (main(): fails, rc 1).
 */
export async function watchWebSockets(browser, baseOrigin, wsAllow = WS_ALLOWED) {
  // MIX-4139: open = ws w trakcie uzgadniania (sesja celu -> requestId), czytane przez pendingInContext
  const ws = { list: [], unattached: [], targets: 0, open: new Map() };
  const gone = (e) => ws.open.delete(e.sessionId);
  const root = await browser.target().createCDPSession();
  const conn = root.connection();
  const opts = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
  // Polecenia idą bez czekania po kolei: CDP wykonuje je w kolejności (Network.enable przed wznowieniem), a wstrzymany
  // cel (np. service worker przed pobraniem skryptu) nie odpowiada na enable, dopóki nie ruszy.
  const watch = (s, type, sessionId) => {
    ws.targets++;
    const open = new Set();
    ws.open.set(sessionId, open);
    const done = (e) => open.delete(e.requestId);
    s.on('Network.webSocketCreated', (e) => {
      open.add(e.requestId);
      ws.list.push({ type, ...webSocketEntry(e.url, baseOrigin, wsAllow) });
    });
    s.on('Network.webSocketHandshakeResponseReceived', done);
    s.on('Network.webSocketClosed', done);
    s.on('Target.detachedFromTarget', gone);
    s.on('Target.attachedToTarget', attach);
    const setup = [s.send('Network.enable'), s.send('Target.setAutoAttach', opts)];
    s.send('Runtime.runIfWaitingForDebugger').catch(() => {});
    return Promise.allSettled(setup).then((rs) => {
      for (const r of rs) {
        const m = r.status === 'rejected' ? String(r.reason?.message ?? r.reason) : '';
        if (m && !GONE.test(m)) ws.unattached.push(`${type}: ${m.slice(0, 80)}`);
      }
    });
  };
  function attach(e) {
    const s = conn.session(e.sessionId);
    if (!s) {
      ws.unattached.push(`${e.targetInfo.type}: brak sesji`);
      return;
    }
    watch(s, e.targetInfo.type, e.sessionId);
  }
  root.on('Target.attachedToTarget', attach);
  root.on('Target.detachedFromTarget', gone);
  await root.send('Target.setAutoAttach', {
    ...opts,
    filter: [{ type: 'browser', exclude: true }, { type: 'tab', exclude: true }, {}],
  });
  return ws;
}

/** MIX-2837 (Y13): przed zamknięciem przeglądarki czeka `ms` na ostatnie zdarzenia ws z celów, potem zamyka. */
export async function settleAndClose(browser, ms = 500) {
  await new Promise((ok) => setTimeout(ok, ms));
  await browser.close();
}

/** MIX-4139: najdłuższe czekanie na okna i ws przed zamknięciem kontekstu; po nim pomiar jest niepełny (rc 1). */
export const SETTLE_LIMIT_MS = 60000;

/**
 * MIX-4139: co w kontekście scenariusza jeszcze trwa (pusta lista = można zamykać). Okno otwarte przez stronę
 * (window.open) ładuje się poza `networkidle2` karty, więc stałe 10 s pod obciążeniem nie wystarczało i ws z okna
 * ginął razem z kontekstem (probeMix2831, brak pop-ws). Okna liczone z Target.getTargets (tam widać też okno, którego
 * nawigacja trwa; puppeteer go jeszcze nie podaje w ctx.pages()), załadowane = readyState `complete`; brak odpowiedzi
 * okna w `evalMs` = niezaładowane. ws w trakcie = utworzony, bez odpowiedzi uzgodnienia i nie zamknięty.
 */
export async function pendingInContext(session, ctx, ws, evalMs = 2000) {
  const { targetInfos } = await session.send('Target.getTargets');
  const windows = targetInfos.filter((t) => t.type === 'page' && t.browserContextId === ctx.id);
  const states = await Promise.all(
    (await ctx.pages()).map((p) => {
      let timer;
      return Promise.race([
        p.evaluate(() => document.readyState).catch(() => 'błąd'),
        new Promise((ok) => (timer = setTimeout(ok, evalMs, 'brak odpowiedzi'))),
      ]).finally(() => clearTimeout(timer));
    }),
  );
  const out = [];
  const loading = windows.length - states.filter((s) => s === 'complete').length;
  if (loading > 0) out.push(`okna niezaładowane: ${loading}`);
  const open = [...ws.open.values()].reduce((n, set) => n + set.size, 0);
  if (open > 0) out.push(`websockety w trakcie: ${open}`);
  return out;
}

/**
 * MIX-4139: pyta `check` co `stepMs`, aż zwróci pustą listę (wtedy od razu wraca). Po `limitMs` to, co dalej trwa,
 * ląduje w `fails` (main(): rc 1): pomiar niepełny nie może być zielony.
 */
export async function settleContext(
  label,
  check,
  fails,
  { limitMs = SETTLE_LIMIT_MS, stepMs = 250 } = {},
) {
  const end = Date.now() + limitMs;
  let left = await check();
  while (left.length && Date.now() < end) {
    await new Promise((ok) => setTimeout(ok, stepMs));
    left = await check();
  }
  if (left.length) fails.push(`${label}: pomiar niepełny po czekaniu: ${left.join('; ')}`);
}

/**
 * Karta przed nawigacją (R1): service worker omijany (żądania strony idą do sieci przez strażnika strony, nie przez
 * SW) i rejestr WebSocketów z oceną webSocketEntry (ws nie przechodzi przez przechwytywanie). Zwraca tablicę ws.
 */
export async function preparePage(page, baseOrigin, wsAllow = WS_ALLOWED) {
  await page.setBypassServiceWorker(true);
  const webSockets = [];
  const cdp = await page.createCDPSession();
  cdp.on('Network.webSocketCreated', (e) =>
    webSockets.push(webSocketEntry(e.url, baseOrigin, wsAllow)),
  );
  await cdp.send('Network.enable');
  return webSockets;
}

/** Włącza warstwę przeglądarki i licznik nowych celów (service_worker, shared_worker, page, other). */
export async function guardBrowser(browser, baseOrigin, wsAllow = WS_ALLOWED) {
  const stats = {
    blocked: [],
    passed: 0,
    targets: {},
    csp: 0,
    cspErrors: [],
    redirects: 0,
    redirectNoBody: 0,
    swBlocked: 0,
  };
  browser.on('targetcreated', (t) => bump(stats.targets, t.type()));
  const session = await browser.target().createCDPSession();
  // MIX-2837: etap odpowiedzi (jest kod albo błąd odpowiedzi) = blokada ws przez CSP; etap żądania = lista https
  // i (r2) odmowa skryptu service workera. Fetch jest włączony, zanim powstanie pierwsza karta, więc obie blokady
  // działają przed wznowieniem każdego celu.
  session.on('Fetch.requestPaused', (e) =>
    e.responseStatusCode !== undefined || e.responseErrorReason
      ? handleBrowserResponse(session, e, wsAllow, stats)
      : handleBrowserPaused(session, e, baseOrigin, stats),
  );
  await session.send('Fetch.enable', {
    patterns: [
      { urlPattern: '*', requestStage: 'Request' },
      { urlPattern: '*', requestStage: 'Response' },
    ],
  });
  return stats;
}

// Nagłówki do HAR: bez cookies, Authorization i nagłówków Access.
export function harHeaders(h) {
  return Object.fromEntries(Object.entries(h || {}).filter(([k]) => !DROP_HEADERS.test(k)));
}

// Każde wystąpienie wartości tokenu (surowej i zakodowanej procentowo) w tekście -> ***.
export function scrubSecrets(s, secretValues) {
  let t = String(s ?? '');
  for (const v of secretValues) {
    if (!v) continue;
    for (const form of new Set([v, encodeURIComponent(v)])) t = t.split(form).join('***');
  }
  return t;
}

function decodings(s) {
  const out = [s];
  let cur = s;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(cur.replace(/\+/g, ' '));
      if (next === cur) break;
      out.push(next);
      cur = next;
    } catch {
      break;
    }
  }
  return out;
}

// Ciągi base64/base64url (≥ 12 znaków) zdekodowane do tekstu; Zaraz s.js?z= niesie tak adres strony.
function base64Texts(s) {
  const out = [];
  for (const m of s.matchAll(/[A-Za-z0-9+/_-]{12,}={0,2}/g)) {
    const t = Buffer.from(m[0], 'base64').toString('utf8');
    if (t) out.push(t);
  }
  return out;
}

/** Wszystkie postaci tekstu do szukania: surowa, % ×1–2, base64 (z każdej z nich) i % ×1–2 po base64. */
export function textForms(s) {
  const first = decodings(String(s));
  const out = [...first];
  for (const d of first) for (const b of base64Texts(d)) out.push(...decodings(b));
  return out;
}

export function has(s) {
  if (!s) return false;
  return textForms(s).some((d) => d.toLowerCase().includes(NEEDLE));
}

export function snippet(s) {
  if (!s) return null;
  for (const d of textForms(s)) {
    const i = d.toLowerCase().indexOf(NEEDLE);
    if (i >= 0) return d.slice(Math.max(0, i - 80), i + 40);
  }
  return null;
}

/** Trafienie w żądaniu: adres, treść POST albo Referer. */
export function entryHit(e) {
  return has(e.url) || has(e.postData) || has((e.headers || {}).referer);
}

/** Liczby dla jednego przypadku: tylko faza „scenariusz” (zgoda na stronie głównej się nie liczy). */
export function summarizeScenario(entries) {
  const scen = entries.filter((e) => e.phase === 'scenariusz');
  const hits = scen.filter(entryHit);
  return {
    analyticsRequests: entries.length,
    analyticsRequestsScenario: scen.length,
    // kontrola dodatnia: żądania, w których (po dekodowaniu) widać ścieżkę audytu — dowód, że pomiar czyta adres
    auditPathSeenScenario: scen.filter((e) =>
      [e.url, e.postData, (e.headers || {}).referer].some(
        (s) => !!s && textForms(s).some((d) => d.toLowerCase().includes('/audyt-360')),
      ),
    ).length,
    zarazRequestsScenario: scen.filter((e) => isZaraz(e.url)).length,
    otherRequestsScenario: scen.filter((e) => !isZaraz(e.url)).length,
    beaconsScenario: scen.filter((e) => isBeacon(e.url, e.method)).length,
    hits: {
      total: hits.length,
      zaraz: hits.filter((e) => isZaraz(e.url)).length,
      google: hits.filter((e) => !isZaraz(e.url)).length,
      inUrl: scen.filter((e) => has(e.url)).length,
      inBody: scen.filter((e) => has(e.postData)).length,
      inReferer: scen.filter((e) => has((e.headers || {}).referer)).length,
    },
    hitSamples: hits.slice(0, 5).map((e) => {
      const x = parse(e.url);
      return {
        method: e.method,
        path: x ? x.host + x.pathname : null,
        url: snippet(e.url),
        body: snippet(e.postData),
        referer: snippet((e.headers || {}).referer),
      };
    }),
    // ścieżki żądań analitycznych (bez zapytania) — dowód, co pomiar widział
    pathsScenario: [
      ...new Set(
        scen.map((e) => {
          const x = parse(e.url);
          return x ? `${e.method} ${x.host}${x.pathname}` : 'zły adres';
        }),
      ),
    ],
  };
}

/** Oś czasu paska: czy adres gościa był w pasku i jak długo (ms). */
export function guestInBar(tl) {
  const iIn = tl.findIndex((x) => x.href.toLowerCase().includes(NEEDLE));
  if (iIn < 0) return { ever: false, ms: 0 };
  const back = tl.slice(iIn + 1).find((x) => !x.href.toLowerCase().includes(NEEDLE));
  return { ever: true, ms: back ? back.ms - tl[iIn].ms : 'do końca pomiaru' };
}

/** Skrypty dokumentu HTML (bez komentarzy): pozycja skryptu czyszczącego i Zaraz (znacznik albo inline). */
export function analyzeDocument(body) {
  const b = String(body || '').replace(/<!--[\s\S]*?-->/g, '');
  const scripts = [...b.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map((m) => ({
    attrs: m[1],
    text: m[2],
  }));
  const scrubIdx = scripts.findIndex((s) => s.text.includes('__mmAuditDeepLink'));
  const zarazIdx = scripts.findIndex((s) => /\/cdn-cgi\/zaraz\//i.test(s.attrs + s.text));
  const z = zarazIdx >= 0 ? scripts[zarazIdx] : null;
  return {
    scripts: scripts.length,
    scrubIdx,
    scrubIsFirstScript: scrubIdx === 0,
    zarazIdx,
    zarazBeforeScrub: zarazIdx >= 0 && (scrubIdx < 0 || zarazIdx < scrubIdx),
    zarazInline: !!z && z.text.trim().length > 0,
    zarazHistoryHook: !!z && /pushState|replaceState|popstate|historyChange/.test(z.text),
    accessLogin: /cloudflareaccess\.com/.test(b),
  };
}

/** HAR 1.2 (żądania analityczne, przerwane), bez cookies i nagłówków Access, z czyszczeniem tokenu. */
export function buildHar(entries, scrub) {
  const har = {
    log: {
      version: '1.2',
      creator: { name: 'probe-mix2512-har', version: '2' },
      entries: entries.map((e) => ({
        startedDateTime: new Date(e.t).toISOString(),
        time: 0,
        request: {
          method: e.method,
          url: e.url,
          httpVersion: 'HTTP/2',
          headers: Object.entries(harHeaders(e.headers)).map(([name, value]) => ({ name, value })),
          queryString: [],
          cookies: [],
          headersSize: -1,
          bodySize: e.postData ? e.postData.length : 0,
          ...(e.postData
            ? { postData: { mimeType: (e.headers || {})['content-type'] || '', text: e.postData } }
            : {}),
        },
        response: {
          status: 0,
          statusText: 'przerwane (prod-safe)',
          httpVersion: '',
          headers: [],
          cookies: [],
          content: { size: 0, mimeType: '' },
          redirectURL: '',
          headersSize: -1,
          bodySize: -1,
        },
        cache: {},
        timings: { send: 0, wait: 0, receive: 0 },
        comment: `faza=${e.phase}`,
      })),
    },
  };
  return scrub(JSON.stringify(har, null, 1));
}

async function main() {
  const [baseArg, outArg] = process.argv.slice(2);
  const base = parse(baseArg);
  if (!base || base.protocol !== 'https:' || !outArg) {
    console.error('użycie: probe-mix2512-har.mjs <https://host> <out>');
    process.exit(2);
  }
  const out = path.resolve(outArg);
  await fs.mkdir(out, { recursive: true });
  const access = {};
  const idFile = process.env.PROBE_ACCESS_ID_FILE;
  const secretFile = process.env.PROBE_ACCESS_SECRET_FILE;
  if (idFile || secretFile) {
    if (!idFile || !secretFile) {
      console.error('podaj oba pliki Access albo żaden');
      process.exit(2);
    }
    access['CF-Access-Client-Id'] = (await fs.readFile(idFile, 'utf8')).trim();
    access['CF-Access-Client-Secret'] = (await fs.readFile(secretFile, 'utf8')).trim();
  }
  const secretValues = Object.values(access);
  const scrub = (s) => scrubSecrets(s, secretValues);

  let upstream;
  let wsAllow;
  try {
    wsAllow = parseWsAllow(process.env.PROBE_WS_ALLOW, base.origin);
    upstream = parseUpstream(process.env.PROBE_UPSTREAM_PROXY);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const safe = createProdSafe(base.origin);
  const proxy = await startEgressProxy(base.origin, { upstream });
  const profile = await prepareChromeProfile(out);
  const browser = await puppeteer.launch(chromeLaunchOptions(proxy.port, profile));
  safe.watchBrowser(browser);
  const browserGuard = await guardBrowser(browser, base.origin, wsAllow);
  const browserWs = await watchWebSockets(browser, base.origin, wsAllow);
  const targetsSession = await browser.target().createCDPSession();
  const summary = {
    base: base.origin,
    accessHeaders: secretValues.length > 0,
    scenarios: {},
    fails: [],
  };
  const nav = { waitUntil: 'networkidle2', timeout: 45000 };
  // Produkcja jest prerenderowana: klik/Enter przed hydratacją Reacta idzie do HTML (baner nic nie zapisuje,
  // formularz zwiastuna robi pełne przeładowanie). Czekamy, aż element ma podpięte propsy Reacta.
  const hydrated = (page, xp) =>
    page.waitForFunction(
      (x) => {
        const el = document.evaluate(
          x,
          document,
          null,
          XPathResult.FIRST_ORDERED_NODE_TYPE,
          null,
        ).singleNodeValue;
        return !!el && Object.keys(el).some((k) => k.startsWith('__react'));
      },
      { timeout: 30000 },
      xp,
    );
  const scenarios = [
    {
      name: 'male-litery',
      run: async (page) => page.goto(`${base.origin}/audyt-360/?url=${GUEST}`, nav),
    },
    {
      name: 'wielkie-litery',
      run: async (page) => page.goto(`${base.origin}/AUDYT-360/?url=${GUEST}`, nav),
    },
    {
      name: 'zwiastun',
      run: async (page) => {
        await page.goto(`${base.origin}/marketing/seo/`, nav);
        const xp = '//input[starts-with(@placeholder, "Adres Twojej strony")]';
        await hydrated(page, xp);
        const input = await page.waitForSelector(`xpath/${xp}`, { timeout: 15000 });
        await input.click();
        await input.type(GUEST);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => location.pathname.toLowerCase().startsWith('/audyt-360'), {
          timeout: 15000,
        });
      },
    },
  ];

  for (const sc of scenarios) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1366, height: 768 });
    const webSockets = await preparePage(page, base.origin, wsAllow);
    const entries = [];
    const docs = [];
    const writes = [];
    const offList = [];
    let phase = 'zgoda';
    const thirdPartyHosts = {};
    // Oś czasu adresu w pasku (U1): adres przy starcie dokumentu i każda zmiana historii, zanim ruszy kod strony.
    await page.evaluateOnNewDocument(() => {
      const t0 = performance.now();
      const log = [{ ms: 0, how: 'start', href: location.pathname + location.search }];
      window.__m2512 = log;
      for (const fn of ['pushState', 'replaceState']) {
        const orig = history[fn];
        history[fn] = function (...a) {
          const r = orig.apply(this, a);
          log.push({
            ms: Math.round(performance.now() - t0),
            how: fn,
            href: location.pathname + location.search,
          });
          return r;
        };
      }
    });
    const record = (req) => {
      entries.push({
        phase,
        t: Date.now(),
        method: req.method(),
        url: req.url(),
        headers: harHeaders(req.headers()),
        postData: req.postData() ? String(req.postData()).slice(0, 50000) : null,
      });
    };
    const countHost = (u) => {
      const x = parse(u);
      if (x && x.origin !== base.origin && phase === 'scenariusz') {
        thirdPartyHosts[x.host] = (thirdPartyHosts[x.host] || 0) + 1;
      }
    };
    // prod-safe: analityka przerwana i zapisana w onBlocked; reszta przez decideRequest.
    await safe.protect(page, {
      userAgent: UA,
      onBlocked: (req) => {
        countHost(req.url());
        record(req);
      },
      handler: (req) =>
        handlePageRequest(req, {
          baseOrigin: base.origin,
          access,
          phase: () => phase,
          countHost,
          record,
          offList,
          writes,
        }),
    });
    page.on('response', async (res) => {
      const x = parse(res.url());
      if (x && x.origin === base.origin && res.request().resourceType() === 'document') {
        docs.push({
          phase,
          url: x.href,
          status: res.status(),
          body: await res.text().catch(() => ''),
        });
      }
    });
    const r = {};
    try {
      await page.goto(`${base.origin}/`, nav);
      const consentXp = '//button[contains(., "Akceptuję wszystkie")]';
      const btn = await page.waitForSelector(`xpath/${consentXp}`, {
        visible: true,
        timeout: 20000,
      });
      await hydrated(page, consentXp);
      await btn.click();
      // zgoda musi być zapisana, inaczej pomiar nie spełnia warunku karty
      await page.waitForFunction(() => localStorage.getItem('cookie-consent-v2') !== null, {
        timeout: 10000,
      });
      await new Promise((ok) => setTimeout(ok, 3000));
      r.consent = await page.evaluate(() => localStorage.getItem('cookie-consent-v2'));
      phase = 'scenariusz';
      await sc.run(page);
      await new Promise((ok) => setTimeout(ok, 10000));
      // MIX-4139: 10 s to okno pomiaru; zamknięcie dopiero, gdy okna strony i ich ws skończyły
      await settleContext(
        sc.name,
        () => pendingInContext(targetsSession, ctx, browserWs),
        summary.fails,
      );
      r.finalUrl = await page.evaluate(() => location.pathname + location.search);
      r.windowZaraz = await page.evaluate(() => typeof window.zaraz);
      r.addressTimeline = await page.evaluate(() => window.__m2512 || []);
      const g = guestInBar(r.addressTimeline);
      r.guestInBarEver = g.ever;
      r.guestInBarMs = g.ms;
    } catch (e) {
      summary.fails.push(`${sc.name}: ${scrub(e.message).slice(0, 300)}`);
    }
    Object.assign(r, summarizeScenario(entries));
    r.thirdPartyHostsScenario = thirdPartyHosts;
    r.writesBlocked = writes;
    r.offListBlocked = offList;
    r.webSockets = webSockets;
    r.documents = docs.map((d) => ({
      phase: d.phase,
      path: parse(d.url).pathname,
      status: d.status,
      ...analyzeDocument(d.body),
    }));
    await fs.writeFile(path.join(out, `${sc.name}.har`), buildHar(entries, scrub));
    summary.scenarios[sc.name] = r;
    await ctx.close();
    const wsFail = webSocketFailLine(sc.name, webSockets);
    if (wsFail) summary.fails.push(wsFail);
  }
  await settleAndClose(browser); // ostatnie zdarzenia ws z celów przeglądarki
  // r2: ws z każdego celu przeglądarki (okna, ramki OOPIF, workery) i cele bez licznika
  // MIX-2837: także blokada ws (CSP) nieaktywna albo nie dołożona do odpowiedzi = rc 1 (fail-closed)
  // r2: także cel service_worker mimo blokady skryptu SW = rc 1
  summary.fails.push(...browserWsFailLines(browserWs, browserGuard));
  await proxy.close();
  const pv = safe.finish(); // exitCode 1 przy przecieku analityki albo karcie bez blokady
  summary.prodSafe = { blocked: safe.stats.blocked, passed: safe.stats.passed, ok: pv.ok };
  summary.browserLayer = browserGuard;
  summary.browserWebSockets = browserWs;
  summary.egressProxy = proxy.stats;
  if (!pv.ok) summary.fails.push(`prod-safe: ${pv.problems.join('; ')}`);
  const accessFail = Object.values(summary.scenarios).some((r) =>
    (r.documents || []).some((d) => d.accessLogin),
  );
  if (accessFail) summary.fails.push('dokument ze stroną logowania Cloudflare Access');
  const text = scrub(JSON.stringify(summary, null, 2));
  await fs.writeFile(path.join(out, 'podsumowanie.json'), text);
  console.log(text);
  for (const [n, r] of Object.entries(summary.scenarios)) {
    console.log(
      `WYNIK ${n}: trafienia=${r.hits.total} (zaraz=${r.hits.zaraz}, google=${r.hits.google}; url=${r.hits.inUrl}, treść=${r.hits.inBody}, referer=${r.hits.inReferer}) żądania_analityczne=${r.analyticsRequestsScenario} (zaraz=${r.zarazRequestsScenario}) kontrola_sciezki_audytu=${r.auditPathSeenScenario} beacony=${r.beaconsScenario} zapisy_przerwane=${r.writesBlocked.length} poza_lista=${r.offListBlocked.length} (z_adresem_goscia=${r.offListBlocked.filter((e) => e.guestHit).length}) websockety=${(r.webSockets || []).length} (zle=${webSocketProblems(r.webSockets || []).length}) adres_w_pasku=${r.guestInBarEver} do_ms=${r.guestInBarMs}`,
    );
  }
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  console.log(
    `WYNIK przegladarka: przerwane=${browserGuard.blocked.length} przepuszczone=${browserGuard.passed} sw_zablokowane=${browserGuard.swBlocked} przekierowania_z_csp=${browserGuard.redirects} (bez_tresci=${browserGuard.redirectNoBody}) cele=${JSON.stringify(browserGuard.targets)}`,
  );
  console.log(
    `WYNIK websockety_przegladarka: wszystkie=${browserWs.list.length} zle=${webSocketProblems(browserWs.list).length} cele_podpiete=${browserWs.targets} cele_bez_licznika=${browserWs.unattached.length} typy=${[...new Set(browserWs.list.map((w) => w.type))].sort().join(',')} blokada_ws=csp odpowiedzi_z_csp=${browserGuard.csp} bledy_csp=${browserGuard.cspErrors.length} lista_ws=${wsAllow.length}`,
  );
  console.log(
    `WYNIK proxy: polaczenia=${sum(proxy.stats.allowed)} odmowy=${sum(proxy.stats.refused)} hosty_odmowy=${Object.keys(proxy.stats.refused).join(',')}`,
  );
  if (summary.fails.length) {
    console.error('BŁĘDY:\n' + summary.fails.join('\n'));
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
