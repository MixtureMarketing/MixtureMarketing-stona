// Testy odbioru MIX-4091 (czarna skrzynka). K1/K2: kopia repo w katalogu tymczasowym, jedna mutacja,
// prawdziwy strażnik tests/scripts/ciWorkflow.test.ts uruchomiony na kopii. Każda noga ujemna wymaga
// czerwonego TESTU (nie błędu konfiguracji), a każda ma wspólnego zielonego bliźniaka: kopię bez
// mutacji strażnika, z dodatkowymi workflow bez klucza. K3: opis ścieżki wycofania w dokumencie.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = path.resolve(__dirname, '../..');
const STRAZNIK = 'tests/scripts/ciWorkflow.test.ts';
const CI = '.github/workflows/ci.yml';
const LIMIT_BIEGU = 150_000;
const LIMIT_TESTU = 320_000; // bliźniak + mutant, także pod obciążeniem pełnego zestawu

const katalogi: string[] = [];
afterAll(() => {
  for (const d of katalogi) fs.rmSync(d, { recursive: true, force: true });
});

const POMIJANE = new Set(['node_modules', '.git', 'dist', '.bieg', '.claude']);

function kopiaRepo(): string {
  const kopia = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-odbior-'));
  katalogi.push(kopia);
  fs.cpSync(root, kopia, {
    recursive: true,
    filter: (zrodlo) =>
      !POMIJANE.has(path.basename(zrodlo)) && path.basename(zrodlo) !== path.basename(__filename),
  });
  fs.symlinkSync(
    fs.realpathSync(path.join(root, 'node_modules')),
    path.join(kopia, 'node_modules'),
  );
  return kopia;
}

type Wynik = { rc: number | null; wszystkie: number; czerwone: number; ogon: string };

function uruchomStraznika(mutacja: (kopia: string) => void): Promise<Wynik> {
  const kopia = kopiaRepo();
  mutacja(kopia);
  const raport = path.join(kopia, 'wynik-straznika.json');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST')),
  ) as NodeJS.ProcessEnv;
  return new Promise((resolve, reject) => {
    const bieg = spawn(
      process.execPath,
      [
        path.join(kopia, 'node_modules/vitest/vitest.mjs'),
        'run',
        STRAZNIK,
        '--maxWorkers=1',
        '--reporter=default',
        '--reporter=json',
        `--outputFile.json=${raport}`,
      ],
      { cwd: kopia, env, timeout: LIMIT_BIEGU },
    );
    let wyjscie = '';
    bieg.stdout.on('data', (d) => (wyjscie += d));
    bieg.stderr.on('data', (d) => (wyjscie += d));
    bieg.on('error', reject);
    bieg.on('close', (rc) => {
      const json = fs.existsSync(raport)
        ? (JSON.parse(fs.readFileSync(raport, 'utf8')) as {
            numTotalTests: number;
            numFailedTests: number;
          })
        : { numTotalTests: 0, numFailedTests: 0 };
      resolve({
        rc,
        wszystkie: json.numTotalTests,
        czerwone: json.numFailedTests,
        ogon: wyjscie.slice(-1500),
      });
    });
  });
}

function zapiszWorkflow(kopia: string, nazwa: string, linie: string[]): void {
  fs.writeFileSync(path.join(kopia, '.github/workflows', nazwa), `${linie.join('\n')}\n`);
}

const workflow = (krok: string[]): string[] => [
  'name: Dodatkowy',
  'on: workflow_dispatch',
  'jobs:',
  '  dodatkowy:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  ...krok,
];

/** Bliźniak (jeden bieg na plik): strażnik nietknięty, obok workflow bez klucza (.yml i .yaml). */
let blizniakBieg: Promise<Wynik> | undefined;
const blizniak = (): Promise<Wynik> =>
  (blizniakBieg ??= uruchomStraznika((kopia) => {
    for (const nazwa of ['porzadki.yml', 'porzadki-dwa.yaml'])
      zapiszWorkflow(kopia, nazwa, workflow(['      - run: echo bez-klucza']));
  }));

/** Podmiana tekstu ci.yml (bez przepisywania YAML: strażnik czyta też surowy tekst). */
function zmienCi(kopia: string, kotwica: string, zamiana: string): void {
  const plik = path.join(kopia, CI);
  const tekst = fs.readFileSync(plik, 'utf8');
  if (tekst.split(kotwica).length !== 2) throw new Error(`kotwica nie jest jedyna: ${kotwica}`);
  fs.writeFileSync(
    plik,
    tekst.replace(kotwica, () => zamiana),
  );
}

type Ci = { jobs: { ci: { 'continue-on-error'?: boolean; steps: { run?: string }[] } } };
const wczytajCi = (kopia: string): Ci => parse(fs.readFileSync(path.join(kopia, CI), 'utf8')) as Ci;

async function oczekujCzerwonego(mutacja: (kopia: string) => void): Promise<void> {
  const [dobry, zly] = await Promise.all([blizniak(), uruchomStraznika(mutacja)]);

  expect(dobry.rc, dobry.ogon).toBe(0);
  expect(dobry.czerwone, dobry.ogon).toBe(0);
  expect(dobry.wszystkie, dobry.ogon).toBeGreaterThan(0);

  expect(zly.wszystkie, zly.ogon).toBeGreaterThan(0);
  expect(zly.czerwone, 'strażnik nie ma żadnego czerwonego testu po mutacji').toBeGreaterThan(0);
  expect(zly.rc, zly.ogon).toBe(1);
}

describe('MIX-4091 odbiór: strażnik ci.yml wykrywa mutacje (kryteria 1 i 2)', () => {
  it.concurrent.each(['inny.yml', 'inny.yaml'])(
    'kryterium 1: workflow %s (nie ci.yml) używa klucza = czerwony test strażnika',
    async (nazwa) => {
      await oczekujCzerwonego((kopia) =>
        zapiszWorkflow(
          kopia,
          nazwa,
          workflow([
            '      - run: bash scripts/ci-npm-ci.sh',
            '        env:',
            '          ASYSTENT_RDZEN_DEPLOY_KEY: ${{ secrets.ASYSTENT_RDZEN_DEPLOY_KEY }}',
          ]),
        ),
      );
    },
    LIMIT_TESTU,
  );

  it.concurrent(
    'kryterium 2: krok joba ci kopiuje pliki prywatnego pakietu do dist = czerwony test strażnika',
    async () => {
      await oczekujCzerwonego((kopia) => {
        const kotwica = '      - name: 📦 Upload dist (production)\n';
        const polecenie = 'cp -r node_modules/asystent-rdzen dist/asystent-rdzen';
        zmienCi(
          kopia,
          kotwica,
          `      - name: Kopia pakietu\n        run: ${polecenie}\n\n${kotwica}`,
        );
        const kroki = wczytajCi(kopia).jobs.ci.steps;
        const iKopii = kroki.findIndex((k) => k.run === polecenie);
        expect(iKopii).toBeGreaterThan(kroki.findIndex((k) => k.run === 'npm run build'));
      });
    },
    LIMIT_TESTU,
  );

  it.concurrent(
    'kryterium 2: job ci z continue-on-error = czerwony test strażnika',
    async () => {
      await oczekujCzerwonego((kopia) => {
        zmienCi(kopia, '\n  ci:\n', '\n  ci:\n    continue-on-error: true\n');
        expect(wczytajCi(kopia).jobs.ci['continue-on-error']).toBe(true);
      });
    },
    LIMIT_TESTU,
  );
});

/** Sekcja „Wycofanie i alarm” (bez sekcji o wycofaniu samej zmiany). */
function sekcjaWycofania(dokument: string): string {
  return dokument.split(/^(?=## )/m).find((s) => /^## Wycofanie i alarm/.test(s)) ?? '';
}

function brakujaceKroki(dokument: string): string[] {
  const sekcja = sekcjaWycofania(dokument).replace(/\s+/g, ' ');
  const braki: string[] = [];
  if (!sekcja.includes('ci-npm-ci.sh')) braki.push('instalacja_wyc');
  if (!/wrangler[^.]{0,80}poza drzewem|poza drzewem[^.]{0,80}wrangler/i.test(sekcja))
    braki.push('wrangler_wyc');
  return braki;
}

describe('MIX-4091 odbiór: dokument ścieżki wycofania (kryterium 3)', () => {
  it('kryterium 3: sekcja wycofania w preview-auto.md opisuje instalacja_wyc i wrangler_wyc', () => {
    // Noga ujemna: te same fakty poza sekcją wycofania się nie liczą.
    const obok =
      '## Wycofanie i alarm\n\nBez opisu.\n\n## Inne\n\nci-npm-ci.sh, wrangler poza drzewem\n';
    expect(brakujaceKroki(obok)).toEqual(['instalacja_wyc', 'wrangler_wyc']);

    const dokument = fs.readFileSync(path.join(root, 'docs/wdrozenie/preview-auto.md'), 'utf8');
    expect(sekcjaWycofania(dokument)).not.toBe('');
    expect(brakujaceKroki(dokument)).toEqual([]);
  });
});
