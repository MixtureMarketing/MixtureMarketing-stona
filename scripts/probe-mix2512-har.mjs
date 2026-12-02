#!/usr/bin/env node
// MIX-2512: HAR na Preview — czy adres strony gościa z audytu (example.com) trafia do Zaraz/GA4.
// Uwagi U1/U2 weryfikatora MIX-2502. Tylko pomiar, zero zmian w stronie.
//
//   node scripts/probe-mix2512-har.mjs <https://host-preview> <katalog-wyjścia>
//   PROBE_ACCESS_ID_FILE / PROBE_ACCESS_SECRET_FILE: pliki tokenu usługi Cloudflare Access (oba albo żaden).
//
// Zasady:
// - nagłówki Access idą WYŁĄCZNIE do żądań na origin Preview; nigdy nie trafiają do HAR ani na stdout;
// - zgoda analityczna przyjęta w banerze („Akceptuję wszystkie”) na stronie głównej, potem scenariusz;
// - blokada analityki z scripts/lib/prod-safe.mjs (wymóg repo): KAŻDE żądanie analityki (także i.js, gtm.js)
//   jest ZAPISYWANE (adres, nagłówki, treść), a potem PRZERYWANE; nic nie dochodzi do GA4. Skutek: na domenie
//   z Zaraz widać próbę ładowania i.js (adres + Referer), ale nie beacony, które i.js wysłałby po załadowaniu;
// - trafienie = „example.com” (bez wielkości liter) w adresie, treści POST albo nagłówku Referer żądania
//   analitycznego, sprawdzane w postaci surowej i po 1–2 krotnym dekodowaniu procentowym.
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { createProdSafe } from './lib/prod-safe.mjs';

const NEEDLE = 'example.com';
const GUEST = 'https://example.com';
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 MixtureE2E/1';
const DROP_HEADERS =
  /^(cookie|authorization|cf-access-client-id|cf-access-client-secret|cf-access-jwt-assertion)$/i;

export function isAnalytics(u) {
  let x;
  try {
    x = new URL(u);
  } catch {
    return false;
  }
  if (x.pathname.startsWith('/cdn-cgi/zaraz/')) return true;
  return (
    /(^|\.)(google-analytics\.com|googletagmanager\.com|analytics\.google\.com|doubleclick\.net)$/i.test(
      x.hostname,
    ) ||
    (/(^|\.)google\.com$/i.test(x.hostname) && /^\/(ccm|pagead|g\/collect)/.test(x.pathname))
  );
}

export function isBeacon(u, method) {
  const x = new URL(u);
  if (x.pathname.startsWith('/cdn-cgi/zaraz/')) {
    // i.js i s.js to skrypty; wszystko inne (t, track, …) to wysyłka danych
    return !/\.js$/.test(x.pathname);
  }
  if (!isAnalytics(u)) return false;
  return method === 'POST' || /collect|\/ccm\/|\/pagead\//.test(x.pathname);
}

// Nagłówki Access dokładani WYŁĄCZNIE do żądań na dokładnie ten sam origin co Preview (schemat+host+port).
export function requestHeaders(url, baseOrigin, reqHeaders, access) {
  let origin = null;
  try {
    const x = new URL(url);
    if (x.protocol === 'https:') origin = x.origin; // blob:/data: mają origin rodzica, ale nie idą siecią
  } catch {
    /* data:, blob:, zły adres */
  }
  if (origin !== null && origin !== 'null' && origin === baseOrigin)
    return { ...reqHeaders, ...access };
  return { ...reqHeaders };
}

// Nagłówki do HAR: bez cookies, Authorization i nagłówków Access.
export function harHeaders(h) {
  return Object.fromEntries(Object.entries(h || {}).filter(([k]) => !DROP_HEADERS.test(k)));
}

// Każde wystąpienie wartości tokenu w tekście -> ***.
export function scrubSecrets(s, secretValues) {
  let t = String(s ?? '');
  for (const v of secretValues) if (v) t = t.split(v).join('***');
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

export function has(s) {
  if (!s) return false;
  return decodings(String(s)).some((d) => d.toLowerCase().includes(NEEDLE));
}

function snippet(s) {
  if (!s) return null;
  for (const d of decodings(String(s))) {
    const i = d.toLowerCase().indexOf(NEEDLE);
    if (i >= 0) return d.slice(Math.max(0, i - 80), i + 40);
  }
  return null;
}

async function main() {
  const [baseArg, outArg] = process.argv.slice(2);
  let base;
  try {
    base = new URL(baseArg);
  } catch {
    /* niżej */
  }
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

  const safe = createProdSafe(base.origin);
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  safe.watchBrowser(browser);
  const summary = {
    base: base.origin,
    accessHeaders: secretValues.length > 0,
    scenarios: {},
    fails: [],
  };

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
        const input = await page.waitForSelector('input[placeholder^="Adres Twojej strony"]', {
          timeout: 15000,
        });
        await input.click();
        await input.type(GUEST);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => location.pathname.toLowerCase().startsWith('/audyt-360'), {
          timeout: 15000,
        });
      },
    },
  ];
  const nav = { waitUntil: 'networkidle2', timeout: 45000 };

  for (const sc of scenarios) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1366, height: 768 });
    const entries = [];
    const docs = [];
    const zarazScripts = [];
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
    const record = (req, aborted) => {
      const u = req.url();
      entries.push({
        phase,
        t: Date.now(),
        method: req.method(),
        url: u,
        headers: harHeaders(req.headers()),
        postData: req.postData() ? String(req.postData()).slice(0, 50000) : null,
        beacon: isBeacon(u, req.method()),
        aborted,
      });
    };
    const countHost = (u) => {
      let x = null;
      try {
        x = new URL(u);
      } catch {
        /* data:, blob: */
      }
      if (x && x.origin !== base.origin && phase === 'scenariusz') {
        thirdPartyHosts[x.host] = (thirdPartyHosts[x.host] || 0) + 1;
      }
    };
    // prod-safe (wymóg repo): każde żądanie analityki jest PRZERYWANE; onBlocked zapisuje je (adres, Referer,
    // treść) przed przerwaniem. Reszta idzie przez handler z nagłówkami Access tylko dla originu Preview.
    await safe.protect(page, {
      userAgent: UA,
      onBlocked: (req) => {
        countHost(req.url());
        record(req, true);
      },
      handler: (req) => {
        const u = req.url();
        countHost(u);
        if (isAnalytics(u)) {
          // druga linia obrony: wzorzec probe szerszy niż prod-safe -> zapis i przerwanie beaconu
          const beacon = isBeacon(u, req.method());
          record(req, beacon);
          if (beacon) return req.abort('blockedbyclient').catch(() => {});
        }
        return req
          .continue({ headers: requestHeaders(u, base.origin, req.headers(), access) })
          .catch(() => {});
      },
    });
    page.on('response', async (res) => {
      const u = res.url();
      try {
        const x = new URL(u);
        if (x.origin === base.origin && res.request().resourceType() === 'document') {
          docs.push({
            phase,
            url: u,
            status: res.status(),
            body: await res.text().catch(() => ''),
          });
        }
        if (x.pathname.startsWith('/cdn-cgi/zaraz/') && /\.js$/.test(x.pathname)) {
          zarazScripts.push({
            phase,
            url: u,
            status: res.status(),
            body: await res.text().catch(() => ''),
          });
        }
      } catch {
        /* ignoruj */
      }
    });
    const r = { phaseUrls: {} };
    try {
      await page.goto(`${base.origin}/`, nav);
      const btn = await page.waitForSelector(
        'xpath/.//button[contains(., "Akceptuję wszystkie")]',
        {
          visible: true,
          timeout: 20000,
        },
      );
      await btn.click();
      await new Promise((ok) => setTimeout(ok, 4000));
      r.consent = await page.evaluate(() => localStorage.getItem('cookie-consent-v2'));
      phase = 'scenariusz';
      await sc.run(page);
      await new Promise((ok) => setTimeout(ok, 10000));
      r.finalUrl = await page.evaluate(() => location.pathname + location.search);
      r.windowZaraz = await page.evaluate(() => typeof window.zaraz);
      r.addressTimeline = await page.evaluate(() => window.__m2512 || []);
      r.guestInBarEver = r.addressTimeline.some((x) =>
        x.href.toLowerCase().includes('example.com'),
      );
      // ile ms adres gościa był w pasku: od pierwszego wpisu z example.com do pierwszego późniejszego bez niego
      const tl = r.addressTimeline;
      const iIn = tl.findIndex((x) => x.href.toLowerCase().includes('example.com'));
      const back =
        iIn < 0
          ? null
          : tl.slice(iIn + 1).find((x) => !x.href.toLowerCase().includes('example.com'));
      r.guestInBarMs = iIn < 0 ? 0 : back ? back.ms - tl[iIn].ms : 'do końca pomiaru';
    } catch (e) {
      summary.fails.push(`${sc.name}: ${scrub(e.message).slice(0, 300)}`);
    }
    const scen = entries.filter((e) => e.phase === 'scenariusz');
    const hit = (e) => has(e.url) || has(e.postData) || has(e.headers.referer);
    r.thirdPartyHostsScenario = thirdPartyHosts;
    r.analyticsRequests = entries.length;
    r.analyticsRequestsScenario = scen.length;
    r.zarazRequestsScenario = scen.filter((e) =>
      new URL(e.url).pathname.startsWith('/cdn-cgi/zaraz/'),
    ).length;
    r.googleRequestsScenario = scen.length - r.zarazRequestsScenario;
    r.beaconsScenario = scen.filter((e) => e.beacon).length;
    r.hits = {
      total: scen.filter(hit).length,
      zaraz: scen.filter((e) => hit(e) && new URL(e.url).pathname.startsWith('/cdn-cgi/zaraz/'))
        .length,
      google: scen.filter((e) => hit(e) && !new URL(e.url).pathname.startsWith('/cdn-cgi/zaraz/'))
        .length,
      inUrl: scen.filter((e) => has(e.url)).length,
      inBody: scen.filter((e) => has(e.postData)).length,
      inReferer: scen.filter((e) => has(e.headers.referer)).length,
    };
    r.hitSamples = scen
      .filter(hit)
      .slice(0, 5)
      .map((e) => ({
        method: e.method,
        path: (() => {
          const x = new URL(e.url);
          return x.host + x.pathname;
        })(),
        url: snippet(e.url),
        body: snippet(e.postData),
        referer: snippet(e.headers.referer),
      }));
    r.documents = docs.map((d) => {
      const b = (d.body || '').replace(/<!--[\s\S]*?-->/g, ''); // komentarze HTML nie są skryptami
      const firstScript = b.indexOf('<script');
      const iJs = b.indexOf('/cdn-cgi/zaraz/i.js');
      const iJsTag = iJs >= 0 ? b.lastIndexOf('<script', iJs) : -1;
      const scriptsBefore =
        iJsTag >= 0 ? (b.slice(0, iJsTag).match(/<script\b/g) || []).length : null;
      return {
        phase: d.phase,
        path: new URL(d.url).pathname,
        status: d.status,
        accessLogin: /cloudflareaccess\.com/.test(b),
        firstScriptPos: firstScript,
        zarazIjsPos: iJs,
        scriptsBeforeIjs: scriptsBefore,
        scrubIsFirstScript:
          firstScript >= 0 &&
          b.slice(firstScript, b.indexOf('</script>', firstScript)).includes('__mmAuditDeepLink'),
      };
    });
    r.zarazScripts = zarazScripts.map((z) => {
      const m = (
        z.body.match(/"?(historyChange|spa|trackHistory|history)[A-Za-z]*"?\s*:\s*[^,}]{1,20}/gi) ||
        []
      ).slice(0, 10);
      return {
        phase: z.phase,
        path: new URL(z.url).pathname,
        status: z.status,
        bytes: z.body.length,
        historyKeys: m,
      };
    });
    // HAR 1.2 (żądania analityczne + dokumenty), bez cookies i nagłówków Access
    const har = {
      log: {
        version: '1.2',
        creator: { name: 'probe-mix2512-har', version: '1' },
        entries: entries.map((e) => ({
          startedDateTime: new Date(e.t).toISOString(),
          time: 0,
          request: {
            method: e.method,
            url: e.url,
            httpVersion: 'HTTP/2',
            headers: Object.entries(e.headers).map(([name, value]) => ({
              name,
              value: scrub(value),
            })),
            queryString: [],
            cookies: [],
            headersSize: -1,
            bodySize: e.postData ? e.postData.length : 0,
            ...(e.postData
              ? { postData: { mimeType: e.headers['content-type'] || '', text: e.postData } }
              : {}),
          },
          response: {
            status: e.aborted ? 0 : -1,
            statusText: e.aborted ? 'przerwane (beacon)' : '',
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
    await fs.writeFile(path.join(out, `${sc.name}.har`), scrub(JSON.stringify(har, null, 1)));
    for (const z of zarazScripts.slice(0, 1))
      await fs.writeFile(path.join(out, `${sc.name}-zaraz-i.js.txt`), z.body);
    summary.scenarios[sc.name] = r;
    await ctx.close();
  }
  await browser.close();
  const pv = safe.finish(); // exitCode 1 przy przecieku analityki albo karcie bez blokady
  summary.prodSafe = { blocked: safe.stats.blocked, passed: safe.stats.passed, ok: pv.ok };
  if (!pv.ok) summary.fails.push(`prod-safe: ${pv.problems.join('; ')}`);
  const text = scrub(JSON.stringify(summary, null, 2));
  await fs.writeFile(path.join(out, 'podsumowanie.json'), text);
  console.log(text);
  for (const [n, r] of Object.entries(summary.scenarios)) {
    console.log(
      `WYNIK ${n}: trafienia=${r.hits.total} (zaraz=${r.hits.zaraz}, google=${r.hits.google}; url=${r.hits.inUrl}, treść=${r.hits.inBody}, referer=${r.hits.inReferer}) żądania_analityczne=${r.analyticsRequestsScenario} beacony=${r.beaconsScenario} adres_w_pasku=${r.guestInBarEver} do_ms=${r.guestInBarMs}`,
    );
  }
  // Status 404 dokumentu (np. /AUDYT-360/) to wynik pomiaru, nie błąd; błąd = strona logowania Access.
  const accessFail = Object.values(summary.scenarios).some((r) =>
    (r.documents || []).some((d) => d.accessLogin),
  );
  if (accessFail) summary.fails.push('dokument ze stroną logowania Cloudflare Access');
  if (summary.fails.length) {
    console.error('BŁĘDY:\n' + summary.fails.join('\n'));
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
