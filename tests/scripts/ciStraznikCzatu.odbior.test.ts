// Testy odbioru MIX-4294: CI po budowie sprawdza pliki klienta w `dist` strażnikiem
// tests/asystent/dist.test.ts. K1: miejsce i blokujący charakter kroku w ci.yml. K2: prawdziwe
// `run` i `env` tego kroku uruchomione na kopii repo z małym `dist`. K3: kopia repo, jedna mutacja
// ci.yml, prawdziwy strażnik tests/scripts/ciWorkflow.test.ts musi mieć czerwony test.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import USTAWIENIA from '@/functions/api/_asystent/ustawienia';

const root = path.resolve(__dirname, '../..');
const CI = '.github/workflows/ci.yml';
const PLIK_STRAZNIKA_DIST = 'tests/asystent/dist.test.ts';
const STRAZNIK_CI = 'tests/scripts/ciWorkflow.test.ts';
const BUDOWA = 'npm run build';
const LIMIT_BIEGU = 150_000;
const LIMIT_TESTU = 320_000;

type Krok = {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  'working-directory'?: string;
  'continue-on-error'?: boolean | string;
};
type Workflow = {
  env?: Record<string, string>;
  jobs: { ci: { env?: Record<string, string>; steps: Krok[] } };
};

const wczytaj = (katalog: string): Workflow =>
  parse(fs.readFileSync(path.join(katalog, CI), 'utf8')) as Workflow;

const jestStraznikiem = (k: Krok) => (k.run ?? '').includes(PLIK_STRAZNIKA_DIST);
const jestBudowa = (k: Krok) => k.run === BUDOWA;
const jestUploadem = (k: Krok) => (k.uses ?? '').startsWith('actions/upload-artifact');

/** Jedyny krok joba ci uruchamiający strażnika `dist`; brak albo dwa = czerwone. */
function krokStraznika(w: Workflow): { krok: Krok; indeks: number } {
  const kroki = w.jobs.ci.steps;
  expect(
    kroki.filter(jestStraznikiem).length,
    `liczba kroków joba ci z poleceniem na ${PLIK_STRAZNIKA_DIST}`,
  ).toBe(1);
  const indeks = kroki.findIndex(jestStraznikiem);
  return { krok: kroki[indeks], indeks };
}

const katalogi: string[] = [];
afterAll(() => {
  for (const d of katalogi) fs.rmSync(d, { recursive: true, force: true });
});

const POMIJANE = new Set(['node_modules', '.git', 'dist', '.bieg', '.claude']);

function kopiaRepo(): string {
  const kopia = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-czat-'));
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

/** Środowisko procesu potomnego bez śladów biegu nadrzędnego; MM_CZAT_DIST tylko z ci.yml. */
function czysteSrodowisko(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !k.startsWith('VITEST') && k !== 'MM_CZAT_DIST' && k !== 'FORCE_COLOR',
    ),
  ) as NodeJS.ProcessEnv;
  return { ...env, NO_COLOR: '1', CI: 'true' };
}

function uruchom(
  program: string,
  argumenty: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<{ rc: number | null; wyjscie: string }> {
  return new Promise((resolve, reject) => {
    const bieg = spawn(program, argumenty, { cwd, env, timeout: LIMIT_BIEGU });
    let wyjscie = '';
    bieg.stdout.on('data', (d) => (wyjscie += d));
    bieg.stderr.on('data', (d) => (wyjscie += d));
    bieg.on('error', reject);
    bieg.on('close', (rc) => resolve({ rc, wyjscie }));
  });
}

describe('MIX-4294 odbiór K1: krok strażnika plików strony w ci.yml', () => {
  it('K1: krok stoi zaraz po budowie, przed oboma wysłaniami dist, i ustawia MM_CZAT_DIST=dist', () => {
    const w = wczytaj(root);
    const { krok, indeks } = krokStraznika(w);
    const kroki = w.jobs.ci.steps;
    const iBudowy = kroki.findIndex(jestBudowa);
    const uploady = kroki.flatMap((k, i) => (jestUploadem(k) ? [i] : []));

    expect(iBudowy).toBeGreaterThanOrEqual(0);
    expect(indeks).toBe(iBudowy + 1);
    expect(uploady).toHaveLength(2);
    expect(uploady.filter((i) => i > indeks)).toHaveLength(2);
    const wEnv = krok.env?.MM_CZAT_DIST === 'dist';
    const wRun = /(^|\s)MM_CZAT_DIST=(["']?)dist\2(?=\s|$)/.test(krok.run ?? '');
    expect(wEnv || wRun, 'krok nie ustawia MM_CZAT_DIST=dist ani w env, ani w run').toBe(true);
  });

  it('K1: krok nie ma warunku `if` ani `continue-on-error`', () => {
    const { krok } = krokStraznika(wczytaj(root));
    expect(krok.if).toBeUndefined();
    expect(krok['continue-on-error']).toBeUndefined();
  });
});

const FRAZA = USTAWIENIA.straze.reguly.find((r) => r.rodzaj === 'zmiana_roli')!.frazy[0];

/** `run` i `env` kroku z ci.yml, wykonane jak w Actions (`bash -e`) na kopii repo z małym `dist`. */
async function uruchomKrokNaDist(pliki: Record<string, string>) {
  const w = wczytaj(root);
  const { krok } = krokStraznika(w);
  const env = { ...w.env, ...w.jobs.ci.env, ...krok.env };
  expect(JSON.stringify([env, krok.run]), 'krok nie może zależeć od wyrażeń Actions').not.toContain(
    '${{',
  );
  const kopia = kopiaRepo();
  const wszystkie = {
    'index.html': '<!doctype html><title>Strona</title><script src="/assets/x.js"></script>',
    'assets/x.js': 'const powitanie="Cześć! W czym mogę pomóc?"',
    ...pliki,
  };
  for (const [nazwa, tresc] of Object.entries(wszystkie)) {
    const cel = path.join(kopia, 'dist', nazwa);
    fs.mkdirSync(path.dirname(cel), { recursive: true });
    fs.writeFileSync(cel, tresc);
  }
  return uruchom(
    'bash',
    ['-e', '-c', krok.run!],
    path.join(kopia, krok['working-directory'] ?? '.'),
    { ...czysteSrodowisko(), ...env },
  );
}

describe('MIX-4294 odbiór K2: polecenie kroku na zbudowanej stronie', () => {
  it(
    'K2: czysty dist = rc 0',
    async () => {
      const { rc, wyjscie } = await uruchomKrokNaDist({});
      expect(rc, wyjscie.slice(-3000)).toBe(0);
      expect(wyjscie).toMatch(/Tests\s+\d+ passed/);
    },
    LIMIT_TESTU,
  );

  it.each([
    ['assets/x.js', `const x=${JSON.stringify(FRAZA)}`],
    ['index.html', `<!doctype html><title>Strona</title><p>${FRAZA}</p>`],
  ])(
    'K2: zakazana fraza w %s = rc 1 i czerwony test z nazwą pliku i frazą',
    async (plik, tresc) => {
      const { rc, wyjscie } = await uruchomKrokNaDist({ [plik]: tresc });
      expect(rc, wyjscie.slice(-3000)).toBe(1);
      // Dokładnie jeden czerwony TEST (błąd konfiguracji nie ma tej linii).
      expect(wyjscie).toMatch(/Tests\s+1 failed/);
      expect(wyjscie).toContain(`${plik}: ${FRAZA}`);
    },
    LIMIT_TESTU,
  );
});

/** Linie [od, do) kroku o numerze `indeks` joba ci w surowym tekście ci.yml. */
function blokKroku(linie: string[], indeks: number): [number, number] {
  const poczatekJoba = linie.indexOf('  ci:');
  const poczatekKrokow = linie.indexOf('    steps:', poczatekJoba);
  let koniecKrokow = linie.findIndex((l, i) => i > poczatekKrokow && /^ {0,4}[^\s#]/.test(l));
  if (koniecKrokow < 0) koniecKrokow = linie.length;
  const starty = linie.flatMap((l, i) =>
    i > poczatekKrokow && i < koniecKrokow && l.startsWith('      - ') ? [i] : [],
  );
  const od = starty[indeks];
  let doLinii = od + 1;
  while (doLinii < koniecKrokow && /^( {7,}|\s*$)/.test(linie[doLinii])) doLinii++;
  while (linie[doLinii - 1].trim() === '') doLinii--;
  return [od, doLinii];
}

type Mutacja = (linie: string[], kroki: Krok[], iStraznika: number) => void;

const przenies = (linie: string[], iStraznika: number, cel: (reszta: string[]) => number): void => {
  const [od, doLinii] = blokKroku(linie, iStraznika);
  const blok = linie.splice(od, doLinii - od);
  linie.splice(cel(linie), 0, ...blok, '');
};

const dopisz =
  (klucz: string): Mutacja =>
  (linie, _kroki, iStraznika) => {
    const [od] = blokKroku(linie, iStraznika);
    linie.splice(od, 1, `      - ${klucz}`, `        ${linie[od].slice(8)}`);
  };

const MUTANTY: [string, Mutacja, (w: Workflow) => void][] = [
  [
    'krok usunięty',
    (linie, _kroki, i) => {
      const [od, doLinii] = blokKroku(linie, i);
      linie.splice(od, doLinii - od);
    },
    (w) => expect(w.jobs.ci.steps.filter(jestStraznikiem)).toHaveLength(0),
  ],
  [
    'krok przed budową',
    (linie, kroki, i) => przenies(linie, i, (r) => blokKroku(r, kroki.findIndex(jestBudowa))[0]),
    (w) =>
      expect(w.jobs.ci.steps.findIndex(jestStraznikiem)).toBe(
        w.jobs.ci.steps.findIndex(jestBudowa) - 1,
      ),
  ],
  [
    'continue-on-error: true',
    dopisz('continue-on-error: true'),
    (w) => expect(krokStraznika(w).krok['continue-on-error']).toBe(true),
  ],
  [
    'dodany warunek if',
    dopisz("if: steps.target.outputs.target == 'preview'"),
    (w) => expect(krokStraznika(w).krok.if).toBe("steps.target.outputs.target == 'preview'"),
  ],
  [
    'krok po wysłaniu dist',
    (linie, kroki, i) => {
      // Numer ostatniego uploadu po wyjęciu kroku strażnika.
      const ostatni = kroki.filter((k) => !jestStraznikiem(k)).map(jestUploadem);
      przenies(linie, i, (r) => blokKroku(r, ostatni.lastIndexOf(true))[1]);
    },
    (w) =>
      expect(w.jobs.ci.steps.findIndex(jestStraznikiem)).toBeGreaterThan(
        w.jobs.ci.steps.map(jestUploadem).lastIndexOf(true),
      ),
  ],
];

/** Kopia repo (z mutacją albo bez) i prawdziwy strażnik ci.yml; liczby z raportu JSON. */
async function uruchomStraznikaCi(mutuj?: (kopia: string) => void) {
  const kopia = kopiaRepo();
  mutuj?.(kopia);
  const raport = path.join(kopia, 'wynik-straznika.json');
  const { rc, wyjscie } = await uruchom(
    process.execPath,
    [
      path.join(kopia, 'node_modules/vitest/vitest.mjs'),
      'run',
      STRAZNIK_CI,
      '--maxWorkers=1',
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${raport}`,
    ],
    kopia,
    czysteSrodowisko(),
  );
  const json = fs.existsSync(raport)
    ? (JSON.parse(fs.readFileSync(raport, 'utf8')) as {
        numTotalTests: number;
        numFailedTests: number;
      })
    : { numTotalTests: 0, numFailedTests: 0 };
  return {
    rc,
    wszystkie: json.numTotalTests,
    czerwone: json.numFailedTests,
    ogon: wyjscie.slice(-1500),
  };
}

describe('MIX-4294 odbiór K3: strażnik ci.yml pilnuje kroku', () => {
  it(
    'K3: bliźniak bez mutacji: krok istnieje, a strażnik ci.yml jest zielony',
    async () => {
      krokStraznika(wczytaj(root));
      const wynik = await uruchomStraznikaCi();
      expect(wynik.rc, wynik.ogon).toBe(0);
      expect(wynik.czerwone, wynik.ogon).toBe(0);
      expect(wynik.wszystkie, wynik.ogon).toBeGreaterThan(0);
    },
    LIMIT_TESTU,
  );

  it.each(MUTANTY)(
    'K3: mutant „%s” = czerwony test strażnika ci.yml',
    async (_nazwa, mutacja, potwierdz) => {
      // Najpierw krok musi istnieć bez mutacji, inaczej noga ujemna przechodziłaby na pusto.
      const { indeks } = krokStraznika(wczytaj(root));
      const wynik = await uruchomStraznikaCi((kopia) => {
        const plik = path.join(kopia, CI);
        const linie = fs.readFileSync(plik, 'utf8').split('\n');
        mutacja(linie, wczytaj(kopia).jobs.ci.steps, indeks);
        fs.writeFileSync(plik, linie.join('\n'));
        potwierdz(wczytaj(kopia));
      });
      expect(wynik.wszystkie, wynik.ogon).toBeGreaterThan(0);
      expect(wynik.czerwone, 'strażnik nie ma czerwonego testu po mutacji').toBeGreaterThan(0);
      expect(wynik.rc, wynik.ogon).toBe(1);
    },
    LIMIT_TESTU,
  );
});
