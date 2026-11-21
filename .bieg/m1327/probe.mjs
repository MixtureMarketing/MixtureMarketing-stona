#!/usr/bin/env node
/**
 * MIX-1327: próba strony głównej z buildu (wzór .bieg/m1269/probe.mjs: serwer statyczny na localhost,
 * ruch poza localhost abortowany, UA z dopiskiem MixtureE2E/1).
 *
 *   node .bieg/m1327/probe.mjs <dist> <out> on|off
 *
 * HTML z prerenderu (<dist>/index.html): linia [data-hero-price] (on: jedna, dokładne brzmienie, jeden link
 * /wycena/; off: brak, brak „Orientacyjnie:”).
 * Przeglądarka 390×844 (telefon) i 1366×768 (komputer): brak poziomego przewijania strony i linia w całości
 * w szerokości okna, CLS (wczytanie + 3 s + przewinięcie), axe wcag2a/aa/21aa/22aa (serious/critical na całej
 * stronie, z kontrastem), nazwa dostępna linku z drzewa dostępności Chrome, zrzut hero (PNG).
 * Wynik: <out>/probe-<tryb>.json; kod 0 = progi spełnione, 1 = nie, 2 = złe wywołanie.
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const [distArg, outArg, mode] = process.argv.slice(2);
if (!distArg || !outArg || !['on', 'off'].includes(mode)) {
  console.error('użycie: probe.mjs <dist> <out> on|off');
  process.exit(2);
}
const DIST = path.resolve(distArg);
const OUT = path.resolve(outArg);
await fs.mkdir(OUT, { recursive: true });
const EXACT =
  'Orientacyjnie: landing page od 2 500 zł · strona firmowa od 5 500 zł · sklep od 9 500 zł netto. Policz swoją wycenę →';
const norm = (t) => (t || '').replace(/\u00a0|&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  try {
    if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

const fails = [];
const check = (ok, msg) => {
  if (!ok) fails.push(msg);
};
const results = { mode };

// --- 1. HTML z prerenderu
const raw = await fs.readFile(path.join(DIST, 'index.html'), 'utf8');
const lines = [...raw.matchAll(/<p[^>]*data-hero-price[^>]*>([\s\S]*?)<\/p>/g)];
const lineText = lines[0] ? norm(lines[0][1].replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '')) : null;
const lineLinks = lines[0] ? [...lines[0][1].matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]) : [];
const wycenaStatus = (await fetch(ORIGIN + '/wycena/', { redirect: 'manual' })).status;
results.html = { lines: lines.length, lineText, lineLinks, wycenaStatus, hasLead: raw.includes('Orientacyjnie:') };
if (mode === 'on') {
  check(lines.length === 1, `HTML: linii ${lines.length}`);
  check(lineText === EXACT, `HTML: brzmienie „${lineText}”`);
  check(lineLinks.length === 1 && lineLinks[0] === '/wycena/', `HTML: linki ${JSON.stringify(lineLinks)}`);
  check(wycenaStatus === 200, `/wycena/: ${wycenaStatus}`);
} else {
  check(lines.length === 0 && !results.html.hasLead, `off: linia w HTML (${lines.length})`);
}

// --- 2. Przeglądarka
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 MixtureE2E/1';
const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
const axeSrc = await fs.readFile(path.resolve('node_modules/axe-core/axe.min.js'), 'utf8');
results.browser = {};
for (const vp of [
  { name: 'm390', width: 390, height: 844, mobile: true },
  { name: 'd1366', width: 1366, height: 768, mobile: false },
]) {
  const page = await browser.newPage();
  await page.setUserAgent(UA);
  await page.setViewport({
    width: vp.width,
    height: vp.height,
    isMobile: vp.mobile,
    hasTouch: vp.mobile,
    deviceScaleFactor: vp.mobile ? 2 : 1,
  });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (u.origin !== ORIGIN || req.method() !== 'GET') return req.abort();
    return req.continue();
  });
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('cookie-consent-v2', JSON.stringify({ analytics: false, marketing: false }));
    window.__cls = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 3000));
  const clsLoad = await page.evaluate(() => window.__cls);
  await page.screenshot({ path: path.join(OUT, `hero-${mode}-${vp.name}.png`) });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 3));
  await new Promise((r) => setTimeout(r, 1500));
  const clsAll = await page.evaluate(() => window.__cls);
  await page.evaluate(() => window.scrollTo(0, 0));
  await new Promise((r) => setTimeout(r, 500));
  const live = await page.evaluate(() => {
    const p = document.querySelector('[data-hero-price]');
    const r = p?.getBoundingClientRect();
    const a = p?.querySelector('a');
    return {
      hScroll: document.documentElement.scrollWidth > window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      line: p
        ? {
            text: p.textContent.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(),
            left: Math.round(r.left),
            right: Math.round(r.right),
            top: Math.round(r.top),
            height: Math.round(r.height),
            rows: Math.round(r.height / parseFloat(getComputedStyle(p).lineHeight)),
            links: p.querySelectorAll('a').length,
            href: a?.getAttribute('href'),
            fontSize: getComputedStyle(p).fontSize,
          }
        : null,
    };
  });
  let linkName = null;
  if (live.line) {
    // Drzewo dostępności Chrome (CDP), nie własne liczenie nazwy.
    const cdp = await page.createCDPSession();
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-hero-price] a',
    });
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const ax = nodes.find((n) => !n.ignored) ?? nodes[0];
    linkName = ax ? { role: ax.role?.value, name: ax.name?.value } : null;
    await cdp.detach();
  }
  await page.evaluate(axeSrc);
  const axeRes = await page.evaluate(async () => {
    const r = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
    const sc = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    const p = document.querySelector('[data-hero-price]');
    const inLine = r.violations
      .map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.filter((n) => {
          const el = document.querySelector(n.target[0]);
          return el && p && p.contains(el);
        }).length,
      }))
      .filter((v) => v.nodes > 0);
    return { seriousCritical: sc.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })), inLine };
  });
  results.browser[vp.name] = {
    clsLoad: +clsLoad.toFixed(4),
    clsAll: +clsAll.toFixed(4),
    ...live,
    linkName,
    axe: axeRes,
    errors,
  };
  check(clsAll <= 0.1, `${vp.name}: CLS ${clsAll}`);
  check(!live.hScroll, `${vp.name}: przewijanie poziome (${live.scrollWidth} > ${live.innerWidth})`);
  check(axeRes.seriousCritical.length === 0, `${vp.name}: axe ${JSON.stringify(axeRes.seriousCritical)}`);
  if (mode === 'on') {
    check(live.line && live.line.text === EXACT, `${vp.name}: brzmienie po hydratacji`);
    check(live.line && live.line.left >= 0 && live.line.right <= live.innerWidth, `${vp.name}: linia poza oknem`);
    check(live.line && live.line.links === 1 && live.line.href === '/wycena/', `${vp.name}: link`);
    check(linkName && linkName.role === 'link' && linkName.name === 'Policz swoją wycenę', `${vp.name}: nazwa linku ${JSON.stringify(linkName)}`);
    check(axeRes.inLine.length === 0, `${vp.name}: axe w linii ${JSON.stringify(axeRes.inLine)}`);
  } else {
    check(!live.line, `${vp.name}: off a linia jest`);
  }
  await page.close();
}
await browser.close();
server.close();
results.fails = fails;
await fs.writeFile(path.join(OUT, `probe-${mode}.json`), JSON.stringify(results, null, 2));
console.log(`PROBE ${mode}: ${fails.length ? 'FAIL ' + fails.join('; ') : 'OK'}`);
console.log(JSON.stringify(results));
process.exit(fails.length ? 1 : 0);
