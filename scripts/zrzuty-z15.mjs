#!/usr/bin/env node
// MIX-2579 (Z15, K1–K4): przycisk T15 „Sprawdź swoją stronę w minutę” w prawdziwej aplikacji
// (serwer Vite na 127.0.0.1, KAŻDE żądanie poza 127.0.0.1 przerwane: bez CMS, bez analityki, bez
// produkcji). Dwie nogi:
//  - flaga włączona: zrzuty 390 i 1440 px nagłówka (390: otwarte menu mobilne) i strony usługi
//    /marketing/seo/ (ekran z pierwszym pasem T15), klik T15 -> E1, axe (po przewinięciu całej
//    strony, pomiar od dołu — CLAUDE.md) bez naruszeń serious/critical, nagłówek bez poziomego
//    przewijania przy 1024/1280/1440 px;
//  - flaga wyłączona: zero elementów `[data-testid=audyt-wejscie]` i zero tekstu T15 na tych
//    samych stronach.
// Wynik: PNG i axe.json w tests/__pomiary__/z15/; rc 1 przy jakimkolwiek błędzie.
// `--base64` dopisuje pliki na stdout między znacznikami (bieg zdalny: pliki nie wracają, log tak).
// Wymaga Chromium dla playwright-core (jak scripts/zrzuty-z9.mjs). Uruchamiać przez bieg_testow.py.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'tests/__pomiary__/z15');
const T15 = 'Sprawdź swoją stronę w minutę';
const STRONY = ['/', '/marketing/seo/', '/web-development/', '/design/branding/'];
const BASE64 = process.argv.includes('--base64');
const axeZrodlo = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

async function przegladarka() {
  try {
    return await chromium.launch();
  } catch (e) {
    for (const p of [process.env.CHROMIUM_PATH, '/usr/local/bin/chromium', '/usr/bin/chromium']) {
      if (p && existsSync(p)) return chromium.launch({ executablePath: p });
    }
    throw e;
  }
}

async function serwer(flaga) {
  process.env.VITE_MM_AUDYT_NA_ZYWO = flaga;
  const s = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, proxy: {} },
  });
  await s.listen();
  return s;
}

const wyniki = [];
const pliki = [];
let zle = 0;
const blad = (msg) => {
  zle++;
  console.log(`BLAD ${msg}`);
};

async function strona(browser, baza, adres, w) {
  const page = await browser.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
  const bledy = [];
  page.on('pageerror', (e) => bledy.push(String(e)));
  await page.route('**/*', (r) => {
    const u = new URL(r.request().url());
    return u.hostname === '127.0.0.1' ? r.continue() : r.abort();
  });
  await page.goto(`${baza}${adres}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('header nav', { timeout: 60_000 });
  await page.waitForTimeout(1500);
  return { page, bledy };
}

/** Przewinięcie całej strony krokami (LazyHydrate whenVisible), axe bez powrotu na górę. */
async function axeOdDolu(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise((r) => setTimeout(r, 1200));
  });
  await page.addScriptTag({ content: axeZrodlo });
  return page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return r.violations.map((x) => ({
      id: x.id,
      impact: x.impact,
      cele: x.nodes.map((n) => n.target.join(' ')).slice(0, 5),
    }));
  });
}

const browser = await przegladarka();
try {
  // ---------- noga: flaga włączona ----------
  let s = await serwer('1');
  let baza = s.resolvedUrls.local[0].replace(/\/$/, '');
  mkdirSync(OUT, { recursive: true });
  for (const w of [390, 1440]) {
    for (const adres of STRONY) {
      const { page, bledy } = await strona(browser, baza, adres, w);
      const wNaglowku = await page.locator('header [data-testid="audyt-wejscie"]').count();
      const pasy = await page.locator('[data-testid="audyt-wejscie-sekcja"]').count();
      const nazwa = adres === '/' ? 'glowna' : adres.replace(/^\/|\/$/g, '').replace(/\//g, '-');
      if (adres === '/') {
        // Nagłówek: 1440 = menu desktop; 390 = otwarte menu mobilne.
        if (w === 390) {
          await page.click('button[aria-controls="mobile-menu"]');
          await page.waitForTimeout(900);
        }
        const widoczny = await page
          .locator('header [data-testid="audyt-wejscie"]')
          .filter({ visible: true })
          .count();
        if (widoczny !== 1) blad(`naglowek ${w}px: widocznych T15 = ${widoczny} (oczekiwano 1)`);
        const plik = path.join(OUT, `naglowek-${w}.png`);
        await page.screenshot({ path: plik });
        pliki.push(plik);
        if (w === 390) {
          await page.keyboard.press('Escape');
          await page.click('button[aria-controls="mobile-menu"]').catch(() => {});
          await page.waitForTimeout(600);
        }
      } else {
        if (pasy < 1) blad(`${adres} ${w}px: brak pasa T15`);
        if (adres === '/marketing/seo/') {
          await page.locator('[data-testid="audyt-wejscie-sekcja"]').first().scrollIntoViewIfNeeded();
          await page.evaluate(() => window.scrollBy(0, -300));
          await page.waitForTimeout(800);
          const plik = path.join(OUT, `usluga-marketing-seo-${w}.png`);
          await page.screenshot({ path: plik });
          pliki.push(plik);
        }
      }
      const v = await axeOdDolu(page);
      const powazne = v.filter((x) => x.impact === 'serious' || x.impact === 'critical');
      if (powazne.length) blad(`${adres} ${w}px axe: ${powazne.map((x) => x.id).join(',')}`);
      if (bledy.length) blad(`${adres} ${w}px bledy strony: ${bledy.length}`);
      const tekstyT15 = await page
        .locator('[data-testid="audyt-wejscie"]')
        .evaluateAll((els) => els.map((e) => e.textContent));
      if (tekstyT15.some((t) => t !== 'Sprawdź swoją stronę w minutę'))
        blad(`${adres} ${w}px: tekst przycisku inny niż T15`);
      wyniki.push({
        noga: 'wlaczona',
        adres,
        szerokosc: w,
        naglowek: wNaglowku,
        pasy,
        powazne,
        inne: v.filter((x) => !powazne.includes(x)).map((x) => `${x.id} (${x.impact})`),
        bledy,
      });
      console.log(
        `POMIAR wlaczona ${adres} ${w}px naglowek=${wNaglowku} pasy=${pasy} serious/critical=${powazne.length} inne=${
          v
            .filter((x) => !powazne.includes(x))
            .map((x) => x.id)
            .join(',') || 0
        } bledy=${bledy.length} plik=${nazwa}`,
      );
      await page.close();
    }
  }
  // Klik T15 -> E1 (nagłówek desktop i pas na stronie usługi).
  for (const [adres, sel] of [
    ['/', 'header [data-testid="audyt-wejscie"]'],
    ['/marketing/seo/', '[data-testid="audyt-wejscie-sekcja"] a'],
  ]) {
    const { page } = await strona(browser, baza, adres, 1440);
    await page.locator(sel).first().click();
    const e1 = await page
      .waitForSelector('[data-testid="ekran-e1"]', { timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    console.log(`KLIK ${adres} -> ${new URL(page.url()).pathname} E1=${e1 ? 1 : 0}`);
    if (!e1) blad(`klik T15 na ${adres} nie otworzyl E1`);
    await page.close();
  }
  // Nagłówek desktop bez poziomego przewijania i bez zawijania przycisku.
  for (const w of [1024, 1280, 1440]) {
    const { page } = await strona(browser, baza, '/', w);
    const m = await page.evaluate(() => {
      const a = document.querySelector('header [data-testid="audyt-wejscie"]');
      const r = a ? a.getBoundingClientRect() : null;
      return {
        przewijanie: document.documentElement.scrollWidth - window.innerWidth,
        wysokosc: r ? Math.round(r.height) : -1,
        prawa: r ? Math.round(r.right) : -1,
      };
    });
    console.log(`SZEROKOSC ${w}px przewijanie=${m.przewijanie} wysokosc_przycisku=${m.wysokosc} prawa=${m.prawa}`);
    if (m.przewijanie > 0 || m.wysokosc < 0 || m.wysokosc > 60 || m.prawa > w)
      blad(`naglowek ${w}px nie miesci przycisku (${JSON.stringify(m)})`);
    await page.close();
  }
  await s.close();

  // ---------- noga: flaga wyłączona ----------
  s = await serwer('');
  baza = s.resolvedUrls.local[0].replace(/\/$/, '');
  for (const w of [390, 1440]) {
    for (const adres of STRONY) {
      const { page } = await strona(browser, baza, adres, w);
      if (w === 390) {
        await page.click('button[aria-controls="mobile-menu"]');
        await page.waitForTimeout(600);
      }
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 600) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 80));
        }
      });
      const el = await page.locator('[data-testid^="audyt-wejscie"]').count();
      const tekst = await page.evaluate((t) => document.body.innerHTML.includes(t), T15);
      console.log(`POMIAR wylaczona ${adres} ${w}px elementy=${el} tekst_T15=${tekst ? 1 : 0}`);
      if (el || tekst) blad(`flaga wylaczona, ${adres} ${w}px: przycisk obecny`);
      wyniki.push({ noga: 'wylaczona', adres, szerokosc: w, elementy: el, tekst });
      await page.close();
    }
  }
  await s.close();
} finally {
  await browser.close();
}
writeFileSync(path.join(OUT, 'axe.json'), JSON.stringify(wyniki, null, 2) + '\n');
pliki.push(path.join(OUT, 'axe.json'));
console.log(`POMIARY razem=${wyniki.length} zle=${zle}`);
if (BASE64) {
  for (const p of pliki) {
    console.log(`=== PLIK ${path.basename(p)} ===`);
    console.log(readFileSync(p).toString('base64'));
    console.log(`=== KONIEC ${path.basename(p)} ===`);
  }
}
process.exit(zle ? 1 : 0);
