// MIX-2404: ocena raportu JSON vitest w linii vitest pelnej kontroli (.agentic/testy-zawsze).
// Reguly, wszystkie fail-closed:
//   1. prog: liczba ZALICZONYCH testow (numPassedTests) >= prog z listy; cichy ubytek testow = czerwono.
//   2. test prawdziwego Chrome (tests/scripts/prodSafe.test.ts): bez Chrome ma byc POMINIETY, nie zaliczony.
//      Zaliczony bez Chrome = cichy skip wrocil (console.warn + return) = czerwono. Brak testu w raporcie = czerwono.
//   3. (MIX-2418) Chrome JEST: test Chrome ma byc ZALICZONY (it.skip / skipIf / todo przy obecnym Chrome = czerwono).
//   4. (MIX-2418) pominiete testy (skipped + todo) w calym zestawie: 0, gdy Chrome jest; najwyzej 1 (test Chrome),
//      gdy Chrome nie ma.
// Czyste funkcje; CLI: scripts/vitest-prog.mjs. Testy: tests/scripts/vitestProg.test.ts.

/** Tytul testu prawdziwego Chrome (pelna nazwa = opis describe + tytul it). */
export const CHROME_TEST_TITLE =
  'blokuje /cdn-cgi/zaraz/* na tym samym hoście, przepuszcza /cdn-cgi/image i API';
export const CHROME_TEST_FILE = 'tests/scripts/prodSafe.test.ts';

/** Status testu prawdziwego Chrome z raportu JSON vitest albo null, gdy go nie ma. */
export function chromeTestStatus(report) {
  for (const file of report?.testResults ?? []) {
    const name = String(file?.name ?? '').replace(/\\/g, '/');
    if (!name.endsWith(CHROME_TEST_FILE)) continue;
    for (const a of file?.assertionResults ?? []) {
      if (a?.title === CHROME_TEST_TITLE) return String(a.status);
    }
  }
  return null;
}

/**
 * Ocena raportu. prog: liczba calkowita >= 0 (inna wartosc = blad). chromeJest: czy plik Chrome
 * puppeteera istnieje na maszynie biegu. Zwraca { ok, linie } (linie do wypisania, pierwsza = sumy).
 */
export function ocenRaport(report, { prog, chromeJest }) {
  const passed = report?.numPassedTests;
  const skipped = report?.numPendingTests;
  const linie = [
    `prog testow: passed=${passed} skipped=${skipped} todo=${report?.numTodoTests} failed=${report?.numFailedTests} prog=${prog} chrome=${chromeJest ? 'jest' : 'brak'}`,
  ];
  let ok = true;
  if (!Number.isInteger(prog) || prog < 0) {
    linie.push(`BLAD: prog ${prog} nie jest liczba calkowita >= 0`);
    ok = false;
  }
  if (!Number.isInteger(passed)) {
    linie.push('BLAD: raport vitest bez numPassedTests');
    ok = false;
  } else if (Number.isInteger(prog) && passed < prog) {
    linie.push(`PROG TESTOW: zaliczonych ${passed} < prog ${prog}`);
    ok = false;
  }
  const status = chromeTestStatus(report);
  if (status === null) {
    linie.push(`BLAD: brak testu Chrome "${CHROME_TEST_TITLE}" w ${CHROME_TEST_FILE}`);
    ok = false;
  } else if (!chromeJest && status === 'passed') {
    linie.push('CICHY SKIP: test prawdziwego Chrome zaliczony, choc Chrome nie ma (ma byc skipped)');
    ok = false;
  } else if (chromeJest && status !== 'passed') {
    linie.push(`CHROME JEST: test prawdziwego Chrome ma status ${status} (ma byc passed)`);
    ok = false;
  } else {
    linie.push(`test Chrome: ${status}`);
  }
  const pominiete = (Number(skipped) || 0) + (Number(report?.numTodoTests) || 0);
  const dozwolone = chromeJest ? 0 : 1;
  if (pominiete > dozwolone) {
    const ch = chromeJest ? 'jest' : 'brak';
    linie.push(`POMINIETE TESTY: skipped+todo=${pominiete} > ${dozwolone} (chrome=${ch})`);
    ok = false;
  }
  return { ok, linie };
}
