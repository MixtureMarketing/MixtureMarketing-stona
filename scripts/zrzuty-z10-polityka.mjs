#!/usr/bin/env node
// MIX-2590 (Z10, K2/K4): dopisek RODO o audycie na /privacy-policy/ w prawdziwej aplikacji (serwer Vite
// na 127.0.0.1, KAŻDE żądanie poza 127.0.0.1 przerwane: bez CMS, analityki i produkcji). Dwie nogi:
//  - flaga włączona: sekcja `polityka-audyt-dopisek` widoczna, zrzuty sekcji przy 390 i 1440 px,
//    bez poziomego przewijania, bez znaczników [K…]/[S…] w tekście strony;
//  - flaga wyłączona: zero sekcji i zero jej tytułu.
// Axe w obu nogach po przewinięciu całej strony (wykluczony `#react-scan-root`: nakładka tylko w dev).
// Flaga włączona: KAŻDE naruszenie serious/critical na stronie = błąd (K4: 0 serious/critical).
// Wynik: PNG i axe.json w tests/__pomiary__/z10/; rc 1 przy jakimkolwiek błędzie.
// `--base64` dopisuje pliki na stdout między znacznikami (bieg zdalny: pliki nie wracają, log tak).
// Wymaga Chromium dla playwright-core (jak scripts/zrzuty-z15.mjs). Uruchamiać przez bieg_testow.py.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'tests/__pomiary__/z10');
const ADRES = '/privacy-policy/';
const SEKCJA = '[data-testid="polityka-audyt-dopisek"]';
const TYTUL = 'Bezpłatny audyt strony („Audyt 360”)';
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
  return { s, baza: s.resolvedUrls.local[0].replace(/\/$/, '') };
}

let zle = 0;
const blad = (msg) => {
  zle++;
  console.log(`BLAD ${msg}`);
};

async function otworz(browser, baza, w) {
  const page = await browser.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
  const bledy = [];
  page.on('pageerror', (e) => bledy.push(String(e)));
  await page.route('**/*', (r) => {
    const u = new URL(r.request().url());
    // react-scan (tylko tryb dev, index.tsx) rysuje obrysy renderów na zrzutach: pusta zaślepka.
    if (u.pathname.includes('react-scan'))
      return r.fulfill({ contentType: 'text/javascript', body: 'export const scan = () => {};' });
    return u.hostname === '127.0.0.1' ? r.continue() : r.abort();
  });
  await page.goto(`${baza}${ADRES}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1, h1', { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.getElementById('react-scan-root')?.remove());
  return { page, bledy };
}

/** Przewinięcie całej strony krokami (LazyHydrate whenVisible), axe bez powrotu na górę. */
async function przewin(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise((r) => setTimeout(r, 1200));
  });
}

async function axe(page) {
  await page.addScriptTag({ content: axeZrodlo });
  const v = await page.evaluate(async () => {
    const r = await window.axe.run(
      { exclude: [['#react-scan-root']] },
      { resultTypes: ['violations'] },
    );
    return r.violations.map((x) => ({
      id: x.id,
      impact: x.impact,
      cele: x.nodes.map((n) => n.target.join(' ')),
    }));
  });
  const powazne = [];
  for (const x of v)
    if (x.impact === 'serious' || x.impact === 'critical')
      for (const c of x.cele) powazne.push(`${x.id} @ ${c}`);
  return {
    powazne,
    inne: v
      .filter((x) => x.impact !== 'serious' && x.impact !== 'critical')
      .map((x) => `${x.id} (${x.impact})`),
  };
}

mkdirSync(OUT, { recursive: true });
const pliki = [];
const zestawienie = [];
const browser = await przegladarka();
try {
  for (const flaga of ['1', '']) {
    const { s, baza } = await serwer(flaga);
    for (const w of [390, 1440]) {
      const { page, bledy } = await otworz(browser, baza, w);
      await przewin(page);
      const sekcje = await page.locator(SEKCJA).count();
      const m = await page.evaluate(
        ({ sel, tytul }) => {
          const el = document.querySelector(sel);
          const r = el ? el.getBoundingClientRect() : null;
          const t = document.body.innerText;
          return {
            przewijanie: document.documentElement.scrollWidth - window.innerWidth,
            szerokosc: r ? Math.round(r.width) : -1,
            punkty: el ? el.querySelectorAll('h3').length : 0,
            pozycje: el ? el.querySelectorAll('li').length : 0,
            tytul: t.includes(tytul),
            znaczniki: (t.match(/\[[KS]\d+\]/g) || []).length,
          };
        },
        { sel: SEKCJA, tytul: TYTUL },
      );
      const a = await axe(page);
      const stan = `${ADRES} ${w}px flaga=${JSON.stringify(flaga)}`;
      if (bledy.length) blad(`${stan} bledy strony: ${bledy.join(' | ')}`);
      if (m.przewijanie > 0) blad(`${stan}: poziome przewijanie ${m.przewijanie}px`);
      if (m.znaczniki) blad(`${stan}: znaczniki zrodel w tekscie = ${m.znaczniki}`);
      if (flaga === '1') {
        if (sekcje !== 1 || !m.tytul || m.punkty !== 6 || m.pozycje !== 27)
          blad(`${stan}: sekcja niepelna ${JSON.stringify({ sekcje, ...m })}`);
        if (a.powazne.length) blad(`${stan}: axe serious/critical: ${a.powazne.join(' ; ')}`);
        // Przyklejony nagłówek strony nachodziłby na zrzut wysokiej sekcji: chowany tylko do zrzutu
        // (axe i pomiary wyżej liczone z nagłówkiem).
        await page.addStyleTag({ content: 'header { visibility: hidden !important; }' });
        await page.locator(SEKCJA).scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        const plik = path.join(OUT, `polityka-audyt-${w}.png`);
        await page.locator(SEKCJA).screenshot({ path: plik });
        pliki.push(plik);
      } else if (sekcje || m.tytul) {
        blad(`${stan}: sekcja obecna przy wylaczonej fladze`);
      }
      console.log(
        `POMIAR ${stan} sekcje=${sekcje} punkty=${m.punkty} pozycje=${m.pozycje} tytul=${m.tytul ? 1 : 0} znaczniki=${m.znaczniki} przewijanie=${m.przewijanie} serious/critical=${a.powazne.length} inne=${a.inne.join(',') || '-'}`,
      );
      for (const p of a.powazne) console.log(`  AXE ${stan}: ${p}`);
      zestawienie.push({ stan, sekcje, ...m, powazne: a.powazne, inne: a.inne, bledy });
      await page.close();
    }
    await s.close();
  }
} finally {
  await browser.close();
}

writeFileSync(path.join(OUT, 'axe.json'), JSON.stringify(zestawienie, null, 2) + '\n');
pliki.push(path.join(OUT, 'axe.json'));
console.log(`POMIARY stany=${zestawienie.length} zle=${zle}`);
if (BASE64) {
  for (const p of pliki) {
    console.log(`=== PLIK ${path.basename(p)} ===`);
    console.log(readFileSync(p).toString('base64'));
    console.log(`=== KONIEC ${path.basename(p)} ===`);
  }
}
process.exit(zle ? 1 : 0);
