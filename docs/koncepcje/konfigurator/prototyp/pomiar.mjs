// Budżet wydajności prototypu. Użycie: node pomiar.mjs <plik-wyniku.json>
// A: Lighthouse mobile (wejście na stronę, bez przewijania), mediana z 3.
// B: przewinięcie do konfiguratora przy dławieniu z DevTools: słaby telefon (CPU 4× i 6×, wolne 4G).
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import { launch } from 'chrome-launcher';
import lighthouse from 'lighthouse';
import puppeteer from 'puppeteer-core';
import { serwuj } from './serwer.mjs';

const CHROME = process.env.CHROME_PATH ?? '/usr/local/bin/chromium';
const FLAGI = [
  '--headless=new',
  '--no-sandbox',
  '--enable-unsafe-swiftshader',
  '--use-angle=swiftshader',
];
const POWTORZEN = 3;
const mediana = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
const medianaPol = (proby) =>
  Object.fromEntries(Object.keys(proby[0]).map((k) => [k, mediana(proby.map((p) => p[k]))]));
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const { adres, licznik, zamknij } = await serwuj();
const obciazenie = () => os.loadavg().map((l) => Math.round(l));
const wynik = {
  maszyna: `${os.cpus()[0].model.trim()}, ${os.cpus().length} wątków, ${Math.round(os.totalmem() / 2 ** 30)} GB, bez GPU (SwiftShader)`,
  obciazenieStart: obciazenie(),
  wejscie: {},
  poPrzewinieciu: {},
  proby: {},
};

for (const plik of ['2d.html', '3d.html', '2d.html?gora=1', '3d.html?gora=1']) {
  const proby = [];
  for (let i = 0; i < POWTORZEN; i++) {
    const chrome = await launch({ chromePath: CHROME, chromeFlags: FLAGI });
    const r = await lighthouse(adres + plik, {
      port: chrome.port,
      onlyCategories: ['performance'],
      output: 'json',
      logLevel: 'error',
    });
    await chrome.kill();
    if (r.lhr.runtimeError) throw new Error(`${plik}: ${r.lhr.runtimeError.message}`);
    const a = r.lhr.audits;
    proby.push({
      lcp: Math.round(a['largest-contentful-paint'].numericValue),
      tbt: Math.round(a['total-blocking-time'].numericValue),
      cls: Number(a['cumulative-layout-shift'].numericValue.toFixed(3)),
      kB: Number((a['total-byte-weight'].numericValue / 1024).toFixed(1)),
      punkty: Math.round(r.lhr.categories.performance.score * 100),
    });
  }
  wynik.wejscie[plik] = medianaPol(proby);
  wynik.proby[`A ${plik}`] = proby;
  console.log('A', plik, JSON.stringify(wynik.wejscie[plik]));
}

const przegladarka = await puppeteer.launch({ executablePath: CHROME, args: FLAGI.slice(1) });
for (const cpu of [4, 6]) {
  for (const plik of ['2d.html', '3d.html', '3d.html?ciezki=1']) {
    const proby = [];
    for (let i = 0; i < POWTORZEN; i++) {
      const kontekst = await przegladarka.createBrowserContext();
      const s = await kontekst.newPage();
      await s.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
      const cdp = await s.createCDPSession();
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: 200_000,
        uploadThroughput: 93_750,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
      await s.goto(adres + plik, { waitUntil: 'networkidle0' });
      const przed = licznik.bajty;
      const gotowe = plik.startsWith('2d') ? '2d' : '3d';
      const start = await s.evaluate(() => {
        window.dlugie = [];
        new PerformanceObserver((l) =>
          window.dlugie.push(...l.getEntries().map((e) => e.duration)),
        ).observe({ type: 'longtask' });
        const t = performance.now();
        document.querySelector('#konfigurator').scrollIntoView();
        return t;
      });
      await s.waitForFunction(
        (g) => document.documentElement.dataset.gotowe === g,
        { timeout: 120000 },
        gotowe,
      );
      const doGotowe = await s.evaluate(
        (g, t) => performance.getEntriesByName(`gotowe-${g}`)[0].startTime - t,
        gotowe,
        start,
      );
      await czekaj(1500);
      const zadania = await s.evaluate(() => window.dlugie.splice(0));
      // Zmiana materiału: czas od kliknięcia do następnej narysowanej klatki.
      const reakcje = await s.evaluate(async () => {
        const klatka = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        const czasy = [];
        for (const m of ['dab', 'laminat', 'jesion', 'dab', 'jesion']) {
          await klatka();
          const t = performance.now();
          document.querySelector(`input[value="${m}"]`).click();
          await klatka();
          czasy.push(performance.now() - t);
        }
        return czasy;
      });
      proby.push({
        kB: Number(((licznik.bajty - przed) / 1024).toFixed(1)),
        doGotowe: Math.round(doGotowe),
        blokowanie: Math.round(zadania.reduce((a, d) => a + Math.max(0, d - 50), 0)),
        najdluzsze: Math.round(Math.max(0, ...zadania)),
        reakcja: Math.round(mediana(reakcje)),
      });
      await kontekst.close();
    }
    const klucz = `${plik} cpu${cpu}x`;
    wynik.poPrzewinieciu[klucz] = medianaPol(proby);
    wynik.proby[`B ${klucz}`] = proby;
    console.log('B', klucz, JSON.stringify(wynik.poPrzewinieciu[klucz]));
  }
}
await przegladarka.close();
zamknij();
wynik.obciazenieKoniec = obciazenie();
await writeFile(process.argv[2] ?? 'pomiar.json', `${JSON.stringify(wynik, null, 2)}\n`);
console.log(wynik.maszyna);
