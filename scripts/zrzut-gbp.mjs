#!/usr/bin/env node
/**
 * MIX-2555 (posty w Profilu Firmy, teksty w MIX-1265): zrzuty górnej części stron
 * /audyt-360/ i /wycena/ jako PNG 1200×900 (viewport desktop 1200 szerokości, skala 1).
 *
 *   node scripts/zrzut-gbp.mjs [baseUrl] [--out=<katalog>] [--b64] [--bez-ukrycia]
 *
 *   baseUrl   domyślnie https://mixturemarketing.pl
 *   --out     domyślnie tests/__pomiary__/mix1265
 *   --b64     dodatkowo wypisz PNG jako base64 między liniami B64START/B64END
 *             (bieg w chmurze oddaje tylko log, plik wraca przez dekoder)
 *   --bez-ukrycia  kontrola strażnika: nie ukrywaj przycisku cookies; oczekiwany kod
 *             wyjścia 1 (przycisk_cookies=1). Do testu, nie do grafik.
 *
 * Przed zrzutem: baner cookies odrzucony („Odrzuć opcjonalne”, zero zgód), czcionki
 * załadowane (document.fonts.ready + status „loaded”), brak widocznych spinnerów
 * (.animate-spin, [aria-busy=true], role=progressbar), pływający przycisk ustawień
 * cookies (lewy dolny róg, 40×40) ukryty stylem tylko w tej karcie przeglądarki.
 * Każdy z tych warunków niespełniony = kod wyjścia 1 (zrzut i tak zapisany do obejrzenia).
 * Analityka zablokowana wspólnym modułem prod-safe (UA z dopiskiem MixtureE2E/1, MIX-894).
 * Tylko GET; skrypt niczego nie wysyła ani nie klika poza odrzuceniem zgód.
 */
import puppeteer from 'puppeteer';
import fs from 'node:fs';
import path from 'node:path';
import { createProdSafe } from './lib/prod-safe.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const BASE = (argv.find((a) => !a.startsWith('--')) || 'https://mixturemarketing.pl').replace(
  /\/$/,
  '',
);
const OUT = path.resolve(flag('out')?.split('=')[1] || 'tests/__pomiary__/mix1265');
const B64 = Boolean(flag('b64'));
const UKRYJ_PRZYCISK = !flag('bez-ukrycia');
const W = 1200;
const H = 900;
const STRONY = [
  ['audyt-360', '/audyt-360/'],
  ['wycena', '/wycena/'],
];

const PRZYCISK_SEL = '[aria-label="Ustawienia plików cookies"], .cookie-floating-btn';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const safe = createProdSafe(BASE);
const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
safe.watchBrowser(browser);
let fail = 0;

for (const [nazwa, sciezka] of STRONY) {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  await safe.protect(page, { handler: (req) => req.continue().catch(() => {}) });
  const res = await page.goto(`${BASE}${sciezka}`, { waitUntil: 'networkidle2', timeout: 60000 });
  const status = res ? res.status() : 0;

  // Baner cookies: odrzucenie zgód opcjonalnych (gdy baner jest widoczny).
  const banerSel = '[aria-label="Baner plików cookies"]';
  let odrzucono = false;
  try {
    await page.waitForSelector(banerSel, { visible: true, timeout: 8000 });
    const [btn] = await page.$$(`xpath/.//button[normalize-space()="Odrzuć opcjonalne"]`);
    if (btn) {
      await btn.click();
      odrzucono = true;
    }
    await page.waitForSelector(banerSel, { hidden: true, timeout: 5000 });
  } catch {
    /* baner się nie pojawił albo nie zniknął: sprawdzenie niżej */
  }

  // Pływający przycisk „Ustawienia plików cookies” po odrzuceniu banera: ukryty w zrzucie.
  if (UKRYJ_PRZYCISK) {
    await page.addStyleTag({ content: `${PRZYCISK_SEL} { visibility: hidden !important; }` });
  }

  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(1500); // animacje wejścia sekcji hero

  const stan = await page.evaluate(
    (sel, przyciskSel) => {
      const widoczny = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.top < window.innerHeight &&
          s.visibility !== 'hidden' &&
          s.display !== 'none' &&
          Number(s.opacity) > 0
        );
      };
      const spinnery = [
        ...document.querySelectorAll('.animate-spin, [aria-busy="true"], [role="progressbar"]'),
      ].filter(widoczny).length;
      const baner = [...document.querySelectorAll(sel)].filter(widoczny).length;
      const przycisk = [...document.querySelectorAll(przyciskSel)].filter(widoczny).length;
      return {
        fonts: document.fonts.status,
        spinnery,
        baner,
        przycisk,
        h1: (document.querySelector('h1')?.textContent || '').trim().slice(0, 80),
      };
    },
    banerSel,
    PRZYCISK_SEL,
  );

  const plik = path.join(OUT, `${nazwa}.png`);
  await page.screenshot({ path: plik, clip: { x: 0, y: 0, width: W, height: H } });
  const ok =
    status === 200 &&
    stan.fonts === 'loaded' &&
    stan.spinnery === 0 &&
    stan.baner === 0 &&
    stan.przycisk === 0;
  if (!ok) fail++;
  console.log(
    `ZRZUT ${nazwa}.png ${ok ? 'OK' : 'FAIL'} status=${status} odrzucono_zgody=${odrzucono} ` +
      `baner_widoczny=${stan.baner} przycisk_cookies=${stan.przycisk} fonts=${stan.fonts} spinnery=${stan.spinnery} ` +
      `bajty=${fs.statSync(plik).size} h1="${stan.h1}"`,
  );
  if (B64) {
    console.log(`B64START ${nazwa}.png`);
    console.log(fs.readFileSync(plik).toString('base64'));
    console.log(`B64END ${nazwa}.png`);
  }
  await page.close();
}

await browser.close();
console.log(`ZRZUTY fail=${fail}`);
const bezpiecznik = safe.finish();
process.exit(fail || !bezpiecznik.ok ? 1 : 0);
