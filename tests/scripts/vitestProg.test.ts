// MIX-2404: regula linii vitest pelnej kontroli (prog liczby testow, widoczny skip testu Chrome).
import { describe, it, expect } from 'vitest';
import {
  CHROME_TEST_FILE,
  CHROME_TEST_TITLE,
  WYMAGANE_PLIKI,
  bledyWymaganychPlikow,
  chromeTestStatus,
  ocenRaport,
} from '../../scripts/lib/vitestProg.js';

const ROOT = '/tmp/w';
const PLIK_LISTY = 'tests/scripts/testyZawsze.test.ts';
const PLIK_PROGU = 'tests/scripts/vitestProg.test.ts';
// MIX-2445: zaliczone pliki strazy (bez pliku Chrome, ten buduje raport() nizej).
const plikZaliczony = (rel: string, n = 2) => ({
  name: `${ROOT}/${rel}`,
  status: 'passed',
  assertionResults: Array.from({ length: n }, (_, i) => ({
    title: `${rel} ${i}`,
    status: 'passed',
  })),
});

const raport = (passed: number, chromeStatus: string | null, pending = 0) => ({
  numPassedTests: passed,
  numPendingTests: pending,
  numTodoTests: 0,
  numFailedTests: 0,
  testResults: [
    {
      name: '/tmp/w/tests/inny.test.ts',
      status: 'passed',
      assertionResults: [{ title: CHROME_TEST_TITLE, status: 'passed' }],
    },
    plikZaliczony(PLIK_LISTY),
    plikZaliczony(PLIK_PROGU),
    {
      name: `/tmp/w/${CHROME_TEST_FILE}`,
      status: 'passed',
      assertionResults: [
        { title: 'inny test', status: 'passed' },
        ...(chromeStatus === null ? [] : [{ title: CHROME_TEST_TITLE, status: chromeStatus }]),
      ],
    },
  ],
});

describe('vitestProg: prog liczby zaliczonych testow', () => {
  it('zaliczonych == prog: zielono', () => {
    expect(
      ocenRaport(raport(100, 'skipped', 1), { prog: 100, chromeJest: false, root: ROOT }).ok,
    ).toBe(true);
  });
  it('zaliczonych < prog o jeden: czerwono z komunikatem PROG TESTOW', () => {
    const w = ocenRaport(raport(99, 'skipped', 1), { prog: 100, chromeJest: false, root: ROOT });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/PROG TESTOW: zaliczonych 99 < prog 100/);
  });
  it('prog nie jest liczba (NaN, ujemny, ulamek): czerwono', () => {
    for (const prog of [NaN, -1, 1.5]) {
      expect(
        ocenRaport(raport(100, 'skipped', 1), { prog, chromeJest: false, root: ROOT }).ok,
      ).toBe(false);
    }
  });
  it('raport bez numPassedTests: czerwono', () => {
    const r = { ...raport(1, 'skipped'), numPassedTests: undefined };
    expect(ocenRaport(r, { prog: 0, chromeJest: false, root: ROOT }).ok).toBe(false);
  });
  it('pierwsza linia to sumy z progiem', () => {
    expect(
      ocenRaport(raport(7, 'skipped', 1), { prog: 5, chromeJest: false, root: ROOT }).linie[0],
    ).toBe('prog testow: passed=7 skipped=1 todo=0 failed=0 prog=5 chrome=brak');
  });
});

describe('vitestProg: test prawdziwego Chrome', () => {
  it('bez Chrome i skipped: zielono', () => {
    expect(
      ocenRaport(raport(10, 'skipped', 1), { prog: 0, chromeJest: false, root: ROOT }).ok,
    ).toBe(true);
  });
  it('bez Chrome i passed (cichy skip wrocil): czerwono', () => {
    const w = ocenRaport(raport(10, 'passed'), { prog: 0, chromeJest: false, root: ROOT });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/CICHY SKIP/);
  });
  it('Chrome jest i passed: zielono (noga pozytywna bez zmian)', () => {
    expect(ocenRaport(raport(10, 'passed'), { prog: 0, chromeJest: true, root: ROOT }).ok).toBe(
      true,
    );
  });
  it('brak testu Chrome w raporcie (zmieniona nazwa/plik): czerwono', () => {
    const w = ocenRaport(raport(10, null), { prog: 0, chromeJest: false, root: ROOT });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/brak testu Chrome/);
  });
  it('chromeTestStatus czyta tylko plik prodSafe (ten sam tytul w innym pliku sie nie liczy)', () => {
    expect(chromeTestStatus(raport(1, 'skipped'))).toBe('skipped');
    expect(chromeTestStatus(raport(1, null))).toBeNull();
    expect(chromeTestStatus({})).toBeNull();
  });
});

describe('vitestProg: Chrome jest = test Chrome zaliczony i zero pominietych (MIX-2418)', () => {
  it('Chrome jest i test Chrome skipped (it.skip): czerwono z CHROME JEST', () => {
    const w = ocenRaport(raport(10, 'skipped', 1), { prog: 0, chromeJest: true, root: ROOT });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/CHROME JEST: test prawdziwego Chrome ma status skipped/);
  });
  it('Chrome jest i test Chrome pending/todo: czerwono', () => {
    for (const s of ['pending', 'todo']) {
      expect(ocenRaport(raport(10, s, 1), { prog: 0, chromeJest: true, root: ROOT }).ok).toBe(
        false,
      );
    }
  });
  it('Chrome jest, test Chrome passed, ale inny test pominiety: czerwono z POMINIETE TESTY', () => {
    const w = ocenRaport(raport(10, 'passed', 1), { prog: 0, chromeJest: true, root: ROOT });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/POMINIETE TESTY: skipped\+todo=1 > 0 \(chrome=jest\)/);
  });
  it('Chrome jest i todo w innym tescie: czerwono', () => {
    const r = { ...raport(10, 'passed'), numTodoTests: 1 };
    expect(ocenRaport(r, { prog: 0, chromeJest: true, root: ROOT }).ok).toBe(false);
  });
  it('bez Chrome: 1 pominiety (test Chrome) zielono, 2 pominiete czerwono', () => {
    expect(
      ocenRaport(raport(10, 'skipped', 1), { prog: 0, chromeJest: false, root: ROOT }).ok,
    ).toBe(true);
    const w = ocenRaport(raport(10, 'skipped', 2), { prog: 0, chromeJest: false, root: ROOT });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/POMINIETE TESTY: skipped\+todo=2 > 1 \(chrome=brak\)/);
  });
});

// MIX-2445 (uwagi MIX-2440): pliki strazy musza byc URUCHOMIONE i ZALICZONE, nie tylko liczba testow >= prog.
// Raporty ponizej maja ksztalt raportu JSON vitest (testResults[].name bezwzgledna, status pliku, assertionResults).
type Plik = { name: string; status: string; assertionResults: { title: string; status: string }[] };
const zmien = (r: ReturnType<typeof raport>, f: (pliki: Plik[]) => Plik[]) => ({
  ...r,
  testResults: f(r.testResults as Plik[]),
});
const bezPliku = (rel: string) => (p: Plik[]) => p.filter((x) => x.name !== `${ROOT}/${rel}`);
const ocen = (r: object, chromeJest = false) => ocenRaport(r, { prog: 0, chromeJest, root: ROOT });

describe('MIX-2445: wymagane pliki testow strazy', () => {
  it('allowlista: plik listy, plik progu i plik Chrome', () => {
    expect([...WYMAGANE_PLIKI]).toEqual([PLIK_LISTY, PLIK_PROGU, CHROME_TEST_FILE]);
  });
  it('noga ujemna: wszystkie trzy uruchomione i zaliczone (Chrome brak, jego test skipped) = zielono', () => {
    const w = ocen(raport(10, 'skipped', 1));
    expect(w.ok).toBe(true);
    expect(w.linie.join('\n')).toMatch(/wymagane pliki testow: 3 uruchomione i zaliczone/);
  });
  it('noga ujemna: Chrome jest i wszystko passed = zielono', () => {
    expect(ocen(raport(10, 'passed'), true).ok).toBe(true);
  });
  it('atak: exclude pliku listy w vite.config (plik nie trafia do raportu) = czerwono z nazwa pliku', () => {
    const w = ocen(zmien(raport(10, 'skipped', 1), bezPliku(PLIK_LISTY)));
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toContain(`WYMAGANY PLIK: ${PLIK_LISTY} nie byl uruchomiony`);
  });
  it('atak: --exclude w wierszu polecen (brak pliku progu) = czerwono z nazwa pliku', () => {
    const w = ocen(zmien(raport(10, 'skipped', 1), bezPliku(PLIK_PROGU)));
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toContain(`WYMAGANY PLIK: ${PLIK_PROGU} nie byl uruchomiony`);
  });
  it('atak: kazdy wymagany plik z osobna wyciety = czerwono z jego nazwa', () => {
    for (const rel of WYMAGANE_PLIKI) {
      const w = ocen(zmien(raport(10, 'skipped', 1), bezPliku(rel)));
      expect(w.ok, rel).toBe(false);
      expect(w.linie.join('\n')).toContain(`WYMAGANY PLIK: ${rel} nie byl uruchomiony`);
    }
  });
  it('atak: describe.skip w pliku listy (wszystkie testy skipped) = czerwono', () => {
    const r = zmien(raport(10, 'skipped', 3), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_LISTY}`
          ? { ...x, assertionResults: x.assertionResults.map((a) => ({ ...a, status: 'skipped' })) }
          : x,
      ),
    );
    const t = ocen(r).linie.join('\n');
    expect(ocen(r).ok).toBe(false);
    expect(t).toContain(`WYMAGANY PLIK: ${PLIK_LISTY} ma 0 zaliczonych testow (z 2)`);
  });
  it('atak: test.skip jednego testu w pliku progu (przy limicie pominietych bez Chrome = 1) = czerwono', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_PROGU}`
          ? {
              ...x,
              assertionResults: [x.assertionResults[0], { title: 'wylaczony', status: 'skipped' }],
            }
          : x,
      ),
    );
    expect(bledyWymaganychPlikow(r, ROOT)).toEqual([
      `WYMAGANY PLIK: ${PLIK_PROGU}: test "wylaczony" ma status skipped (ma byc passed)`,
    ]);
    expect(ocen(r).ok).toBe(false);
  });
  it('atak: todo i pending w pliku Chrome (poza samym testem Chrome) = czerwono', () => {
    for (const st of ['todo', 'pending', 'failed']) {
      const r = zmien(raport(10, 'skipped', 1), (p) =>
        p.map((x) =>
          x.name === `${ROOT}/${CHROME_TEST_FILE}`
            ? { ...x, assertionResults: [...x.assertionResults, { title: 'inny 2', status: st }] }
            : x,
        ),
      );
      expect(bledyWymaganychPlikow(r, ROOT), st).toEqual([
        `WYMAGANY PLIK: ${CHROME_TEST_FILE}: test "inny 2" ma status ${st} (ma byc passed)`,
      ]);
    }
  });
  it('atak: zmiana nazwy pliku listy (testyZawsze2.test.ts) = czerwono', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_LISTY}`
          ? { ...x, name: `${ROOT}/tests/scripts/testyZawsze2.test.ts` }
          : x,
      ),
    );
    const w = ocen(r);
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toContain(`WYMAGANY PLIK: ${PLIK_LISTY} nie byl uruchomiony`);
  });
  it('atak: kopia pliku w innym katalogu (ta sama koncowka sciezki) nie zastepuje pliku z root', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_LISTY}` ? { ...x, name: `${ROOT}/kopia/${PLIK_LISTY}` } : x,
      ),
    );
    expect(ocen(r).ok).toBe(false);
  });
  it('atak: pusty wymagany plik (0 testow; vitest: brak suite, status failed albo passed) = czerwono', () => {
    for (const status of ['failed', 'passed']) {
      const r = zmien(raport(10, 'skipped', 1), (p) =>
        p.map((x) =>
          x.name === `${ROOT}/${PLIK_PROGU}` ? { ...x, status, assertionResults: [] } : x,
        ),
      );
      const w = ocen(r);
      expect(w.ok, status).toBe(false);
      expect(w.linie.join('\n')).toContain(
        `WYMAGANY PLIK: ${PLIK_PROGU} ma 0 zaliczonych testow (z 0)`,
      );
    }
  });
  it('atak: .only w innym tescie pliku (reszta skipped) = czerwono z nazwa testu', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_LISTY}`
          ? {
              ...x,
              assertionResults: [
                { title: 'tylko ten', status: 'passed' },
                { title: 'odciety', status: 'skipped' },
              ],
            }
          : x,
      ),
    );
    expect(bledyWymaganychPlikow(r, ROOT)).toEqual([
      `WYMAGANY PLIK: ${PLIK_LISTY}: test "odciety" ma status skipped (ma byc passed)`,
    ]);
  });
  it('atak: .only w innym pliku odfiltrowuje caly plik strazy (wszystkie skipped) = czerwono', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${CHROME_TEST_FILE}`
          ? { ...x, assertionResults: x.assertionResults.map((a) => ({ ...a, status: 'skipped' })) }
          : x,
      ),
    );
    const w = ocen(r);
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toContain(
      `WYMAGANY PLIK: ${CHROME_TEST_FILE} ma 0 zaliczonych testow`,
    );
  });
  it('atak: plik z bledem (status failed, testy passed) = czerwono', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) => (x.name === `${ROOT}/${PLIK_LISTY}` ? { ...x, status: 'failed' } : x)),
    );
    expect(bledyWymaganychPlikow(r, ROOT)).toEqual([
      `WYMAGANY PLIK: ${PLIK_LISTY} ma status failed (ma byc passed)`,
    ]);
  });
  it('wyjatek tylko dla testu Chrome w pliku Chrome; ten sam tytul skipped w pliku listy = czerwono', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_LISTY}`
          ? {
              ...x,
              assertionResults: [
                ...x.assertionResults,
                { title: CHROME_TEST_TITLE, status: 'skipped' },
              ],
            }
          : x,
      ),
    );
    expect(bledyWymaganychPlikow(r, ROOT)).toHaveLength(1);
  });
  it('bez root (stare wywolanie CLI) = czerwono, nie zgadujemy', () => {
    const w = ocenRaport(raport(10, 'skipped', 1), { prog: 0, chromeJest: false });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/brak katalogu root/);
  });
  it('root z koncowym / i sciezki z \\ (Windows) dzialaja tak samo', () => {
    expect(bledyWymaganychPlikow(raport(10, 'skipped', 1), `${ROOT}/`)).toEqual([]);
    const win = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) => ({ ...x, name: x.name.replace(/\//g, '\\') })),
    );
    expect(bledyWymaganychPlikow(win, ROOT.replace(/\//g, '\\'))).toEqual([]);
  });
});
