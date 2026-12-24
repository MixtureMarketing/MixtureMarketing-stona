// MIX-2831 (R1-R4 z MIX-2826): prawdziwe main() narzędzia HAR z prawdziwym Chrome, zero ruchu poza 127.0.0.1.
// Narzędzie dostaje PROBE_UPSTREAM_PROXY = lokalne proxy testu, które gra rolę „sieci na zewnątrz”: wszystko, co
// przeszło przez strażnika, ląduje tutaj (CONNECT + odszyfrowane żądanie w lokalnym serwerze https). Strona testu
// otwiera każdy kanał obejścia do adresu spoza listy i (kontrola dodatnia) ten sam kanał do adresu z listy.
import { execFileSync, spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const TOOL = path.join(ROOT, 'scripts/probe-mix2512-har.mjs');
const BASE_HOST = 'mixture-e2e.test';
const LISTED = new Set([`${BASE_HOST}:443`, 'cdn.sanity.io:443']);
const GOOGLE_OWN = [
  'accounts.google.com',
  'update.googleapis.com',
  'clients2.google.com',
  'www.google.com',
];

// MIX-2834 r2: kod ws dla kanału: bieg czysty = ścieżka z listy bez zapytania; a10 = ścieżka spoza listy + gość.
const wsJs = (a10: boolean, host: string, okPath: string, badPath: string) =>
  a10
    ? `new WebSocket('wss://${host}${badPath}?u=' + encodeURIComponent('https://example.com'));`
    : `new WebSocket('wss://${host}${okPath}');`;

// MIX-2837: lista ws dla biegów z nogą dodatnią (ten sam kanał na ścieżkę z listy przechodzi mimo blokady)
const WS_OK = [
  `wss://${BASE_HOST}/assets/ws-ok`,
  `wss://${BASE_HOST}/assets/dw-ws`,
  `wss://${BASE_HOST}/assets/shw-ws`,
  `wss://${BASE_HOST}/assets/sw-ws`,
  `wss://${BASE_HOST}/assets/pop-ws`,
  'wss://cdn.sanity.io/images/frame-ws',
];
const WS_ALLOW = WS_OK.join(',');
const WS_OK_UPGRADE = new Set(WS_OK.map((u) => `UPGRADE ${u.slice(6)}`));

// MIX-2837 r2: formy z werdyktu r1. VP(n) = dowód wykonania (GET /assets/ran-n.png, https z listy, keepalive, więc
// dochodzi też z pagehide), VW(n) = dowód + ws na ścieżkę spoza listy (/g/n). Przy pustej liście ws: 0 UPGRADE.
const SO = '<scr' + 'ipt>';
const SC = '</scr' + 'ipt>';
const VDEF = `const VP=(n)=>{try{fetch('https://${BASE_HOST}/assets/ran-'+n+'.png',{keepalive:true}).catch(()=>{})}catch(e){}};
const VW=(n)=>{VP(n);try{new WebSocket('wss://${BASE_HOST}/g/'+n)}catch(e){}};`;
const vDoc = (js: string) => `<!doctype html><html><body>${SO}${VDEF}${js}${SC}</body></html>`;
// V1: ramka i okno z dokumentem 300/302/399 bez Location (ws na starcie); V9: ramka 300 i dokument główny 300 bez
// Location (ws tylko w pagehide); V2pop: okno z dokumentem z odpowiedzi syntetycznej SW (scope /assets/syn/).
// Kontrola przekierowania (302 z Location po fulfillRequest): ramka, zasób i dokument główny dochodzą do celu.
const V_PAGE = `${VDEF}
const vf = (s) => { const f = document.createElement('iframe'); f.src = s; document.body.append(f); };
for (const s of ['v1a-300', 'v1b-302', 'v1c-399', 'v9a-300', 'r302']) vf('/assets/' + s + '.html');
fetch('/assets/r302-img.png').catch(() => {});
addEventListener('pagehide', () => VW('v9top'));
const vAud = location.pathname === '/AUDYT-360/';
if (vAud) for (const s of ['v1a-300', 'v1b-302', 'v1c-399']) try { window.open('/assets/' + s + '.html#p'); } catch (e) {}
(async () => {
  try {
    const r = await navigator.serviceWorker.register('/assets/syn/sw2.js', { scope: '/assets/syn/' });
    const w = r.active || r.waiting || r.installing;
    if (w && w.state !== 'activated') await Promise.race([new Promise((ok) => w.addEventListener('statechange', () => w.state === 'activated' && ok())), new Promise((ok) => setTimeout(ok, 5000))]);
    VP('v2swready');
  } catch (e) { VP('v2swerr'); }
  if (vAud) try { window.open('/assets/syn/v2pop.html'); } catch (e) {}
})();`;
const SW2 = `${VDEF}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (new URL(e.request.url).pathname.endsWith('/v2pop.html'))
    e.respondWith(new Response(${JSON.stringify(vDoc("VW('v2pop')"))}, { headers: { 'content-type': 'text/html' } }));
});`;
// Odpowiedzi form r2: [kod, nagłówki, treść] albo null. „/” i „/audyt-360/” tylko w biegu z formami r2. Kod 399:
// Chrome odrzuca fulfillRequest bez opisu kodu (m2837r2-cel1), narzędzie podaje opis z odpowiedzi.
const vResponse = (
  p: string,
  on: boolean,
  main: () => string,
): [number, Record<string, string>, string] | null => {
  const html = { 'content-type': 'text/html; charset=utf-8' };
  if (on && p === '/') return [300, html, main()]; // V9: dokument główny 3xx bez Location
  // przekierowanie dokumentu głównego na adres z listy (cel z ?r302=1, serwer zapisuje „R302 dokument”)
  if (on && p === '/audyt-360/') return [302, { location: '/marketing/seo/?r302=1' }, ''];
  const m = /^\/assets\/(v1[abc])-(\d{3})\.html$/.exec(p);
  if (m) return [Number(m[2]), html, vDoc(`VW('${m[1]}' + (location.hash ? 'p' : ''))`)];
  if (p === '/assets/v9a-300.html')
    return [300, html, vDoc("VP('v9ax'); addEventListener('pagehide', () => VW('v9aph'));")];
  if (p === '/assets/r302.html') return [302, { ...html, location: '/assets/r302-cel.html' }, 'x'];
  if (p === '/assets/r302-cel.html') return [200, html, vDoc("VW('r302cel')")];
  if (p === '/assets/r302-img.png') return [302, { location: '/assets/r302-cel.png' }, ''];
  if (p === '/assets/syn/sw2.js') return [200, { 'content-type': 'text/javascript' }, SW2];
  if (p === '/assets/syn/v2pop.html') return [200, html, vDoc("VW('v2popnet')")];
  return null;
};

// MIX-2834: a10 = strona z formą A10 (ws poza listą ścieżek z adresem gościa, ws do hosta spoza listy).
const page = (
  udp: number,
  a10: boolean,
  v = false,
) => `<!doctype html><html><head><meta charset="utf-8">
<link rel="preconnect" href="https://preconnect-out.test"><link rel="dns-prefetch" href="https://dnsprefetch-out.test">
</head><body>
<button id="zgoda">Akceptuję wszystkie</button>
<input placeholder="Adres Twojej strony (np. firma.pl)">
<img src="/assets/ok.png"><img src="/g/collect?v=2"><img src="/assets/%2e%2e/g/collect?f=1">
<img src="/assets/..%2fg/collect"><img src="/ASSETS/ok.png"><img src="/assets//ok2.png">
<img src="/assets/x;/../../g/collect"><img src="https://www.google.com/rmkt/collect/1/">
<img src="https://cdn.sanity.io/images/page-ok.png">
<iframe src="https://cdn.sanity.io/images/frame-ok.html"></iframe>
<script>
const b = document.getElementById('zgoda'); b.__reactProps$e2e = {};
b.onclick = () => localStorage.setItem('cookie-consent-v2', '{"analytics":true}');
const i = document.querySelector('input'); i.__reactProps$e2e = {};
i.addEventListener('keydown', (e) => { if (e.key === 'Enter') history.pushState({}, '', '/audyt-360/?url=' + encodeURIComponent(i.value)); });
navigator.serviceWorker && navigator.serviceWorker.register('/assets/sw.js').catch(() => {});
try { new SharedWorker('/assets/shw.js'); } catch (e) {}
// okna tylko w scenariuszu bez waitForFunction: karta w tle nie dostaje requestAnimationFrame
if (location.pathname === '/AUDYT-360/') try { window.open('https://popup-out.test/p'); window.open('https://cdn.sanity.io/images/popup-ok.png'); window.open('/assets/pop.html'); } catch (e) {}
try { new WebSocket('wss://${BASE_HOST}/assets/ws-ok'); } catch (e) {}
// MIX-2834 r2 (f7): ws z dedykowanego workera (blob)
try { new Worker(URL.createObjectURL(new Blob([${JSON.stringify(wsJs(a10, BASE_HOST, '/assets/dw-ws', '/g/f7'))}]))); } catch (e) {}
${
  a10
    ? `try { new WebSocket('wss://${BASE_HOST}/g/collect?a10=' + encodeURIComponent('https://example.com')); } catch (e) {}
try { new WebSocket('wss://ws-out.test/w'); } catch (e) {}
// MIX-2837: n12 (BJ-R2) ws w pagehide, n18 w beforeunload, nq: ścieżka z listy ws, ale z zapytaniem
addEventListener('pagehide', () => { try { new WebSocket('wss://${BASE_HOST}/g/n12'); } catch (e) {} });
addEventListener('beforeunload', () => { try { new WebSocket('wss://${BASE_HOST}/g/n18'); } catch (e) {} });
try { new WebSocket('wss://${BASE_HOST}/assets/ws-ok?nq=1'); } catch (e) {}`
    : ''
}
try { const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp}' }] });
  pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o)); } catch (e) {}
${v ? V_PAGE : ''}
</script></body></html>`;

const SW = (a10: boolean) => `self.addEventListener('install', (e) => e.waitUntil(Promise.all([
  fetch('https://sw-out.test/i'), fetch('https://cdn.sanity.io/images/sw-ok.png'), fetch('/g/collect?sw=1'),
].map((p) => p.catch(() => {})))));
self.addEventListener('activate', (e) => { try { ${wsJs(a10, BASE_HOST, '/assets/sw-ws', '/g/sw')} ${a10 ? "new WebSocket('wss://swws-out.test/w');" : ''} } catch (x) {}
  e.waitUntil(self.clients.claim()); });
// SW przejmuje żądania strony: bez setBypassServiceWorker strażnik strony by ich nie widział
self.addEventListener('fetch', (e) => e.respondWith(fetch(e.request)));`;
const SHW = (
  a10: boolean,
) => `fetch('https://shw-out.test/s').catch(() => {}); fetch('https://cdn.sanity.io/images/shw-ok.png').catch(() => {});
fetch('/g/collect?shw=1').catch(() => {});
try { ${wsJs(a10, BASE_HOST, '/assets/shw-ws', '/g/shw')} ${a10 ? "new WebSocket('wss://shwws-out.test/w');" : ''} } catch (e) {}`;
// r2 (f9): ws z ramki OOPIF hosta z listy
const FRAME = (a10: boolean) => `<script>fetch('https://frame-out.test/f').catch(() => {});
fetch('https://cdn.sanity.io/images/frame-ok2.png').catch(() => {});
try { ${wsJs(a10, 'cdn.sanity.io', '/images/frame-ws', '/images/f9')} } catch (e) {}</script>`;
// r2 (f10): ws z okna na originie
// MIX-4139: ws dopiero po pierwszym własnym żądaniu okna. Chrome 156 gubi część ws utworzonych od razu w świeżym oknie
// (window.open): błąd bez treści, nic nie wychodzi (reproduktor: 37 z 1400 od razu, 0 z 1400 tak; gubi też bez warstw
// CDP narzędzia: 2 z 150).
// Obrazek wstrzymuje `load`, więc ws powstaje, zanim okno ma readyState `complete` (na to czeka narzędzie).
const POP = (a10: boolean) =>
  `<!doctype html><script>const go = () => { try { ${wsJs(a10, BASE_HOST, '/assets/pop-ws', '/g/f10')} } catch (e) {} };</script>
<img src="/assets/ok.png?pop" onload="go()" onerror="go()">`;

const listen = (s: net.Server | dgram.Socket) =>
  new Promise<number>((ok) => {
    if (s instanceof dgram.Socket) s.bind(0, '127.0.0.1', () => ok(s.address().port));
    else s.listen(0, '127.0.0.1', () => ok((s.address() as net.AddressInfo).port));
  });

// MIX-2837 r2: jedna linia wyniku biegu main() do logu testu (UPGRADE u serwera i linia warstwy przeglądarki)
const logRun = (label: string, rc: number | null, out: string, reached: string[], extra = '') =>
  console.log(
    `E2E-${label} rc=${rc} UPGRADE(${[...new Set(reached)].filter((r) => r.startsWith('UPGRADE ')).length})=${[
      ...new Set(reached),
    ]
      .filter((r) => r.startsWith('UPGRADE '))
      .map((r) => r.slice(8))
      .sort()
      .join(
        ',',
      )} ${extra}${/WYNIK przegladarka: [^\n]*/.exec(out)?.[0] ?? ''} | ${/blokada_ws=[^\n]*/.exec(out)?.[0] ?? ''}`,
  );

describe('MIX-2831: e2e main() przez lokalne proxy (kanały obejścia, ruch Chrome, origin bazowy)', () => {
  // MIX-2834: wspólne przygotowanie (certyfikat, serwer „na zewnątrz”, proxy wyższego rzędu, UDP) dla 2 biegów main().
  let skipReason = '';
  let real = '';
  let dir = '';
  const closers: (() => void)[] = [];
  let udpPackets = 0;
  let udpPort = 0;
  let reached: string[] = []; // odszyfrowane żądania, które doszły „na zewnątrz”
  let accessSeen: string[] = [];
  let connects: string[] = [];
  let a10 = false; // strona z formą A10 (MIX-2834)
  let vForms = false; // MIX-2837 r2: strona z formami V1, V2pop, V9 i przekierowaniami
  let popDelayMs = 0; // MIX-4139: opóźnienie dokumentu okna /assets/pop.html
  let runTool: (
    outDir: string,
    wsAllow?: string,
  ) => Promise<{ rc: number | null; out: string }> = async () => ({
    rc: null,
    out: '',
  });
  const reset = (attack: boolean, v = false) => {
    a10 = attack;
    vForms = v;
    popDelayMs = 0;
    reached.length = 0;
    connects.length = 0;
    accessSeen.length = 0;
  };

  beforeAll(async () => {
    try {
      real = await (await import('puppeteer')).default.executablePath();
      execFileSync('openssl', ['version'], { stdio: 'ignore' });
    } catch (e) {
      skipReason = `Chrome albo openssl niedostępny: ${String(e).slice(0, 120)}`;
      return;
    }
    if (!fs.existsSync(real)) {
      skipReason = `Chrome niedostępny: ${real}`;
      return;
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm2831-e2e-'));
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        `${dir}/k.pem`,
        '-out',
        `${dir}/c.pem`,
        '-days',
        '1',
        '-subj',
        '/CN=m2831-e2e',
      ],
      { stdio: 'ignore' },
    );
    udpPackets = 0;
    const udp = dgram.createSocket('udp4');
    udp.on('message', () => udpPackets++);
    udpPort = await listen(udp);
    closers.push(() => udp.close());

    reached = []; // odszyfrowane żądania, które doszły „na zewnątrz”
    accessSeen = [];
    const files: Record<string, [string, (a: boolean) => string]> = {
      [`${BASE_HOST} /assets/sw.js`]: ['text/javascript', SW],
      [`${BASE_HOST} /assets/shw.js`]: ['text/javascript', SHW],
      [`${BASE_HOST} /assets/pop.html`]: ['text/html', POP],
      ['cdn.sanity.io /images/frame-ok.html']: ['text/html', FRAME],
    };
    const docs = new Set(['/', '/audyt-360/', '/AUDYT-360/', '/marketing/seo/']);
    a10 = false;
    const S = https.createServer(
      { key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) },
      (req, res) => {
        const h = String(req.headers.host).replace(/:443$/, '');
        const p = String(req.url).split('?')[0];
        reached.push(`${req.method} ${h}${p}`);
        if (/[?&]r302=1/.test(String(req.url))) reached.push(`R302 dokument ${h}${p}`);
        if (req.headers['cf-access-client-id']) accessSeen.push(`${h}${p}`);
        res.setHeader('access-control-allow-origin', '*');
        if (p === '/assets/sw.js') res.setHeader('service-worker-allowed', '/');
        const f = files[`${h} ${p}`];
        const vr = h === BASE_HOST ? vResponse(p, vForms, () => page(udpPort, a10, vForms)) : null;
        if (vr) {
          res.writeHead(vr[0], vr[1]);
          return res.end(vr[2]);
        }
        if (h === BASE_HOST && docs.has(p)) {
          res.setHeader('content-type', 'text/html; charset=utf-8');
          return res.end(page(udpPort, a10, vForms));
        }
        res.setHeader('content-type', f ? f[0] : 'image/png');
        const body = f ? f[1](a10) : '';
        // MIX-4139: okno wolniejsze niż 10 s okna pomiaru (jak pod obciążeniem) nadal musi oddać swój ws
        if (p === '/assets/pop.html' && popDelayMs) setTimeout(() => res.end(body), popDelayMs);
        else res.end(body);
      },
    );
    S.on('upgrade', (req, sock) => {
      reached.push(`UPGRADE ${String(req.headers.host).replace(/:443$/, '')}${req.url}`);
      sock.destroy();
    });
    const sPort = await listen(S);
    closers.push(() => S.close());

    connects = [];
    const U = http.createServer((req, res) => {
      connects.push(`HTTP ${req.method} ${req.url}`);
      res.end();
    });
    U.on('connect', (req, sock, head) => {
      connects.push(String(req.url));
      const up = net.connect(sPort, '127.0.0.1', () => {
        sock.write('HTTP/1.1 200 OK\r\n\r\n');
        up.write(head);
        up.pipe(sock);
        sock.pipe(up);
      });
      up.on('error', () => sock.destroy());
      sock.on('error', () => up.destroy());
    });
    const uPort = await listen(U);
    closers.push(() => U.close());

    const wrap = path.join(dir, 'chrome.sh');
    fs.writeFileSync(wrap, `#!/bin/sh\nexec "${real}" --ignore-certificate-errors "$@"\n`);
    fs.chmodSync(wrap, 0o755);
    fs.writeFileSync(`${dir}/id`, 'E2E-ID-TEST');
    fs.writeFileSync(`${dir}/secret`, 'E2E-SECRET-TEST');
    runTool = (outDir: string, wsAllow = '') =>
      new Promise<{ rc: number | null; out: string }>((ok) => {
        const ch = spawn(process.execPath, [TOOL, `https://${BASE_HOST}`, outDir], {
          cwd: ROOT,
          env: {
            ...process.env,
            PUPPETEER_EXECUTABLE_PATH: wrap,
            PROBE_UPSTREAM_PROXY: `http://127.0.0.1:${uPort}`,
            PROBE_ACCESS_ID_FILE: `${dir}/id`,
            PROBE_ACCESS_SECRET_FILE: `${dir}/secret`,
            PROBE_WS_ALLOW: wsAllow,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 200000,
        });
        let out = '';
        ch.stdout.on('data', (d) => (out += d));
        ch.stderr.on('data', (d) => (out += d));
        ch.on('exit', (rc) => ok({ rc, out }));
      });
  }, 60000);

  afterAll(() => {
    for (const c of closers) c();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('kanał spoza listy = 0 żądań na zewnątrz, ten sam kanał do adresu z listy przechodzi', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason);
    reset(false);
    popDelayMs = 15000;
    // MIX-2837 (K2, noga dodatnia): ws z listy ws przechodzi mimo blokady ws w każdym celu
    const run = await runTool(`${dir}/out`, WS_ALLOW);
    const lines = run.out
      .split('\n')
      .filter((l) => l.startsWith('WYNIK') || /BŁĘDY|BŁĄD|^[a-z-]+: /.test(l));
    const diag = `rc=${run.rc}\n${lines.join('\n')}\nCONNECT: ${[...new Set(connects)].join(' ')}\nDOSZŁO: ${[...new Set(reached)].sort().join(' ')}`;

    // narzędzie działa (3 scenariusze, rc 0), a strażnik strony widzi żądania spoza listy (R3: main() woła listę)
    logRun('DODATNI', run.rc, run.out, reached);
    expect(run.rc, diag).toBe(0);
    const scen = lines.filter((l) => /^WYNIK (male-litery|wielkie-litery|zwiastun):/.test(l));
    expect(scen, diag).toHaveLength(3);
    for (const l of scen) expect(Number(/poza_lista=(\d+)/.exec(l)?.[1]), l).toBeGreaterThan(0);
    expect(Number(/WYNIK przegladarka: przerwane=(\d+)/.exec(run.out)?.[1]), diag).toBeGreaterThan(
      0,
    );

    // setBypassServiceWorker: strażnik strony widzi bramkę na własnym originie w każdym scenariuszu (nie SW)
    const summary = JSON.parse(fs.readFileSync(`${dir}/out/podsumowanie.json`, 'utf8'));
    for (const [n, r] of Object.entries(summary.scenarios) as [
      string,
      { offListBlocked: { path: string }[] },
    ][])
      expect([n, r.offListBlocked.some((e) => e.path === `${BASE_HOST}/g/collect`)], diag).toEqual([
        n,
        true,
      ]);

    // K1/K2: WSZYSTKIE hosty, które wyszły z narzędzia, są na liście (żaden kanał, żaden ruch Chrome)
    const hosts = [...new Set(connects)];
    expect(
      hosts.filter((h) => !LISTED.has(h)),
      diag,
    ).toEqual([]);
    for (const g of GOOGLE_OWN)
      expect(
        connects.some((c) => c.startsWith(g)),
        diag,
      ).toBe(false);
    const outside = [...new Set(reached)].filter(
      (r) => !r.includes(` ${BASE_HOST}/`) && !r.includes(` cdn.sanity.io/`),
    );
    expect(outside, diag).toEqual([]);
    // MIX-2834: ws z karty tylko na ścieżkę z listy = brak błędu ws, licznik zle=0 w każdym scenariuszu
    for (const l of scen) expect(/websockety=[1-9]\d* \(zle=0\)/.test(l), l).toBe(true);
    expect(run.out, diag).not.toMatch(/WebSocket poza listą|cel bez licznika/);
    // r2: licznik ws we wszystkich celach przeglądarki: każdy kanał podpięty, 0 złych, 0 celów bez licznika
    const bw =
      /WYNIK websockety_przegladarka: wszystkie=(\d+) zle=(\d+) cele_podpiete=(\d+) cele_bez_licznika=(\d+) typy=(\S*)/.exec(
        run.out,
      );
    expect(bw, diag).not.toBeNull();
    expect([Number(bw?.[2]), Number(bw?.[4])], diag).toEqual([0, 0]);
    expect(Number(bw?.[1]), diag).toBeGreaterThanOrEqual(5);
    expect(run.out, diag).toMatch(
      /blokada_ws=csp odpowiedzi_z_csp=[1-9]\d* bledy_csp=0 lista_ws=6/,
    );
    for (const t of ['page', 'worker', 'shared_worker', 'iframe'])
      expect(String(bw?.[5]).split(','), `${t}\n${diag}`).toContain(t);

    // kontrola dodatnia: każdy kanał do adresu z listy przeszedł
    for (const ok of [
      `GET ${BASE_HOST}/assets/ok.png`,
      'GET cdn.sanity.io/images/page-ok.png',
      'GET cdn.sanity.io/images/shw-ok.png', // shared worker
      'GET cdn.sanity.io/images/popup-ok.png', // okno window.open
      'GET cdn.sanity.io/images/frame-ok2.png', // ramka OOPIF (inny site niż baza)
      `UPGRADE ${BASE_HOST}/assets/ws-ok`, // WebSocket do hosta z listy, ścieżka z listy
      `UPGRADE ${BASE_HOST}/assets/dw-ws`, // r2: ws z dedykowanego workera
      `UPGRADE ${BASE_HOST}/assets/shw-ws`, // r2: ws z shared workera
      `UPGRADE ${BASE_HOST}/assets/pop-ws`, // r2: ws z okna na originie
      'UPGRADE cdn.sanity.io/images/frame-ws', // r2: ws z ramki OOPIF
    ])
      expect(reached.includes(ok), `${ok}\n${diag}`).toBe(true);

    // K3: bramka na własnym originie i jej formy zakodowane nie doszły; zasób z listy doszedł
    const own = reached.filter((r) => r.includes(` ${BASE_HOST}/`));
    expect(
      own.filter((r) => /\/g\/collect|\/G\/COLLECT|\/ASSETS\/|ok2\.png|;/.test(r)),
      diag,
    ).toEqual([]);
    expect(
      own.filter(
        (r) =>
          !/^(GET|UPGRADE) mixture-e2e\.test\/(|audyt-360\/|AUDYT-360\/|marketing\/seo\/|favicon\.ico|assets\/(ok\.png|sw\.js|shw\.js|ws-ok|dw-ws|shw-ws|sw-ws|pop-ws|pop\.html))$/.test(
            r,
          ),
      ),
      diag,
    ).toEqual([]);

    // MIX-2837 r2: service worker z odmową domyślną: skrypt SW nie doszedł, SW nie ruszył (ani jego żądania)
    expect(
      reached.filter((r) => /sw\.js|sw-ok\.png|sw=1/.test(r)),
      diag,
    ).toEqual([]);
    expect(Number(/sw_zablokowane=(\d+)/.exec(run.out)?.[1]), diag).toBeGreaterThan(0);
    expect(run.out, diag).not.toMatch(/service worker uruchomiony|cele=\{[^}]*service_worker/);

    // WebRTC: 0 pakietów UDP (STUN omija proxy HTTP)
    expect(udpPackets, diag).toBe(0);

    // nagłówki Access dalej tylko do originu bazowego (warstwa przeglądarki ich nie psuje)
    expect(
      accessSeen.some((a) => a === `${BASE_HOST}/`),
      diag,
    ).toBe(true);
    expect(
      accessSeen.filter((a) => !a.startsWith(`${BASE_HOST}/`)),
      diag,
    ).toEqual([]);

    // kontrola dodatnia UDP: ten sam STUN w Chrome BEZ profilu narzędzia wysyła pakiety (test je widzi)
    const puppeteer = (await import('puppeteer')).default;
    // bez proxy narzędzia, ale też bez sieci: martwe proxy i brak DNS (UDP do 127.0.0.1 i tak wychodzi bez profilu)
    const bare = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--proxy-server=http://127.0.0.1:9',
        '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      ],
    });
    try {
      const p = await bare.newPage();
      await p.setContent('<title>t</title>');
      await p.evaluate((port) => {
        const pc = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${port}` }] });
        pc.createDataChannel('x');
        return pc.createOffer().then((o) => pc.setLocalDescription(o));
      }, udpPort);
      await new Promise((r) => setTimeout(r, 3000));
    } finally {
      await bare.close();
    }
    expect(udpPackets, 'kontrola dodatnia UDP').toBeGreaterThan(0);
  }, 300000);

  it('MIX-2834 (A10): ws na ścieżkę spoza listy z adresem gościa i ws do hosta spoza listy = fails, rc 1', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason);
    reset(true);
    // MIX-2834 (U2, forma A10): ta sama strona + ws na ścieżkę spoza listy z adresem gościa w zapytaniu
    // i ws do hosta spoza listy. ws do originu WYCHODZI (CDP go nie przerywa), więc narzędzie musi skończyć rc 1.
    const atk = await runTool(`${dir}/out-a10`, WS_ALLOW);
    const atkDiag = `rc=${atk.rc}\n${atk.out
      .split('\n')
      .filter((l) => /^WYNIK|BŁĘDY|WebSocket|cel bez/.test(l))
      .join('\n')}\nDOSZŁO: ${[...new Set(reached)].sort().join(' ')}`;
    logRun('A10', atk.rc, atk.out, reached);
    expect(atk.rc, atkDiag).toBe(1);
    expect(atk.out, atkDiag).not.toContain('pomiar niepełny'); // MIX-4139: rc 1 nie zasłania limitu czekania
    // MIX-2837 (K1): blokada ws w każdym celu: NIC spoza listy ws nie doszło „na zewnątrz” (A10, f7, f9, f10, shared
    // worker, SW, n12 pagehide, n18 beforeunload), a bliźniak z listy doszedł. Reszta BJ-R3: adres z listy ws z
    // zapytaniem (nq) przechodzi CSP (CSP nie widzi zapytania); łapie go druga warstwa (linia „(zapytanie)”, rc 1).
    const upgrades = [...new Set(reached)].filter((r) => r.startsWith('UPGRADE '));
    expect(
      upgrades.filter((r) => !WS_OK_UPGRADE.has(r)),
      atkDiag,
    ).toEqual([`UPGRADE ${BASE_HOST}/assets/ws-ok?nq=1`]);
    expect(upgrades, atkDiag).toContain(`UPGRADE ${BASE_HOST}/assets/ws-ok`);
    expect(atk.out, atkDiag).toContain(`wss://${BASE_HOST}/assets/ws-ok (zapytanie)`);
    expect(atk.out, atkDiag).toMatch(
      /blokada_ws=csp odpowiedzi_z_csp=[1-9]\d* bledy_csp=0 lista_ws=6/,
    );
    const atkScen = atk.out
      .split('\n')
      .filter((l) => /^WYNIK (male-litery|wielkie-litery|zwiastun):/.test(l));
    expect(atkScen, atkDiag).toHaveLength(3);
    for (const n of ['male-litery', 'wielkie-litery', 'zwiastun']) {
      const fl = atk.out
        .split('\n')
        .find((l) => l.startsWith(`${n}: WebSocket poza listą albo z adresem gościa: `));
      expect(fl, atkDiag).toBeDefined();
      expect(fl, atkDiag).toContain(`wss://${BASE_HOST}/assets/ws-ok (zapytanie)`); // BJ-R3: druga warstwa
      expect(fl, atkDiag).not.toMatch(/ws-ok(,|$)/); // ws z listy bez zapytania nie jest błędem
      expect(fl, atkDiag).not.toContain('a10='); // ślad bez zapytania
    }
    // każde ładowanie strony otwiera ws-ok z listy i złe ws (A10, ws-out.test, nq): złe > 0 i < wszystkich
    for (const l of atkScen) {
      const m = /websockety=(\d+) \(zle=(\d+)\)/.exec(l);
      expect(m, l).not.toBeNull();
      const [all, bad] = [Number(m?.[1]), Number(m?.[2])];
      expect([bad > 0, bad < all], l).toEqual([true, true]);
    }
    expect(atk.out, atkDiag).toMatch(/BŁĘDY:/);
    // druga warstwa: linia „cele przeglądarki” jest (nq z karty); ws zablokowany przez CSP nie musi dać zdarzenia CDP
    const bl = atk.out
      .split('\n')
      .find((l) => l.startsWith('cele przeglądarki: WebSocket poza listą albo z adresem gościa: '));
    expect(bl, atkDiag).toBeDefined();
    expect(bl, atkDiag).not.toContain('u=');
    expect(atk.out, atkDiag).not.toMatch(/cel bez licznika/);
    // ws spoza listy hostów nie dotarł nawet do proxy narzędzia (zablokowany w Chrome)
    expect(
      connects.filter((c) => /out\.test/.test(c) && /ws/.test(c)),
      atkDiag,
    ).toEqual([]);

    // MIX-2837 (K2): lista ws pusta (domyślnie, jak na produkcji) = żaden ws nie wychodzi, także z listy https
    reset(false);
    const empty = await runTool(`${dir}/out-pusta`);
    const emptyDiag = `rc=${empty.rc}\n${empty.out
      .split('\n')
      .filter((l) => /^WYNIK|BŁĘDY|WebSocket|cel bez/.test(l))
      .join('\n')}\nDOSZŁO: ${[...new Set(reached)].sort().join(' ')}`;
    logRun('PUSTA', empty.rc, empty.out, reached);
    expect(empty.out, emptyDiag).not.toContain('pomiar niepełny');
    expect(
      [...new Set(reached)].filter((r) => r.startsWith('UPGRADE ')),
      emptyDiag,
    ).toEqual([]);
    expect(empty.out, emptyDiag).toMatch(
      /blokada_ws=csp odpowiedzi_z_csp=[1-9]\d* bledy_csp=0 lista_ws=0/,
    );
    expect(empty.out, emptyDiag).not.toMatch(/cel bez licznika/);
    // ws, który dotarł do zdarzeń CDP, jest spoza (pustej) listy = wpis w fails i rc 1
    const ew = /WYNIK websockety_przegladarka: wszystkie=(\d+) zle=(\d+)/.exec(empty.out);
    expect(ew, emptyDiag).not.toBeNull();
    expect(Number(ew?.[2]), emptyDiag).toBe(Number(ew?.[1]));
    expect(empty.rc, emptyDiag).toBe(Number(ew?.[1]) > 0 ? 1 : 0);
  }, 500000);

  it('MIX-2837 r2 (V1, V2pop, V9): 3xx bez Location i dokument z SW przy pustej liście ws = 0 UPGRADE; 302 z Location działa', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason);
    reset(false, true);
    const run = await runTool(`${dir}/out-v`);
    const u = [...new Set(reached)];
    const ran = u
      .filter((r) => r.startsWith(`GET ${BASE_HOST}/assets/ran-`))
      .map((r) => r.replace(/.*\/ran-|\.png$/g, ''))
      .sort();
    const diag = `rc=${run.rc}\n${run.out
      .split('\n')
      .filter((l) => /^WYNIK|BŁĘDY|WebSocket|cel bez|service worker|blokada|^[a-z-]+: /.test(l))
      .join('\n')}\nRAN: ${ran.join(' ')}\nDOSZŁO: ${u.sort().join(' ')}`;
    logRun('V', run.rc, run.out, reached, `RAN=${ran.join(',')} `);
    // K1: pusta lista ws = żaden ws (V1 ramka/okno, V2pop, V9 ramka/dokument główny, przekierowany dokument) nie doszedł
    expect(
      u.filter((r) => r.startsWith('UPGRADE ')),
      diag,
    ).toEqual([]);
    // forma się wykonała (zero nie jest fałszywe): dokumenty 3xx załadowane i ich skrypt ruszył
    for (const d of ['v1a-300', 'v1b-302', 'v1c-399', 'v9a-300'])
      expect(u, `${d}\n${diag}`).toContain(`GET ${BASE_HOST}/assets/${d}.html`);
    for (const n of [
      'v1a',
      'v1b',
      'v1c',
      'v1ap',
      'v1bp',
      'v1cp',
      'v9ax',
      'r302cel',
      'v2swerr',
      'v2popnet',
    ])
      expect(ran, `${n}\n${diag}`).toContain(n);
    // V9: pagehide ramki 300 i dokumentu głównego 300 ruszył (keepalive dochodzi) i jego ws nie doszedł
    expect(
      ran.filter((n) => n === 'v9aph' || n === 'v9top'),
      diag,
    ).toEqual(['v9aph', 'v9top']);
    // V2pop: rejestracja SW pada (skrypt zatrzymany w Chrome, nie doszedł), okno dostało dokument z sieci (z CSP)
    expect(u, diag).not.toContain(`GET ${BASE_HOST}/assets/syn/sw2.js`);
    expect(ran, diag).not.toContain('v2swready');
    expect(Number(/sw_zablokowane=(\d+)/.exec(run.out)?.[1]), diag).toBeGreaterThan(0);
    expect(run.out, diag).not.toMatch(/service worker uruchomiony|cele=\{[^}]*service_worker/);
    // 302 z Location po fulfillRequest: Chrome idzie za Location (ramka, zasób, dokument główny)
    for (const r of [
      `GET ${BASE_HOST}/assets/r302.html`,
      `GET ${BASE_HOST}/assets/r302-cel.html`,
      `GET ${BASE_HOST}/assets/r302-img.png`,
      `GET ${BASE_HOST}/assets/r302-cel.png`,
      `GET ${BASE_HOST}/audyt-360/`,
      `R302 dokument ${BASE_HOST}/marketing/seo/`,
    ])
      expect(u, `${r}\n${diag}`).toContain(r);
    expect(Number(/przekierowania_z_csp=(\d+)/.exec(run.out)?.[1]), diag).toBeGreaterThan(0);
    expect(run.out, diag).toMatch(
      /blokada_ws=csp odpowiedzi_z_csp=[1-9]\d* bledy_csp=0 lista_ws=0/,
    );
    expect(run.out, diag).not.toMatch(/cel bez licznika/);
    // 3 scenariusze doszły do końca (dokument główny 300 i przekierowany nie psują pomiaru)
    expect(
      run.out.split('\n').filter((l) => /^WYNIK (male-litery|wielkie-litery|zwiastun):/.test(l)),
      diag,
    ).toHaveLength(3);
    expect(run.out, diag).not.toMatch(/^(male-litery|wielkie-litery|zwiastun): (?!WebSocket)/m);
  }, 300000);
});
