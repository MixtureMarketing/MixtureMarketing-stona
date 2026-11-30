// MIX-2404: linia vitest pelnej kontroli (.agentic/testy-zawsze): prog liczby testow i widoczny skip testu Chrome.
// Uzycie: node scripts/vitest-prog.mjs <raport-vitest.json> <prog>
// Uruchamiac z katalogu, z ktorego biegl vitest (sciezki plikow w raporcie wzgledem cwd, MIX-2445).
// rc 0 = dobrze, rc 1 = prog nie spelniony / cichy skip / brak testu Chrome / wymagany plik strazy nie zaliczony / zly raport. Regula: scripts/lib/vitestProg.js.
import fs from 'node:fs';
import { ocenRaport } from './lib/vitestProg.js';

const [plik, progTxt] = process.argv.slice(2);
let report;
try {
  report = JSON.parse(fs.readFileSync(plik, 'utf8'));
} catch (e) {
  console.error(
    `vitest-prog: BLAD: nie czytam raportu ${plik}: ${e instanceof Error ? e.message : e}`,
  );
  process.exit(1);
}

let chromeJest = false;
try {
  const puppeteer = (await import('puppeteer')).default;
  // puppeteer >= 22: executablePath() zwraca Promise; honoruje PUPPETEER_EXECUTABLE_PATH.
  chromeJest = fs.existsSync(String(await Promise.resolve(puppeteer.executablePath())));
} catch {
  chromeJest = false;
}

const prog = /^[0-9]+$/.test(String(progTxt ?? '')) ? Number(progTxt) : NaN;
// MIX-2445: root = katalog biegu (vitest biegl z tego samego katalogu w linii listy; cwd to sciezka fizyczna).
const { ok, linie } = ocenRaport(report, { prog, chromeJest, root: process.cwd() });
for (const l of linie) (ok ? console.log : console.error)(l);
process.exit(ok ? 0 : 1);
