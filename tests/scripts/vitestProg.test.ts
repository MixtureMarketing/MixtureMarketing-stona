// MIX-2404: regula linii vitest pelnej kontroli (prog liczby testow, widoczny skip testu Chrome).
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  CHROME_TEST_FILE,
  CHROME_TEST_TITLE,
  E2E_PROBE_FILE,
  MIN_TESTOW,
  WYMAGANE_PLIKI,
  ZAPAS_MINIMUM,
  bledyWymaganychPlikow,
  chromeTestStatus,
  ocenRaport,
} from '../../scripts/lib/vitestProg.js';

const ROOT = '/tmp/w';
const PLIK_LISTY = 'tests/scripts/testyZawsze.test.ts';
const PLIK_PROGU = 'tests/scripts/vitestProg.test.ts';
// MIX-2445: zaliczone pliki strazy (bez pliku Chrome, ten buduje raport() nizej).
// MIX-2453: domyslnie dokladnie tyle testow, ile wynosi minimum pliku (MIN_TESTOW).
const minPliku = (rel: string): number => (MIN_TESTOW as Record<string, number>)[rel];
const plikZaliczony = (rel: string, n = minPliku(rel)) => ({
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
    plikZaliczony(E2E_PROBE_FILE),
    {
      name: `/tmp/w/${CHROME_TEST_FILE}`,
      status: 'passed',
      assertionResults: [
        ...Array.from({ length: minPliku(CHROME_TEST_FILE) }, (_, i) => ({
          title: `inny test ${i}`,
          status: 'passed',
        })),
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
  it('allowlista: plik listy, plik progu, plik Chrome i e2e narzędzia pomiaru (MIX-2834)', () => {
    expect([...WYMAGANE_PLIKI]).toEqual([PLIK_LISTY, PLIK_PROGU, CHROME_TEST_FILE, E2E_PROBE_FILE]);
    expect(E2E_PROBE_FILE).toBe('tests/scripts/probeMix2831.e2e.test.ts');
  });
  it('atak MIX-2834: e2e narzędzia pomiaru pominięte (ctx.skip, brak Chrome) = czerwono z nazwą pliku', () => {
    const r = zmien(raport(10, 'skipped', 2), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${E2E_PROBE_FILE}`
          ? {
              ...x,
              status: 'skipped',
              assertionResults: x.assertionResults.map((a) => ({ ...a, status: 'skipped' })),
            }
          : x,
      ),
    );
    const t = ocen(r).linie.join('\n');
    expect(ocen(r).ok).toBe(false);
    expect(t).toContain(`WYMAGANY PLIK: ${E2E_PROBE_FILE} ma 0 zaliczonych testow (z 2)`);
    expect(t).toContain(`MINIMUM TESTOW: ${E2E_PROBE_FILE} ma 0 zaliczonych testow < minimum 2`);
  });
  it('noga ujemna: wszystkie cztery uruchomione i zaliczone (Chrome brak, jego test skipped) = zielono', () => {
    const w = ocen(raport(10, 'skipped', 1));
    expect(w.ok).toBe(true);
    expect(w.linie.join('\n')).toMatch(/wymagane pliki testow: 4 uruchomione i zaliczone/);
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
    expect(t).toContain(
      `WYMAGANY PLIK: ${PLIK_LISTY} ma 0 zaliczonych testow (z ${minPliku(PLIK_LISTY)})`,
    );
  });
  it('atak: test.skip jednego testu w pliku progu (przy limicie pominietych bez Chrome = 1) = czerwono', () => {
    const r = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_PROGU}`
          ? {
              ...x,
              assertionResults: [...x.assertionResults, { title: 'wylaczony', status: 'skipped' }],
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
              assertionResults: [...x.assertionResults, { title: 'odciety', status: 'skipped' }],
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

// MIX-2453 (uwaga 1 werdyktu MIX-2445): plik straznika okrojony do 1 trywialnego testu nadal przechodzil regule 5.
// Teraz kazdy wymagany plik ma minimum zaliczonych testow z tabeli MIN_TESTOW (obok allowlisty WYMAGANE_PLIKI).
const zmienPlik =
  (rel: string, f: (testy: Plik['assertionResults']) => Plik['assertionResults']) => (p: Plik[]) =>
    p.map((x) =>
      x.name === `${ROOT}/${rel}` ? { ...x, assertionResults: f(x.assertionResults) } : x,
    );
const bezChrome = (t: Plik['assertionResults']) => t.filter((a) => a.title !== CHROME_TEST_TITLE);
const tekst = (r: object) => bledyWymaganychPlikow(r, ROOT).join('\n');

describe('MIX-2453: minimalna liczba testow w kazdym pliku strazy', () => {
  it('tabela minimow: te same pliki co allowlista, liczby = zmierzona liczba testow (margines 0)', () => {
    expect(Object.keys(MIN_TESTOW).sort()).toEqual([...WYMAGANE_PLIKI].sort());
    expect(MIN_TESTOW).toEqual({
      [PLIK_LISTY]: 33,
      [PLIK_PROGU]: 51,
      [CHROME_TEST_FILE]: 87,
      [E2E_PROBE_FILE]: 2,
    });
    expect(Object.isFrozen(MIN_TESTOW)).toBe(true);
  });
  it('noga ujemna: kazdy plik dokladnie na minimum albo powyzej = zielono, z Chrome i bez', () => {
    expect(bledyWymaganychPlikow(raport(10, 'skipped', 1), ROOT)).toEqual([]);
    expect(bledyWymaganychPlikow(raport(10, 'passed'), ROOT)).toEqual([]);
    const wiecej = zmien(raport(10, 'skipped', 1), (p) =>
      p.map((x) =>
        x.name === `${ROOT}/${PLIK_LISTY}`
          ? plikZaliczony(PLIK_LISTY, minPliku(PLIK_LISTY) + 5)
          : x,
      ),
    );
    expect(ocen(wiecej).ok).toBe(true);
  });
  it('atak: plik straznika okrojony do 1 trywialnego testu = czerwono z nazwa pliku i obiema liczbami', () => {
    for (const rel of WYMAGANE_PLIKI) {
      const r = zmien(
        raport(10, 'skipped', 1),
        zmienPlik(rel, (t) => [
          { title: 'trywialny', status: 'passed' },
          ...t.filter((a) => a.title === CHROME_TEST_TITLE),
        ]),
      );
      const w = ocen(r);
      expect(w.ok, rel).toBe(false);
      expect(w.linie.join('\n'), rel).toContain(
        `MINIMUM TESTOW: ${rel} ma 1 zaliczonych testow < minimum ${minPliku(rel)}`,
      );
    }
  });
  it('atak: skasowana polowa testow pliku = czerwono z obiema liczbami', () => {
    for (const rel of WYMAGANE_PLIKI) {
      const min = minPliku(rel);
      const pol = Math.ceil(min / 2);
      const r = zmien(
        raport(10, 'skipped', 1),
        zmienPlik(rel, (t) => [
          ...bezChrome(t).slice(0, pol),
          ...t.filter((a) => a.title === CHROME_TEST_TITLE),
        ]),
      );
      expect(bledyWymaganychPlikow(r, ROOT), rel).toEqual([
        `MINIMUM TESTOW: ${rel} ma ${pol} zaliczonych testow < minimum ${min}`,
      ]);
    }
  });
  it('atak: jeden test mniej niz minimum (margines 0) = czerwono', () => {
    const r = zmien(
      raport(10, 'skipped', 1),
      zmienPlik(PLIK_PROGU, (t) => t.slice(1)),
    );
    expect(tekst(r)).toContain(
      `MINIMUM TESTOW: ${PLIK_PROGU} ma ${minPliku(PLIK_PROGU) - 1} zaliczonych testow < minimum`,
    );
  });
  it('atak: testy zamienione na it.todo (wszystkie i polowa) = czerwono z minimum', () => {
    const wszystkie = zmien(
      raport(10, 'skipped', 1),
      zmienPlik(PLIK_LISTY, (t) => t.map((a) => ({ ...a, status: 'todo' }))),
    );
    expect(ocen(wszystkie).ok).toBe(false);
    expect(tekst(wszystkie)).toContain(
      `MINIMUM TESTOW: ${PLIK_LISTY} ma 0 zaliczonych testow < minimum ${minPliku(PLIK_LISTY)}`,
    );
    const pol = zmien(
      raport(10, 'skipped', 1),
      zmienPlik(PLIK_PROGU, (t) => t.map((a, i) => (i % 2 ? { ...a, status: 'todo' } : a))),
    );
    const zostalo = Math.ceil(minPliku(PLIK_PROGU) / 2);
    expect(ocen(pol).ok).toBe(false);
    expect(tekst(pol)).toContain(
      `MINIMUM TESTOW: ${PLIK_PROGU} ma ${zostalo} zaliczonych testow < minimum ${minPliku(PLIK_PROGU)}`,
    );
  });
  it('atak: todo testy usuniete z raportu (sam plik bez todo, mniej testow) nadal czerwono', () => {
    const r = zmien(
      raport(10, 'skipped', 1),
      zmienPlik(PLIK_LISTY, (t) => t.slice(0, 3)),
    );
    expect(tekst(r)).toContain(`MINIMUM TESTOW: ${PLIK_LISTY} ma 3 zaliczonych testow`);
  });
  it('test Chrome nie liczy sie do minimum pliku Chrome (Chrome passed nie nadrabia braku)', () => {
    const r = zmien(
      raport(10, 'passed'),
      zmienPlik(CHROME_TEST_FILE, (t) => t.filter((a) => a.title !== 'inny test 0')),
    );
    expect(bledyWymaganychPlikow(r, ROOT)).toEqual([
      `MINIMUM TESTOW: ${CHROME_TEST_FILE} ma ${minPliku(CHROME_TEST_FILE) - 1} zaliczonych testow < minimum ${minPliku(CHROME_TEST_FILE)}`,
    ]);
  });
  it('fail-closed: plik z allowlisty bez minimum albo z minimum 0 / ulamkiem / tekstem = czerwono', () => {
    // MIX-2727: pozostale pliki z prawdziwym minimum (minimum 1 dawaloby teraz blad "podnies minimum").
    const bez = {
      [PLIK_LISTY]: minPliku(PLIK_LISTY),
      [PLIK_PROGU]: minPliku(PLIK_PROGU),
      [E2E_PROBE_FILE]: minPliku(E2E_PROBE_FILE),
    };
    expect(bledyWymaganychPlikow(raport(10, 'skipped', 1), ROOT, bez)).toEqual([
      `WYMAGANY PLIK: ${CHROME_TEST_FILE} nie ma minimum testow w MIN_TESTOW (fail-closed)`,
    ]);
    for (const zle of [0, -1, 1.5, NaN]) {
      const m = { ...MIN_TESTOW, [PLIK_PROGU]: zle };
      expect(bledyWymaganychPlikow(raport(10, 'skipped', 1), ROOT, m), String(zle)).toEqual([
        `WYMAGANY PLIK: ${PLIK_PROGU} nie ma minimum testow w MIN_TESTOW (fail-closed)`,
      ]);
    }
    const tekstowe = { ...MIN_TESTOW, [PLIK_PROGU]: '3' } as unknown as Record<string, number>;
    expect(bledyWymaganychPlikow(raport(10, 'skipped', 1), ROOT, tekstowe)).toHaveLength(1);
  });
  it('minimum z prototypu obiektu sie nie liczy (tylko wlasne klucze tabeli)', () => {
    const m = Object.create({ [CHROME_TEST_FILE]: 1 });
    Object.assign(m, {
      [PLIK_LISTY]: minPliku(PLIK_LISTY),
      [PLIK_PROGU]: minPliku(PLIK_PROGU),
      [E2E_PROBE_FILE]: minPliku(E2E_PROBE_FILE),
    });
    expect(bledyWymaganychPlikow(raport(10, 'skipped', 1), ROOT, m)).toEqual([
      `WYMAGANY PLIK: ${CHROME_TEST_FILE} nie ma minimum testow w MIN_TESTOW (fail-closed)`,
    ]);
  });
});

// MIX-2727 (uwaga 3 werdyktu MIX-2453): bez cichego zapasu ponad minimum.
describe('MIX-2727: wiecej niz minimum + ZAPAS_MINIMUM zaliczonych testow = czerwono "podnies minimum"', () => {
  it('ZAPAS_MINIMUM = 5', () => {
    expect(ZAPAS_MINIMUM).toBe(5);
  });
  it('granica: minimum + 5 = zielono, minimum + 6 = czerwono z linia "podnies minimum" (kazdy plik)', () => {
    for (const rel of WYMAGANE_PLIKI) {
      const min = minPliku(rel);
      const dopisz = (n: number) =>
        zmien(
          raport(10, 'skipped', 1),
          zmienPlik(rel, (t) => [
            ...t,
            ...Array.from({ length: n }, (_, i) => ({ title: `dopisany ${i}`, status: 'passed' })),
          ]),
        );
      expect(bledyWymaganychPlikow(dopisz(5), ROOT), rel).toEqual([]);
      expect(bledyWymaganychPlikow(dopisz(6), ROOT), rel).toEqual([
        `MINIMUM TESTOW: ${rel} ma ${min + 6} zaliczonych testow > minimum ${min} + 5: podnies minimum w MIN_TESTOW do ${min + 6}`,
      ]);
      expect(ocen(dopisz(6)).ok, rel).toBe(false);
    }
  });
  it('test Chrome nie liczy sie do zapasu pliku Chrome (minimum + 5 innych + Chrome passed = zielono)', () => {
    const r = zmien(
      raport(10, 'passed'),
      zmienPlik(CHROME_TEST_FILE, (t) => [
        ...t,
        ...Array.from({ length: 5 }, (_, i) => ({ title: `dopisany ${i}`, status: 'passed' })),
      ]),
    );
    expect(bledyWymaganychPlikow(r, ROOT)).toEqual([]);
  });
});

// MIX-2727 (uwaga 2 werdyktu MIX-2453, regula 74): bariera CLI. Prawdziwe `node scripts/vitest-prog.mjs`
// na raporcie z katalogu tymczasowego (root = cwd procesu): rc i linia odmowy sprawdzane razem.
describe('MIX-2727: CLI scripts/vitest-prog.mjs (rc i linia odmowy)', () => {
  const CLI = resolve(__dirname, '../../scripts/vitest-prog.mjs');
  let dir = '';
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'mix2727-cli-')));
    mkdirSync(join(dir, 'tests/scripts'), { recursive: true });
  });
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  // Raport z plikami pod root = dir; Chrome brak (PUPPETEER_EXECUTABLE_PATH na nieistniejacy plik).
  const raportCli = (f: (pliki: Plik[]) => Plik[] = (p) => p) => {
    const r = zmien(raport(10, 'skipped', 1), f);
    return {
      ...r,
      testResults: r.testResults.map((x) => ({ ...x, name: x.name.replace(ROOT, dir) })),
    };
  };
  const uruchom = (r: unknown, prog = '10', plik = 'raport.json') => {
    const sciezka = join(dir, plik);
    if (r !== undefined) writeFileSync(sciezka, typeof r === 'string' ? r : JSON.stringify(r));
    const w = spawnSync(process.execPath, [CLI, sciezka, prog], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, PUPPETEER_EXECUTABLE_PATH: join(dir, 'brak-chrome') },
      timeout: 60_000,
    });
    return { rc: w.status, out: String(w.stdout), err: String(w.stderr) };
  };

  it('plik straznika ponizej minimum: rc == 1 ORAZ linia odmowy MINIMUM TESTOW na stderr', () => {
    const w = uruchom(
      raportCli(zmienPlik(PLIK_LISTY, () => [{ title: 'trywialny', status: 'passed' }])),
    );
    expect(w.rc).toBe(1);
    expect(w.err).toContain(
      `MINIMUM TESTOW: ${PLIK_LISTY} ma 1 zaliczonych testow < minimum ${minPliku(PLIK_LISTY)}`,
    );
    expect(w.out).toBe('');
  }, 60_000);
  it('nadmiar ponad minimum + 5: rc == 1 ORAZ linia "podnies minimum"', () => {
    const w = uruchom(
      raportCli(
        zmienPlik(PLIK_PROGU, (t) => [
          ...t,
          ...Array.from({ length: 6 }, (_, i) => ({ title: `d ${i}`, status: 'passed' })),
        ]),
      ),
    );
    expect(w.rc).toBe(1);
    expect(w.err).toContain(`MINIMUM TESTOW: ${PLIK_PROGU} ma ${minPliku(PLIK_PROGU) + 6}`);
    expect(w.err).toContain('podnies minimum w MIN_TESTOW');
  }, 60_000);
  it('noga ujemna: poprawny raport, Chrome brak, test Chrome skipped: rc == 0, linie na stdout', () => {
    const w = uruchom(raportCli());
    expect(w.rc).toBe(0);
    expect(w.out).toContain('wymagane pliki testow: 4 uruchomione i zaliczone');
    expect(w.out).toContain('chrome=brak');
    expect(w.err).toBe('');
  }, 60_000);
  it('nieczytelny raport albo zly prog: rc == 1 z linia powodu', () => {
    const zly = uruchom('{nie json', '10', 'zly.json');
    expect(zly.rc).toBe(1);
    expect(zly.err).toContain('vitest-prog: BLAD: nie czytam raportu');
    const prog = uruchom(raportCli(), 'abc');
    expect(prog.rc).toBe(1);
    expect(prog.err).toContain('BLAD: prog NaN nie jest liczba calkowita >= 0');
  }, 60_000);
});
