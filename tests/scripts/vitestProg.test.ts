// MIX-2404: regula linii vitest pelnej kontroli (prog liczby testow, widoczny skip testu Chrome).
import { describe, it, expect } from 'vitest';
import {
  CHROME_TEST_FILE,
  CHROME_TEST_TITLE,
  chromeTestStatus,
  ocenRaport,
} from '../../scripts/lib/vitestProg.js';

const raport = (passed: number, chromeStatus: string | null, pending = 0) => ({
  numPassedTests: passed,
  numPendingTests: pending,
  numTodoTests: 0,
  numFailedTests: 0,
  testResults: [
    {
      name: '/tmp/w/tests/inny.test.ts',
      assertionResults: [{ title: CHROME_TEST_TITLE, status: 'passed' }],
    },
    {
      name: `/tmp/w/${CHROME_TEST_FILE}`,
      assertionResults: [
        { title: 'inny test', status: 'passed' },
        ...(chromeStatus === null ? [] : [{ title: CHROME_TEST_TITLE, status: chromeStatus }]),
      ],
    },
  ],
});

describe('vitestProg: prog liczby zaliczonych testow', () => {
  it('zaliczonych == prog: zielono', () => {
    expect(ocenRaport(raport(100, 'skipped', 1), { prog: 100, chromeJest: false }).ok).toBe(true);
  });
  it('zaliczonych < prog o jeden: czerwono z komunikatem PROG TESTOW', () => {
    const w = ocenRaport(raport(99, 'skipped', 1), { prog: 100, chromeJest: false });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/PROG TESTOW: zaliczonych 99 < prog 100/);
  });
  it('prog nie jest liczba (NaN, ujemny, ulamek): czerwono', () => {
    for (const prog of [NaN, -1, 1.5]) {
      expect(ocenRaport(raport(100, 'skipped', 1), { prog, chromeJest: false }).ok).toBe(false);
    }
  });
  it('raport bez numPassedTests: czerwono', () => {
    const r = { ...raport(1, 'skipped'), numPassedTests: undefined };
    expect(ocenRaport(r, { prog: 0, chromeJest: false }).ok).toBe(false);
  });
  it('pierwsza linia to sumy z progiem', () => {
    expect(ocenRaport(raport(7, 'skipped', 1), { prog: 5, chromeJest: false }).linie[0]).toBe(
      'prog testow: passed=7 skipped=1 todo=0 failed=0 prog=5 chrome=brak',
    );
  });
});

describe('vitestProg: test prawdziwego Chrome', () => {
  it('bez Chrome i skipped: zielono', () => {
    expect(ocenRaport(raport(10, 'skipped', 1), { prog: 0, chromeJest: false }).ok).toBe(true);
  });
  it('bez Chrome i passed (cichy skip wrocil): czerwono', () => {
    const w = ocenRaport(raport(10, 'passed'), { prog: 0, chromeJest: false });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/CICHY SKIP/);
  });
  it('Chrome jest i passed: zielono (noga pozytywna bez zmian)', () => {
    expect(ocenRaport(raport(10, 'passed'), { prog: 0, chromeJest: true }).ok).toBe(true);
  });
  it('brak testu Chrome w raporcie (zmieniona nazwa/plik): czerwono', () => {
    const w = ocenRaport(raport(10, null), { prog: 0, chromeJest: false });
    expect(w.ok).toBe(false);
    expect(w.linie.join('\n')).toMatch(/brak testu Chrome/);
  });
  it('chromeTestStatus czyta tylko plik prodSafe (ten sam tytul w innym pliku sie nie liczy)', () => {
    expect(chromeTestStatus(raport(1, 'skipped'))).toBe('skipped');
    expect(chromeTestStatus(raport(1, null))).toBeNull();
    expect(chromeTestStatus({})).toBeNull();
  });
});
