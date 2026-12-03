#!/usr/bin/env node
// MIX-2586 (K5, MIX-2587 = A): E1 audytu na żywo z włączonym Places = JEDNA sekcja „Gdzie jesteś
// w Google (opcjonalnie)” z polami firmy, miasta i haseł. Prawdziwa aplikacja (serwer Vite na
// 127.0.0.1, KAŻDE żądanie poza 127.0.0.1 przerwane: bez CMS, bez analityki, bez produkcji).
//  - Places ON: zrzuty 390 i 1440 px (sekcja rozwinięta), dokładnie 1 `details`, tytuł sekcji,
//    pola firma/miasto/hasła, brak starego tytułu z pytajnikiem, brak poziomego przewijania;
//    częściowe wypełnienie (tylko miasto) + klik „Sprawdź za darmo": formularz się nie wysyła,
//    sekcja zostaje otwarta, pole firmy ma natywny stan `valueMissing`.
//  - Places OFF: 1 `details`, brak pól miasta i haseł.
// Wynik: PNG w tests/__pomiary__/; rc 1 przy jakimkolwiek błędzie.
// `--base64` dopisuje pliki na stdout między znacznikami (bieg zdalny: pliki nie wracają, log tak).
// Wymaga Chromium dla playwright-core (jak scripts/zrzuty-z15.mjs). Uruchamiać przez bieg_testow.py.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'tests/__pomiary__');
const TYTUL = 'Gdzie jesteś w Google (opcjonalnie)';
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

async function serwer(places) {
  process.env.VITE_MM_AUDYT_NA_ZYWO = '1';
  process.env.VITE_MM_AUDYT_PLACES = places;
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
const sprawdz = (ok, opis) => {
  console.log(`${ok ? 'OK' : 'BLAD'} ${opis}`);
  if (!ok) zle++;
};

async function e1(browser, baza, w) {
  const page = await browser.newPage({
    viewport: { width: w, height: 1200 },
    deviceScaleFactor: 1,
  });
  const bledy = [];
  page.on('pageerror', (e) => bledy.push(String(e)));
  await page.route('**/*', (r) => {
    const u = new URL(r.request().url());
    return u.hostname === '127.0.0.1' ? r.continue() : r.abort();
  });
  await page.goto(`${baza}/audyt-360/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="ekran-e1"]', { timeout: 60_000 });
  await page.evaluate(() => document.getElementById('react-scan-root')?.remove());
  await page.waitForTimeout(1000);
  return { page, bledy };
}

const pliki = [];
mkdirSync(OUT, { recursive: true });
const browser = await przegladarka();
try {
  // ---- Places ON ----
  {
    const { s, baza } = await serwer('1');
    try {
      for (const w of [390, 1440]) {
        const { page, bledy } = await e1(browser, baza, w);
        const stan = await page.evaluate((tytul) => {
          const d = [...document.querySelectorAll('[data-testid="ekran-e1"] details')];
          return {
            sekcje: d.length,
            tytul: d[0]?.querySelector('summary')?.textContent?.trim(),
            firma: !!d[0]?.querySelector('#audyt-firma'),
            miasto: !!d[0]?.querySelector('#audyt-miasto'),
            hasla: d[0]?.querySelectorAll('[id^="audyt-haslo-"]').length,
            stary: document.body.textContent.includes('Gdzie jesteś w Google?'),
            tytulOk: d[0]?.querySelector('summary')?.textContent?.trim() === tytul,
          };
        }, TYTUL);
        sprawdz(stan.sekcje === 1, `ON ${w}px: sekcji details=${stan.sekcje}`);
        sprawdz(stan.tytulOk, `ON ${w}px: tytuł sekcji = „${stan.tytul}”`);
        sprawdz(
          stan.firma && stan.miasto && stan.hasla === 3,
          `ON ${w}px: firma, miasto, hasła=${stan.hasla}`,
        );
        sprawdz(!stan.stary, `ON ${w}px: brak tytułu „Gdzie jesteś w Google?”`);
        await page.click('[data-testid="ekran-e1"] details summary');
        await page.waitForSelector('#audyt-haslo-3', { state: 'visible' });
        const przewijanie = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        sprawdz(przewijanie <= 0, `ON ${w}px: poziome przewijanie=${przewijanie}`);
        const plik = path.join(OUT, `mix2586-e1-${w}.png`);
        await page.addStyleTag({ content: '#react-scan-root{display:none!important}' });
        // Nakładka react-scan (tylko tryb dev): usuwamy hosty z shadow DOM i kanwy `fixed`.
        const usuniete = await page.evaluate(() => {
          const out = [];
          for (const el of [...document.querySelectorAll('body *, html > *')]) {
            const fixedCanvas =
              el.tagName === 'CANVAS' && getComputedStyle(el).position === 'fixed';
            if (el.id === 'react-scan-root' || el.shadowRoot || fixedCanvas) {
              out.push(`${el.tagName}#${el.id}`);
              el.remove();
            }
          }
          return out;
        });
        console.log(`NAKLADKA usunieto=${usuniete.join(',') || 'nic'}`);
        await page.locator('[data-testid="ekran-e1"]').screenshot({ path: plik });
        pliki.push(plik);
        sprawdz(bledy.length === 0, `ON ${w}px: błędy strony=${bledy.length}`);
        await page.close();
      }
      // Częściowe wypełnienie: bez wysyłki, sekcja otwarta, natywny stan na polu firmy.
      const { page } = await e1(browser, baza, 390);
      let zadanie = 0;
      page.on('request', (r) => {
        if (r.url().includes('/api/audit/')) zadanie++;
      });
      await page.fill('#audyt-adres', 'https://sklep.pl');
      await page.click('[data-testid="ekran-e1"] details summary');
      await page.fill('#audyt-miasto', 'Rzeszów');
      await page.click('[data-testid="ekran-e1"] details summary'); // zwinięcie
      await page.waitForTimeout(300);
      await page.click('[data-testid="e1-przycisk"]');
      await page.waitForTimeout(800);
      const v = await page.evaluate(() => ({
        otwarta: document.querySelector('[data-testid="ekran-e1"] details').open,
        firmaBrak: document.querySelector('#audyt-firma').validity.valueMissing,
        hasloBrak: document.querySelector('#audyt-haslo-1').validity.valueMissing,
        nadalE1: !!document.querySelector('[data-testid="ekran-e1"]'),
      }));
      sprawdz(v.otwarta, 'ON częściowo: sekcja otwarta mimo zwinięcia');
      sprawdz(v.firmaBrak && v.hasloBrak, 'ON częściowo: firma i hasło 1 = valueMissing');
      sprawdz(v.nadalE1 && zadanie === 0, `ON częściowo: nadal E1, żądań /api/audit/=${zadanie}`);
      await page.close();
    } finally {
      await s.close();
    }
  }
  // ---- Places OFF ----
  {
    const { s, baza } = await serwer('0');
    try {
      const { page } = await e1(browser, baza, 390);
      const o = await page.evaluate(() => ({
        sekcje: document.querySelectorAll('[data-testid="ekran-e1"] details').length,
        miasto: !!document.querySelector('#audyt-miasto'),
        haslo: !!document.querySelector('[id^="audyt-haslo-"]'),
        firma: !!document.querySelector('#audyt-firma'),
      }));
      sprawdz(
        o.sekcje === 1 && o.firma && !o.miasto && !o.haslo,
        `OFF: sekcje=${o.sekcje}, firma=${o.firma}, miasto=${o.miasto}, hasła=${o.haslo}`,
      );
      await page.close();
    } finally {
      await s.close();
    }
  }
} finally {
  await browser.close();
}
console.log(`POMIARY pliki=${pliki.length} zle=${zle}`);
if (BASE64) {
  for (const p of pliki) {
    console.log(`=== PLIK ${path.basename(p)} ===`);
    console.log(readFileSync(p).toString('base64'));
    console.log(`=== KONIEC ${path.basename(p)} ===`);
  }
}
process.exit(zle ? 1 : 0);
