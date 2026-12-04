#!/usr/bin/env node
// MIX-2512: HAR — czy adres strony gościa z audytu (example.com) trafia do Zaraz/GA4.
// Uwagi U1/U2 weryfikatora MIX-2502. Tylko pomiar, zero zmian w stronie.
//
//   node scripts/probe-mix2512-har.mjs <https://host> <katalog-wyjścia>
//   PROBE_ACCESS_ID_FILE / PROBE_ACCESS_SECRET_FILE: pliki tokenu usługi Cloudflare Access (oba albo żaden;
//   tylko dla Preview *.pages.dev; produkcja bez tokenu).
//
// Zasady:
// - nagłówki Access idą WYŁĄCZNIE do żądań na origin Preview; do obcych originów są zdejmowane; nigdy nie
//   trafiają do HAR ani na stdout;
// - zgoda analityczna przyjęta w banerze („Akceptuję wszystkie”) na stronie głównej, potem scenariusz;
// - blokada analityki z scripts/lib/prod-safe.mjs (wymóg repo) i druga linia w decideRequest: KAŻDE żądanie
//   analityki (także i.js, s.js?z=, gtm.js) jest ZAPISYWANE (adres, nagłówki, treść), a potem PRZERYWANE;
//   nic nie dochodzi do GA4;
// - lista dozwolonych (MIX-2826): poza originem bazowym tylko ALLOWED_FOREIGN; reszta przerwana i policzona;
// - TYLKO ODCZYT: każde żądanie inne niż GET/HEAD (np. POST run_audit, który kreator wysyła sam po wejściu
//   z ?url=) jest przerywane i liczone; na produkcji nic się nie zapisuje;
// - trafienie = „example.com” (bez wielkości liter) w adresie, treści POST albo nagłówku Referer żądania
//   analitycznego: surowo, po 1–2 krotnym dekodowaniu procentowym i w ciągach base64 (Zaraz s.js?z=).
import fs from 'node:fs/promises';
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

/** true tylko dla originu bazowego (schemat+host+port), wpisów ALLOWED_FOREIGN i data:/blob: (bez sieci). */
export function isAllowed(u, baseOrigin) {
  const x = parse(u);
  if (!x) return false;
  if (x.protocol === 'data:' || x.protocol === 'blob:') return true;
  if (x.protocol !== 'https:' || x.username || x.password) return false;
  if (x.origin === baseOrigin) return true;
  if (x.port) return false;
  return ALLOWED_FOREIGN.some((a) => a.host === x.hostname && a.path.test(x.pathname));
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

  const safe = createProdSafe(base.origin);
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  safe.watchBrowser(browser);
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
      handler: (req) => {
        const u = req.url();
        countHost(u);
        const d = decideRequest(u, req.method(), req.headers(), base.origin, access);
        if (d.action === 'abort') {
          if (d.kind === 'analityka') record(req);
          else if (d.kind === 'poza-lista') {
            const h = req.headers();
            offList.push(offListEntry(phase, req.method(), u, h.referer, req.postData()));
          } else {
            const x = parse(u);
            writes.push({ phase, method: req.method(), path: x ? x.host + x.pathname : '?' });
          }
          return req.abort('blockedbyclient').catch(() => {});
        }
        return req.continue({ headers: d.headers }).catch(() => {});
      },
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
    r.documents = docs.map((d) => ({
      phase: d.phase,
      path: parse(d.url).pathname,
      status: d.status,
      ...analyzeDocument(d.body),
    }));
    await fs.writeFile(path.join(out, `${sc.name}.har`), buildHar(entries, scrub));
    summary.scenarios[sc.name] = r;
    await ctx.close();
  }
  await browser.close();
  const pv = safe.finish(); // exitCode 1 przy przecieku analityki albo karcie bez blokady
  summary.prodSafe = { blocked: safe.stats.blocked, passed: safe.stats.passed, ok: pv.ok };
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
      `WYNIK ${n}: trafienia=${r.hits.total} (zaraz=${r.hits.zaraz}, google=${r.hits.google}; url=${r.hits.inUrl}, treść=${r.hits.inBody}, referer=${r.hits.inReferer}) żądania_analityczne=${r.analyticsRequestsScenario} (zaraz=${r.zarazRequestsScenario}) kontrola_sciezki_audytu=${r.auditPathSeenScenario} beacony=${r.beaconsScenario} zapisy_przerwane=${r.writesBlocked.length} poza_lista=${r.offListBlocked.length} (z_adresem_goscia=${r.offListBlocked.filter((e) => e.guestHit).length}) adres_w_pasku=${r.guestInBarEver} do_ms=${r.guestInBarMs}`,
    );
  }
  if (summary.fails.length) {
    console.error('BŁĘDY:\n' + summary.fails.join('\n'));
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
