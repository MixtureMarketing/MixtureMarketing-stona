#!/usr/bin/env node
// MIX-2579 (Z15, K1–K4): przycisk T15 „Sprawdź swoją stronę w minutę” w prawdziwej aplikacji
// (serwer Vite na 127.0.0.1, KAŻDE żądanie poza 127.0.0.1 przerwane: bez CMS, bez analityki, bez
// produkcji). Dwie nogi na tych samych stronach i stanach:
//  - flaga włączona: zrzuty 390 i 1440 px nagłówka (390: otwarte menu mobilne) i strony usługi
//    /marketing/seo/ (ekran z pierwszym pasem T15); klik T15 -> E1; nagłówek desktop bez poziomego
//    przewijania przy 1024/1280/1440 px;
//  - flaga wyłączona: zero elementów `[data-testid^=audyt-wejscie]` i zero tekstu T15.
// Axe w obu nogach (po przewinięciu całej strony, pomiar od dołu — CLAUDE.md), stany: strona
// i otwarte menu mobilne (390 px). Wykluczony `#react-scan-root`: nakładka deweloperska ładowana
// tylko w trybie dev (index.tsx, import.meta.env.DEV), nie ma jej w zbudowanej stronie.
// Naruszenie serious/critical z nogi włączonej, którego nie ma w nodze wyłączonej (ten sam stan,
// reguła i element) = NOWE = błąd. Te same w obu nogach = ZASTANE (wypisane, bez błędu).
// Wynik: PNG i axe.json w tests/__pomiary__/z15/; rc 1 przy jakimkolwiek błędzie.
// `--base64` dopisuje pliki na stdout między znacznikami (bieg zdalny: pliki nie wracają, log tak).
// MIX-2585 (K5, uwaga 4 weryfikatora MIX-2579): axe na WSZYSTKICH 16 stronach z pasem T15 (było 4
// z 16); przy włączonej fladze 0 serious/critical na każdej z nich (390 i 1440 px), nie tylko
// „0 nowych”. Nakładka react-scan nie istnieje: moduł podmieniony atrapą
// (scripts/react-scan-atrapa.mjs), a obecność `#react-scan-root` w którymkolwiek stanie = błąd.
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
/** 16 stron usług z pasem T15 (MIX-2579, ta sama lista co tests/components/audytWejscieZ15Strony). */
const STRONY_USLUG = [
  '/web-development/',
  '/web-development/ecommerce/',
  '/web-development/landing-page/',
  '/web-development/corporate/',
  '/web-development/custom-app/',
  '/web-development/systemy-ai-aplikacje/',
  '/marketing/',
  '/marketing/google-ads/',
  '/marketing/meta-ads/',
  '/marketing/seo/',
  '/marketing/analytics/',
  '/design/',
  '/design/branding/',
  '/design/ui-ux/',
  '/design/print/',
  '/design/visual-audit/',
];
const STRONY = ['/', ...STRONY_USLUG];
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
    resolve: { alias: { 'react-scan': path.join(ROOT, 'scripts/react-scan-atrapa.mjs') } },
  });
  await s.listen();
  return { s, baza: s.resolvedUrls.local[0].replace(/\/$/, '') };
}

let zle = 0;
const blad = (msg) => {
  zle++;
  console.log(`BLAD ${msg}`);
};

async function otworz(browser, baza, adres, w) {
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
  if (await nakladkaDev(page)) blad(`${adres} ${w}px: nakladka react-scan obecna`);
  return { page, bledy };
}

/** Nakładka deweloperska react-scan w DOM (powinno być false: moduł podmieniony atrapą). */
async function nakladkaDev(page) {
  return page.evaluate(() =>
    Boolean(document.querySelector('#react-scan-root, [id^="react-scan"]')),
  );
}

/** Zrzut tylko bez nakładki react-scan (MIX-2585 K5): jest = błąd, plik i tak powstaje do wglądu. */
async function bezNakladkiDev(page) {
  if (await nakladkaDev(page)) blad('nakladka react-scan obecna przed zrzutem');
}

async function otworzMenu(page) {
  await page.click('button[aria-controls="mobile-menu"]');
  await page.waitForTimeout(900);
  // MIX-2585: pomiar dopiero po końcu animacji wejścia (pozycje menu mają transitionDelay do
  // kilkuset ms; axe w trakcie przejścia opacity raz widział kontrast, raz nie — obie nogi różne).
  // Tylko animacje skończone (pulsowanie itp. ma iterations = Infinity i nigdy się nie kończy),
  // z limitem 5 s na wszelki wypadek.
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
      new Promise((r) => setTimeout(r, 5000)),
    ]),
  );
  await page.waitForTimeout(300);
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
  return { powazne, inne: v.filter((x) => x.impact !== 'serious' && x.impact !== 'critical') };
}

/** Stany do pomiaru: każda strona w 390 i 1440 px, plus otwarte menu mobilne na / w 390 px. */
const STANY = [];
for (const w of [390, 1440]) for (const adres of STRONY) STANY.push({ adres, w, menu: false });
STANY.push({ adres: '/', w: 390, menu: true });
const klucz = (s) => `${s.adres} ${s.w}px${s.menu ? ' menu' : ''}`;

async function noga(browser, baza, wlaczona) {
  const wyniki = {};
  for (const st of STANY) {
    const { page, bledy } = await otworz(browser, baza, st.adres, st.w);
    if (st.menu) await otworzMenu(page);
    const wejscia = await page.locator('[data-testid^="audyt-wejscie"]').count();
    const naglowekWidoczne = await page
      .locator('header [data-testid="audyt-wejscie"]')
      .filter({ visible: true })
      .count();
    const pasy = await page.locator('[data-testid="audyt-wejscie-sekcja"]').count();
    const teksty = await page
      .locator('[data-testid="audyt-wejscie"]')
      .evaluateAll((els) => els.map((e) => e.textContent));
    if (!st.menu) await przewin(page);
    const tekstNaStronie = await page.evaluate((t) => document.body.innerHTML.includes(t), T15);
    const a = await axe(page);
    // Przycisk pasa niczym nieprzykryty: punkt tuż nad dolną krawędzią każdego przycisku
    // (po przewinięciu do niego) należy do przycisku.
    const przykryte = wlaczona
      ? await page.evaluate(async () => {
          const n = [];
          for (const a of document.querySelectorAll('[data-testid="audyt-wejscie-sekcja"] a')) {
            a.scrollIntoView({ block: 'center', behavior: 'instant' });
            await new Promise((r) => setTimeout(r, 300));
            const r = a.getBoundingClientRect();
            for (const y of [r.top + 3, r.bottom - 3]) {
              const el = document.elementFromPoint(r.left + r.width / 2, y);
              if (!el || !a.contains(el))
                n.push(
                  `${Math.round(y)}:${el ? el.tagName + '.' + String(el.className).slice(0, 60) : 'brak'}`,
                );
            }
          }
          return n;
        })
      : [];
    if (przykryte.length)
      blad(
        `${klucz(st)}: przykryte krawedzie przyciskow pasa = ${przykryte.length} :: ${przykryte.slice(0, 3).join(' | ')}`,
      );
    if (bledy.length) blad(`${klucz(st)} bledy strony: ${bledy.join(' | ')}`);
    if (wlaczona) {
      if (teksty.some((t) => t !== T15)) blad(`${klucz(st)}: tekst przycisku inny niż T15`);
      const oczekWidoczne = st.adres === '/' && (st.w === 1440 || st.menu) ? 1 : null;
      if (oczekWidoczne !== null && naglowekWidoczne !== oczekWidoczne)
        blad(`${klucz(st)}: widocznych T15 w nagłówku = ${naglowekWidoczne}`);
      if (st.adres !== '/' && pasy < 1) blad(`${klucz(st)}: brak pasa T15`);
      // MIX-2585 (K5): strony usług z pasem — zero serious/critical (zastane też liczą się tu).
      if (STRONY_USLUG.includes(st.adres) && a.powazne.length)
        blad(`${klucz(st)}: axe serious/critical przy wlaczonej fladze = ${a.powazne.join(' ; ')}`);
    } else if (wejscia || tekstNaStronie) {
      blad(`flaga wylaczona, ${klucz(st)}: przycisk obecny`);
    }
    wyniki[klucz(st)] = {
      wejscia,
      naglowekWidoczne,
      pasy,
      przykryte,
      tekstNaStronie,
      powazne: a.powazne,
      inne: a.inne.map((x) => `${x.id} (${x.impact})`),
      bledy,
    };
    await page.close();
  }
  return wyniki;
}

mkdirSync(OUT, { recursive: true });
const pliki = [];
const browser = await przegladarka();
let wl;
let wy;
try {
  // ---------- noga: flaga włączona ----------
  let { s, baza } = await serwer('1');
  for (const [w, menu] of [
    [1440, false],
    [390, true],
  ]) {
    const { page } = await otworz(browser, baza, '/', w);
    if (menu) await otworzMenu(page);
    await bezNakladkiDev(page);
    const plik = path.join(OUT, `naglowek-${w}.png`);
    await page.screenshot({ path: plik });
    pliki.push(plik);
    await page.close();
  }
  for (const w of [390, 1440]) {
    const { page } = await otworz(browser, baza, '/marketing/seo/', w);
    await przewin(page);
    await page.locator('[data-testid="audyt-wejscie-sekcja"]').first().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -300));
    await page.waitForTimeout(1000);
    await bezNakladkiDev(page);
    const plik = path.join(OUT, `usluga-marketing-seo-${w}.png`);
    await page.screenshot({ path: plik });
    pliki.push(plik);
    await page.close();
  }
  for (const [adres, sel] of [
    ['/', 'header [data-testid="audyt-wejscie"]'],
    ['/marketing/seo/', '[data-testid="audyt-wejscie-sekcja"] a'],
  ]) {
    const { page } = await otworz(browser, baza, adres, 1440);
    await page.locator(sel).first().click();
    const e1 = await page
      .waitForSelector('[data-testid="ekran-e1"]', { timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    console.log(`KLIK ${adres} -> ${new URL(page.url()).pathname} E1=${e1 ? 1 : 0}`);
    if (!e1) blad(`klik T15 na ${adres} nie otworzyl E1`);
    await page.close();
  }
  for (const w of [1024, 1280, 1440]) {
    const { page } = await otworz(browser, baza, '/', w);
    const m = await page.evaluate(() => {
      const a = document.querySelector('header [data-testid="audyt-wejscie"]');
      const r = a ? a.getBoundingClientRect() : null;
      return {
        przewijanie: document.documentElement.scrollWidth - window.innerWidth,
        wysokosc: r ? Math.round(r.height) : -1,
        prawa: r ? Math.round(r.right) : -1,
      };
    });
    console.log(
      `SZEROKOSC ${w}px przewijanie=${m.przewijanie} wysokosc_przycisku=${m.wysokosc} prawa=${m.prawa}`,
    );
    if (m.przewijanie > 0 || m.wysokosc < 0 || m.wysokosc > 60 || m.prawa > w)
      blad(`naglowek ${w}px nie miesci przycisku (${JSON.stringify(m)})`);
    await page.close();
  }
  wl = await noga(browser, baza, true);
  await s.close();

  // ---------- noga: flaga wyłączona ----------
  ({ s, baza } = await serwer(''));
  wy = await noga(browser, baza, false);
  await s.close();
} finally {
  await browser.close();
}

const zestawienie = [];
for (const st of STANY) {
  const k = klucz(st);
  const nowe = wl[k].powazne.filter((x) => !wy[k].powazne.includes(x));
  const zastane = wl[k].powazne.filter((x) => wy[k].powazne.includes(x));
  if (nowe.length) blad(`${k} axe NOWE serious/critical: ${nowe.join(' ; ')}`);
  console.log(
    `POMIAR ${k} wlaczona: wejscia=${wl[k].wejscia} widoczne_w_naglowku=${wl[k].naglowekWidoczne} pasy=${wl[k].pasy} przykryte=${wl[k].przykryte.length} serious/critical=${wl[k].powazne.length} nowe=${nowe.length} zastane=${zastane.length} | wylaczona: wejscia=${wy[k].wejscia} tekst_T15=${wy[k].tekstNaStronie ? 1 : 0} serious/critical=${wy[k].powazne.length}`,
  );
  for (const z of zastane) console.log(`  ZASTANE ${k}: ${z}`);
  zestawienie.push({ stan: k, wlaczona: wl[k], wylaczona: wy[k], nowe, zastane });
}
writeFileSync(path.join(OUT, 'axe.json'), JSON.stringify(zestawienie, null, 2) + '\n');
pliki.push(path.join(OUT, 'axe.json'));
const uslugiWl = STANY.filter((st) => STRONY_USLUG.includes(st.adres));
const powazneUslugi = uslugiWl.reduce((n, st) => n + wl[klucz(st)].powazne.length, 0);
console.log(
  `AXE16 strony=${new Set(uslugiWl.map((st) => st.adres)).size} stany=${uslugiWl.length} serious_critical_wlaczona=${powazneUslugi}`,
);
console.log(`POMIARY stany=${STANY.length} zle=${zle}`);
if (BASE64) {
  for (const p of pliki) {
    console.log(`=== PLIK ${path.basename(p)} ===`);
    console.log(readFileSync(p).toString('base64'));
    console.log(`=== KONIEC ${path.basename(p)} ===`);
  }
}
process.exit(zle ? 1 : 0);
