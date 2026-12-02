#!/usr/bin/env node
// MIX-2553 (Z9, K3): zrzuty 390 px i 1440 px ekranów audytu na żywo (E1, E5, E2, E3a+E4, E3b)
// z fikstur (tests/__screens__/z9/harness.html — bez PSI i bez sieci) oraz axe-core w prawdziwej
// przeglądarce (z kontrastem). Wynik: PNG w tests/__screens__/z9/, podsumowanie axe w
// tests/__screens__/z9/axe.json; rc 1, gdy którykolwiek ekran ma naruszenie serious/critical.
// `--base64` dopisuje PNG na stdout między znacznikami (bieg zdalny: pliki nie wracają, log tak).
//
// Wymaga Chromium dla playwright-core (chmura kart: PLAYWRIGHT_BROWSERS_PATH albo
// /usr/local/bin/chromium, MIX-1848). Uruchamiać przez bieg_testow.py, nie na serwerze.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'tests/__screens__/z9');
const EKRANY = ['E1', 'E5', 'E2', 'E3a', 'E3b'];
const SZEROKOSCI = [390, 1440];
const BASE64 = process.argv.includes('--base64');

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

mkdirSync(OUT, { recursive: true });
const server = await createServer({
  root: ROOT,
  configFile: path.join(ROOT, 'vite.config.ts'),
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, proxy: {} },
});
await server.listen();
const baza = server.resolvedUrls.local[0].replace(/\/$/, '');
const axeZrodlo = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const browser = await przegladarka();
const wyniki = [];
let zle = 0;
try {
  for (const w of SZEROKOSCI) {
    for (const ekran of EKRANY) {
      const page = await browser.newPage({
        viewport: { width: w, height: 900 },
        deviceScaleFactor: 1,
      });
      const bledy = [];
      page.on('pageerror', (e) => bledy.push(String(e)));
      page.on('dialog', (d) => {
        bledy.push(`dialog: ${d.message()}`);
        void d.dismiss();
      });
      if (ekran === 'E2') await page.clock.install();
      await page.goto(`${baza}/tests/__screens__/z9/harness.html?ekran=${ekran}`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector(`[data-ekran="${ekran}"] > *`);
      // E2: 26 s pomiaru (licznik i T6 po 25 s) na zegarze strony, bez czekania naprawdę.
      if (ekran === 'E2') await page.clock.runFor(26_000);
      else await page.waitForTimeout(800);
      const plik = path.join(OUT, `${ekran}-${w}.png`);
      await page.screenshot({ path: plik, fullPage: true });
      await page.addScriptTag({ content: axeZrodlo });
      const v = await page.evaluate(async () => {
        const r = await window.axe.run(document, { resultTypes: ['violations'] });
        return r.violations.map((x) => ({
          id: x.id,
          impact: x.impact,
          cele: x.nodes.map((n) => n.target.join(' ')).slice(0, 5),
        }));
      });
      const powazne = v.filter((x) => x.impact === 'serious' || x.impact === 'critical');
      const xss = await page.evaluate(() => document.querySelectorAll('img[onerror]').length);
      if (powazne.length || bledy.length || xss) zle++;
      wyniki.push({
        ekran,
        szerokosc: w,
        plik: path.relative(ROOT, plik),
        powazne,
        inne: v.filter((x) => !powazne.includes(x)).map((x) => `${x.id} (${x.impact})`),
        bledy,
        xss,
      });
      console.log(
        `ZRZUT ${ekran} ${w}px serious/critical=${powazne.length} inne=${
          v
            .filter((x) => !powazne.includes(x))
            .map((x) => x.id)
            .join(',') || 0
        } bledy=${bledy.length} xss=${xss} ${powazne.map((x) => x.id).join(',')}`,
      );
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(path.join(OUT, 'axe.json'), JSON.stringify(wyniki, null, 2) + '\n');
console.log(`ZRZUTY razem=${wyniki.length} zle=${zle}`);
if (BASE64) {
  for (const r of wyniki) {
    console.log(`=== PNG ${path.basename(r.plik)} ===`);
    console.log(readFileSync(path.join(ROOT, r.plik)).toString('base64'));
    console.log(`=== KONIEC ${path.basename(r.plik)} ===`);
  }
  console.log('=== JSON axe.json ===');
  console.log(readFileSync(path.join(OUT, 'axe.json')).toString('base64'));
  console.log('=== KONIEC axe.json ===');
}
process.exit(zle ? 1 : 0);
