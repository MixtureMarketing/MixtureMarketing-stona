// MIX-2404: ocena raportu JSON vitest w linii vitest pelnej kontroli (.agentic/testy-zawsze).
// Reguly, wszystkie fail-closed:
//   1. prog: liczba ZALICZONYCH testow (numPassedTests) >= prog z listy; cichy ubytek testow = czerwono.
//   2. test prawdziwego Chrome (tests/scripts/prodSafe.test.ts): bez Chrome ma byc POMINIETY, nie zaliczony.
//      Zaliczony bez Chrome = cichy skip wrocil (console.warn + return) = czerwono. Brak testu w raporcie = czerwono.
//   3. (MIX-2418) Chrome JEST: test Chrome ma byc ZALICZONY (it.skip / skipIf / todo przy obecnym Chrome = czerwono).
//   4. (MIX-2418) pominiete testy (skipped + todo) w calym zestawie: 0, gdy Chrome jest; najwyzej 1 (test Chrome),
//      gdy Chrome nie ma.
//   5. (MIX-2445) pliki testow strazy (WYMAGANE_PLIKI) musza byc w raporcie pod sciezka root/<plik>, ze statusem
//      pliku passed, z >= 1 testem zaliczonym i bez testu niezaliczonego (jedyny wyjatek: test Chrome, ktorego status
//      ocenia regula 2/3). Brak pliku (exclude w configu, --exclude, zmiana nazwy), skip/todo, 0 testow, blad = czerwono.
//   6. (MIX-2453) kazdy wymagany plik ma MINIMUM zaliczonych testow (MIN_TESTOW, obok allowlisty; test Chrome
//      nie liczy sie do minimum pliku Chrome). Mniej = czerwono z nazwa pliku i obiema liczbami. Plik z allowlisty
//      bez minimum w tabeli = czerwono (fail-closed). Lapie plik straznika okrojony do 1 trywialnego testu,
//      skasowana polowe testow i testy zamienione na it.todo.
//   7. (MIX-2727, uwaga 3 werdyktu MIX-2453) bez cichego zapasu: wiecej niz minimum + ZAPAS_MINIMUM zaliczonych
//      testow w pliku = czerwono z linia "podnies minimum". Dopisane testy straznika trzeba przypiac w tabeli,
//      inaczej powstaje zapas, ktory pozwala je potem po cichu skasowac.
// Czyste funkcje; CLI: scripts/vitest-prog.mjs. Testy: tests/scripts/vitestProg.test.ts.

/** Tytul testu prawdziwego Chrome (pelna nazwa = opis describe + tytul it). */
export const CHROME_TEST_TITLE =
  'blokuje /cdn-cgi/zaraz/* na tym samym hoście, przepuszcza /cdn-cgi/image i API';
export const CHROME_TEST_FILE = 'tests/scripts/prodSafe.test.ts';
/** MIX-2834 (U4 z MIX-2831): e2e narzędzia pomiaru prod-safe (prawdziwy Chrome); pominięcie = czerwono z nazwą. */
export const E2E_PROBE_FILE = 'tests/scripts/probeMix2831.e2e.test.ts';

/** MIX-2445: pliki testow strazy, ktore musza byc URUCHOMIONE i ZALICZONE w linii vitest pelnej kontroli. */
export const WYMAGANE_PLIKI = Object.freeze([
  'tests/scripts/testyZawsze.test.ts',
  'tests/scripts/vitestProg.test.ts',
  CHROME_TEST_FILE,
  E2E_PROBE_FILE,
]);

/**
 * MIX-2453: minimalna liczba ZALICZONYCH testow w kazdym wymaganym pliku (bez testu Chrome w pliku Chrome).
 * Liczby = zmierzona liczba testow pliku (marginesu 0). Dopisujesz testy w pliku straznika = podnies liczbe tutaj;
 * zmniejszenie liczby to swiadoma decyzja w osobnej karcie (test w vitestProg.test.ts pilnuje tych wartosci).
 */
export const MIN_TESTOW = Object.freeze({
  'tests/scripts/testyZawsze.test.ts': 33,
  'tests/scripts/vitestProg.test.ts': 51,
  [CHROME_TEST_FILE]: 87,
  [E2E_PROBE_FILE]: 1,
});

/** MIX-2727: najwiekszy dozwolony nadmiar zaliczonych testow ponad minimum pliku (wiecej = "podnies minimum"). */
export const ZAPAS_MINIMUM = 5;

/**
 * Bledy wymaganych plikow (pusta lista = dobrze). root: katalog, z ktorego biegl vitest (sciezki w raporcie sa
 * bezwzgledne: root/<plik>); bez root = blad (nie zgadujemy po koncowce, kopia pliku w innym katalogu sie nie liczy).
 * minima: tabela minimow (MIX-2453); CLI i ocenRaport zawsze uzywaja MIN_TESTOW, parametr tylko dla testu fail-closed.
 * @param {any} report
 * @param {string | undefined} root
 * @param {Readonly<Record<string, number>>} [minima]
 */
export function bledyWymaganychPlikow(report, root, minima = MIN_TESTOW) {
  const r = String(root ?? '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  if (!r) return ['BLAD: brak katalogu root biegu vitest, nie sprawdze wymaganych plikow testow'];
  const pliki = new Map();
  for (const file of report?.testResults ?? []) {
    const name = String(file?.name ?? '').replace(/\\/g, '/');
    if (name.startsWith(`${r}/`)) pliki.set(name.slice(r.length + 1), file);
  }
  const bledy = [];
  for (const wym of WYMAGANE_PLIKI) {
    const file = pliki.get(wym);
    if (!file) {
      bledy.push(`WYMAGANY PLIK: ${wym} nie byl uruchomiony (brak w raporcie vitest)`);
      continue;
    }
    if (file.status !== 'passed') {
      bledy.push(`WYMAGANY PLIK: ${wym} ma status ${file.status} (ma byc passed)`);
    }
    const testy = Array.isArray(file.assertionResults) ? file.assertionResults : [];
    const zaliczone = testy.filter((a) => a?.status === 'passed').length;
    if (zaliczone === 0)
      bledy.push(`WYMAGANY PLIK: ${wym} ma 0 zaliczonych testow (z ${testy.length})`);
    const min = Object.prototype.hasOwnProperty.call(minima, wym) ? minima[wym] : undefined;
    const doMinimum = testy.filter(
      (a) =>
        a?.status === 'passed' && !(wym === CHROME_TEST_FILE && a?.title === CHROME_TEST_TITLE),
    ).length;
    if (!Number.isInteger(min) || min < 1) {
      bledy.push(`WYMAGANY PLIK: ${wym} nie ma minimum testow w MIN_TESTOW (fail-closed)`);
    } else if (doMinimum < min) {
      bledy.push(`MINIMUM TESTOW: ${wym} ma ${doMinimum} zaliczonych testow < minimum ${min}`);
    } else if (doMinimum > min + ZAPAS_MINIMUM) {
      bledy.push(
        `MINIMUM TESTOW: ${wym} ma ${doMinimum} zaliczonych testow > minimum ${min} + ${ZAPAS_MINIMUM}: podnies minimum w MIN_TESTOW do ${doMinimum}`,
      );
    }
    for (const a of testy) {
      if (a?.status === 'passed') continue;
      if (wym === CHROME_TEST_FILE && a?.title === CHROME_TEST_TITLE) continue; // regula 2/3
      bledy.push(
        `WYMAGANY PLIK: ${wym}: test "${a?.title}" ma status ${a?.status} (ma byc passed)`,
      );
    }
  }
  return bledy;
}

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
 * puppeteera istnieje na maszynie biegu. root: katalog biegu vitest (MIX-2445, regula 5; brak = czerwono).
 * Zwraca { ok, linie } (linie do wypisania, pierwsza = sumy).
 * @param {any} report
 * @param {{ prog: number, chromeJest: boolean, root?: string }} opcje
 */
export function ocenRaport(report, { prog, chromeJest, root }) {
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
    linie.push(
      'CICHY SKIP: test prawdziwego Chrome zaliczony, choc Chrome nie ma (ma byc skipped)',
    );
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
  const bledy = bledyWymaganychPlikow(report, root);
  if (bledy.length > 0) {
    linie.push(...bledy);
    ok = false;
  } else {
    linie.push(`wymagane pliki testow: ${WYMAGANE_PLIKI.length} uruchomione i zaliczone`);
  }
  return { ok, linie };
}
