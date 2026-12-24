// Zachowanie prototypu w przeglądarce + zrzuty 390 i 1280. Użycie: node sprawdz-przegladarka.mjs <katalog-zrzutów>
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import { serwuj } from './serwer.mjs';

const zrzuty = process.argv[2] ?? 'zrzuty';
await mkdir(zrzuty, { recursive: true });
const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const { adres, zamknij } = await serwuj();
const CHROME = process.env.CHROME_PATH ?? '/usr/local/bin/chromium';
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
let bledy = 0;
const krok = async (nazwa, f) => {
  try {
    await f();
    console.log(`ok   ${nazwa}`);
  } catch (e) {
    bledy++;
    console.log(`BŁĄD ${nazwa}: ${e.message.split('\n')[0]}`);
  }
};

async function otworz(przegladarka, plik, { szer = 390, przed } = {}) {
  const strona = await przegladarka.newPage();
  await strona.setViewport({ width: szer, height: szer < 600 ? 844 : 900 });
  strona.problemy = [];
  strona.zadania = [];
  strona.on('pageerror', (e) => strona.problemy.push(e.message));
  strona.on('request', (r) => strona.zadania.push(r.url()));
  if (przed) await przed(strona);
  await strona.goto(adres + plik, { waitUntil: 'networkidle0' });
  return strona;
}
const doWidoku = async (s, co) => {
  await s.$eval('#konfigurator', (e) => e.scrollIntoView());
  await s.waitForFunction(
    (c) => document.documentElement.dataset.gotowe === c,
    { timeout: 30000 },
    co,
  );
};
const kliknij = (s, nazwa, wartosc) => s.click(`input[name="${nazwa}"][value="${wartosc}"]`);
const suwak = (s, id, v) =>
  s.$eval(
    `#${id}`,
    (e, v) => {
      e.value = String(v);
      e.dispatchEvent(new Event('input', { bubbles: true }));
    },
    v,
  );
const tekst = (s, sel) => s.$eval(sel, (e) => e.textContent);
const obraz = async (s) => {
  await czekaj(200);
  return (await (await s.$('#podglad')).screenshot({ encoding: 'base64' })).toString();
};

const przegladarka = await puppeteer.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
});

for (const w of ['2d', '3d']) {
  for (const szer of [390, 1280]) {
    const s = await otworz(przegladarka, `${w}.html`, { szer });
    await krok(`${w} ${szer}: przed przewinięciem nic z konfiguratora się nie ładuje`, async () => {
      assert.deepEqual(
        s.zadania.filter((u) => /ui-|widok|\.glb/.test(u)),
        [],
      );
    });
    await doWidoku(s, w);
    await krok(`${w} ${szer}: każda zmiana zmienia podgląd`, async () => {
      for (const [n, v] of [
        ['material', 'dab'],
        ['wykonczenie', 'wedzony'],
        ['nogi', 'biale'],
        ['material', 'laminat'],
      ]) {
        const przed = await obraz(s);
        await kliknij(s, n, v);
        assert.notEqual(await obraz(s), przed, `${n}=${v}`);
      }
      for (const [id, v] of [
        ['dlugosc', 200],
        ['szerokosc', 100],
      ]) {
        const przed = await obraz(s);
        await suwak(s, id, v);
        assert.notEqual(await obraz(s), przed, `${id}=${v}`);
      }
    });
    await krok(`${w} ${szer}: cena i logika warunkowa`, async () => {
      await kliknij(s, 'material', 'dab');
      await suwak(s, 'dlugosc', 240);
      assert.match(await tekst(s, '#pozycje'), /Belka wzmacniająca/);
      const drogo = await tekst(s, '#suma');
      await kliknij(s, 'material', 'laminat');
      assert.match(await tekst(s, '#uwagi'), /najwyżej 200 cm/);
      assert.equal(await s.$eval('#dlugosc', (e) => `${e.value}/${e.max}`), '200/200');
      assert.notEqual(await tekst(s, '#suma'), drogo);
    });
    await krok(`${w} ${szer}: „Dodaj do zapytania” niesie wybraną konfigurację`, async () => {
      await s.click('#dodaj');
      const t = await s.$eval('#tresc', (e) => e.value);
      assert.match(t, /200 × 100 cm/);
      assert.match(t, /Laminat/);
    });
    await krok(`${w} ${szer}: axe, poziomy pasek, błędy strony`, async () => {
      await s.evaluate(axe);
      const naruszenia = await s.evaluate(async () =>
        (await window.axe.run(document)).violations.map((v) => `${v.id}×${v.nodes.length}`),
      );
      assert.ok(!naruszenia.length, `axe: ${naruszenia.join(' ')}`);
      assert.equal(
        await s.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      assert.deepEqual(s.problemy, []);
    });
    await s.$eval('#konfigurator', (e) => e.scrollIntoView());
    await kliknij(s, 'material', 'dab');
    await suwak(s, 'dlugosc', 210);
    await czekaj(300);
    await (await s.$('#konfigurator')).screenshot({ path: `${zrzuty}/${w}-${szer}.png` });
    await s.close();
  }
}

await krok(
  '3d: „ogranicz ruch” i bezczynność = zero nowych klatek; przycisk obrotu rysuje raz',
  async () => {
    const s = await otworz(przegladarka, '3d.html', {
      przed: (p) => p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]),
    });
    await doWidoku(s, '3d');
    const klatki = () => s.$eval('canvas', (e) => Number(e.dataset.klatki));
    await czekaj(1000);
    const a = await klatki();
    await czekaj(2000);
    assert.equal(await klatki(), a);
    await s.click('#w-lewo');
    await czekaj(300);
    assert.equal(await klatki(), a + 1);
    await s.close();
  },
);

await krok('3d: oszczędzanie danych = sam SVG, three i model dopiero po kliknięciu', async () => {
  const s = await otworz(przegladarka, '3d.html', {
    przed: (p) =>
      p.evaluateOnNewDocument(() =>
        Object.defineProperty(navigator, 'connection', { value: { saveData: true } }),
      ),
  });
  await doWidoku(s, '2d');
  assert.deepEqual(
    s.zadania.filter((u) => /widok3d|\.glb/.test(u)),
    [],
  );
  await s.click('#pokaz3d');
  await s.waitForFunction(() => document.documentElement.dataset.gotowe === '3d', {
    timeout: 30000,
  });
  await s.close();
});

await krok('3d: brak modelu = zostaje SVG z komunikatem', async () => {
  const s = await otworz(przegladarka, '3d.html', {
    przed: async (p) => {
      await p.setRequestInterception(true);
      p.on('request', (r) => (r.url().endsWith('.glb') ? r.abort() : r.continue()));
    },
  });
  await doWidoku(s, '3d-niedostepne');
  assert.equal(await s.$$eval('#podglad svg', (e) => e.length), 1);
  assert.equal(await s.$$eval('#podglad canvas', (e) => e.length), 0);
  assert.match(await tekst(s, '#stan3d'), /niedostępny/);
  await s.close();
});
await przegladarka.close();

await krok('3d: brak WebGL = zostaje SVG z komunikatem', async () => {
  const bez = await puppeteer.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-webgl', '--disable-3d-apis'],
  });
  const s = await otworz(bez, '3d.html');
  await doWidoku(s, '3d-niedostepne');
  assert.equal(await s.$$eval('#podglad svg', (e) => e.length), 1);
  await bez.close();
});

zamknij();
console.log(`bledow: ${bledy}`);
process.exitCode = bledy ? 1 : 0;
