// MIX-2418: straz listy pelnej kontroli (.agentic/testy-zawsze). Pelna kontrola czyta liste z COMMITA i ten test
// biegnie w jej linii vitest na tej samej migawce, wiec commit, ktory wycina seo-gate z linii build albo regule
// vitest-prog z linii vitest, daje czerwona pelna kontrole.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LISTA = path.resolve(__dirname, '../../.agentic/testy-zawsze');
// MIX-3834: kazde polecenie listy ma znacznik kroku tylko na serwerze (chmura nie zainstaluje prywatnej paczki
// asystent-rdzen). Jedyna postac: ZNACZNIK na poczatku linii, raz. Usunac razem ze znacznikami po MIX-3801.
const ZNACZNIK = 'tylko-serwer: ';
const bezZnacznika = (l: string) => (l.startsWith(ZNACZNIK) ? l.slice(ZNACZNIK.length) : l);
// znacznik (takze w zlej postaci) na poczatku komentarza
const ZNACZNIK_W_KOMENTARZU = /^#[#\s]*tylko.{0,3}serwer/i;
const linie = fs
  .readFileSync(LISTA, 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l !== '' && !l.startsWith('#'))
  .map(bezZnacznika);

const SEO_GATE = 'node scripts/seo-gate.js dist > "$TMPDIR/seo-gate.out"';
const SEO_GREP = 'grep -qE "seo-gate: [1-9][0-9]* stron" "$TMPDIR/seo-gate.out"';

describe('lista pelnej kontroli (.agentic/testy-zawsze)', () => {
  it('ma 4 linie polecen (lint, tsc, vitest, build)', () => {
    expect(linie).toHaveLength(4);
  });

  it('linia build: seo-gate po krokach apply, potem grep jego efektu, potem size-limit', () => {
    const build = linie.filter((l) => l.includes('npx vite build'));
    expect(build).toHaveLength(1);
    const b = build[0]!;
    const poz = (s: string) => b.indexOf(s);
    expect(poz(': > "$TMPDIR/seo-gate.out"')).toBeGreaterThan(-1);
    expect(poz(': > "$TMPDIR/seo-gate.out"')).toBeLessThan(poz('npx vite build'));
    expect(poz('node scripts/apply-artykuly-sprzedaz-build.mjs')).toBeGreaterThan(
      poz('npx vite build'),
    );
    expect(poz(SEO_GATE)).toBeGreaterThan(poz('node scripts/apply-artykuly-sprzedaz-build.mjs'));
    expect(poz(SEO_GREP)).toBeGreaterThan(poz(SEO_GATE));
    expect(poz('npx size-limit')).toBeGreaterThan(poz(SEO_GREP));
  });

  it('linia vitest: konczy sie regula vitest-prog z liczbowym progiem', () => {
    const vitest = linie.filter((l) => l.includes('npx vitest run'));
    expect(vitest).toHaveLength(1);
    expect(vitest[0]).toMatch(/--reporter=json --outputFile\.json="\$TMPDIR\/vitest\.json"/);
    expect(vitest[0]).toMatch(/&& node scripts\/vitest-prog\.mjs "\$TMPDIR\/vitest\.json" [0-9]+$/);
  });

  it('zadna linia nie udaje braku Chrome ani nie gasi bledu', () => {
    for (const l of linie) {
      expect(l).not.toMatch(/PUPPETEER_EXECUTABLE_PATH/);
      expect(l).not.toMatch(/\|\|\s*(true|:)/);
      expect(l).not.toMatch(/;\s*(true|:)\s*$/);
    }
  });
});

// MIX-2440 (uwaga 1 werdyktu MIX-2418): allowlista CALYCH linii polecen listy. Kazda linia polecenia musi byc
// identyczna z wpisem ponizej, w tej samej kolejnosci; linia dodana, usunieta, zmieniona (takze zakomentowana) albo
// przestawiona = czerwono z numerem linii pliku. Zmiana listy wymaga wiec zmiany tej allowlisty w tym samym commicie.
// Komentarze listy sa wolne (pelna-kontrola.py ich nie uruchamia), ale plik musi byc czystym ASCII bez znakow
// sterujacych poza \n: read_list() w pelna-kontrola.py czyta plik w trybie tekstowym (uniwersalne konce linii: \r tez
// konczy linie) i tnie str.strip(), wiec \r albo znak Unicode w komentarzu moglby ukryc dodatkowe polecenie, ktorego
// ten test (podzial po \n) by nie widzial. Przy samym ASCII bez sterujacych oba podzialy daja te same linie.
const DOZWOLONE: readonly string[] = [
  String.raw`W="$TMPDIR/w"; cp -a . "$W" && cd "$W" && PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error --cache "$TMPDIR/npm" && npm run lint`,
  String.raw`W="$TMPDIR/w"; cp -a . "$W" && cd "$W" && PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error --cache "$TMPDIR/npm" && npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p functions/tsconfig.json`,
  String.raw`W="$TMPDIR/w"; cp -a . "$W" && git -C "$W" init -q && git -C "$W" add -A && git -C "$W" -c user.name=pk -c user.email=pk@noreply.invalid commit -qm pk && cd "$W" && PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error --cache "$TMPDIR/npm" && npx vitest run --maxWorkers=2 --reporter=default --reporter=json --outputFile.json="$TMPDIR/vitest.json" && node scripts/vitest-prog.mjs "$TMPDIR/vitest.json" 7257`,
  String.raw`W="$TMPDIR/w"; cp -a . "$W" && cd "$W" && PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error --cache "$TMPDIR/npm" && export VITE_MM_CENNIK=1 VITE_MM_ARTYKULY_SPRZEDAZ=1 && : > "$TMPDIR/seo-gate.out" && npm run images && npx vite build && node scripts/apply-cennik-build.mjs && node scripts/apply-artykuly-sprzedaz-build.mjs && grep -qF '/cennik/): ' dist/llms.txt && ! grep -qE '^/cennik/?[[:space:]]' dist/_redirects && grep -qF '/ile-kosztuje-pozycjonowanie-strony/)' dist/llms.txt && node scripts/seo-gate.js dist > "$TMPDIR/seo-gate.out" && cat "$TMPDIR/seo-gate.out" && grep -qE "seo-gate: [1-9][0-9]* stron" "$TMPDIR/seo-gate.out" && npx size-limit`,
];

function sprawdzListe(tekst: string, dozwolone: readonly string[] = DOZWOLONE): string[] {
  const bledy: string[] = [];
  const surowe = tekst.split('\n');
  const polecenia: { nr: number; linia: string }[] = [];
  surowe.forEach((s, i) => {
    const nr = i + 1;
    for (const ch of s) {
      const kod = ch.codePointAt(0)!;
      if (kod < 0x20 || kod > 0x7e) {
        bledy.push(
          `linia ${nr}: znak spoza ASCII albo sterujacy U+${kod.toString(16).toUpperCase().padStart(4, '0')}`,
        );
        break;
      }
    }
    const l = s.trim();
    if (l !== '' && !l.startsWith('#')) polecenia.push({ nr, linia: l });
    if (ZNACZNIK_W_KOMENTARZU.test(l))
      bledy.push(`linia ${nr}: znacznik tylko-serwer w komentarzu`);
  });
  const n = Math.max(polecenia.length, dozwolone.length);
  for (let i = 0; i < n; i++) {
    const jest = polecenia[i];
    const ma = dozwolone[i];
    if (jest === undefined) {
      bledy.push(`brak polecenia nr ${i + 1} z allowlisty (usuniete albo zakomentowane): ${ma}`);
    } else if (ma === undefined) {
      bledy.push(`linia ${jest.nr}: polecenie spoza allowlisty (dodane): ${jest.linia}`);
    } else if (!jest.linia.startsWith(ZNACZNIK)) {
      bledy.push(
        `linia ${jest.nr}: polecenie nr ${i + 1} bez znacznika "${ZNACZNIK}" na poczatku: ${jest.linia}`,
      );
    } else if (jest.linia !== ZNACZNIK + ma) {
      bledy.push(`linia ${jest.nr}: polecenie nr ${i + 1} inne niz w allowliscie: ${jest.linia}`);
    }
  }
  return bledy;
}

// Wylaczenie testow w plikach strazy listy (ten plik, test Chrome, regula vitest-prog): wywolanie
// describe/it/test/suite/bench z modyfikatorem only/skip/todo/skipIf/runIf na poczatku instrukcji.
const WYLACZENIE =
  /(?:^|[;{}])\s*(?:describe|it|test|suite|bench)(?:\s*\.\s*\w+)*?\s*\.\s*(?:only|skip|todo|skipIf|runIf)\b/;
function wylaczeniaTestow(zrodlo: string): string[] {
  const wynik: string[] = [];
  zrodlo.split('\n').forEach((l, i) => {
    if (WYLACZENIE.test(l)) wynik.push(`linia ${i + 1}: wylaczenie testu: ${l.trim()}`);
  });
  return wynik;
}

const PLIKI_STRAZY = [
  'tests/scripts/testyZawsze.test.ts',
  'tests/scripts/prodSafe.test.ts',
  'tests/scripts/vitestProg.test.ts',
];
const KORZEN = path.resolve(__dirname, '../..');
const TEKST = fs.readFileSync(LISTA, 'utf8');
const K = '.'; // sklejane fragmenty: ten plik nie moze zawierac formy, ktora sam wykrywa

// numer linii pliku z n-tym (od 0) poleceniem
const nrPolecenia = (tekst: string, n: number): number => {
  let k = -1;
  const ls = tekst.split('\n');
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!.trim();
    if (l !== '' && !l.startsWith('#') && ++k === n) return i + 1;
  }
  throw new Error(`brak polecenia ${n}`);
};
const idx = (fragment: string): number => {
  const i = DOZWOLONE.findIndex((l) => l.includes(fragment));
  if (i < 0) throw new Error(`brak ${fragment}`);
  return i;
};
const L_VITEST = idx('npx vitest run');
const L_BUILD = idx('npx vite build');
// podmiana calej n-tej linii polecenia (razem ze znacznikiem) w prawdziwym tekscie listy
const zmienLinie = (n: number, f: (l: string) => string): string => {
  const nr = nrPolecenia(TEKST, n);
  return TEKST.split('\n')
    .map((l, i) => (i + 1 === nr ? f(l) : l))
    .join('\n');
};
// podmiana samego polecenia za znacznikiem; znacznik zostaje
const zmienPolecenie = (n: number, f: (l: string) => string): string =>
  zmienLinie(n, (l) => ZNACZNIK + f(bezZnacznika(l)));
const zamien = (l: string, z: string, na: string): string => {
  if (!l.includes(z)) throw new Error(`mutant nie trafil: ${z}`);
  return l.replace(z, na);
};
const czerwonoZLinia = (tekst: string, nr: number) => {
  const b = sprawdzListe(tekst);
  expect(b.length).toBeGreaterThan(0);
  expect(b.some((x) => x.startsWith(`linia ${nr}:`))).toBe(true);
};

describe('MIX-2440: lista pelnej kontroli jako allowlista calych linii', () => {
  it('noga ujemna: obecna lista = zielono (0 bledow), 4 polecenia', () => {
    expect(DOZWOLONE).toHaveLength(4);
    expect(sprawdzListe(TEKST)).toEqual([]);
  });

  it('noga ujemna: zmiana samego komentarza (ASCII) = zielono', () => {
    expect(sprawdzListe(TEKST.replace('# MIX-2387', '# zmieniony komentarz MIX-2387'))).toEqual([]);
  });

  const ataki: [string, number, (l: string) => string][] = [
    [
      'PUPPETEER_CACHE_DIR= ukrywa Chrome',
      L_VITEST,
      (l) => `export PUPPETEER_CACHE_DIR=/nie-ma; ${l}`,
    ],
    [
      'PUPPETEER_CACHE_DIR= w srodku linii',
      L_VITEST,
      (l) => zamien(l, '&& npx vitest run', '&& PUPPETEER_CACHE_DIR=/x npx vitest run'),
    ],
    ['HOME= ukrywa Chrome', L_VITEST, (l) => `export HOME="$TMPDIR"; ${l}`],
    ['|| exit 0 na koncu linii build', L_BUILD, (l) => `${l} || exit 0`],
    ['|| true na koncu linii vitest', L_VITEST, (l) => `${l} || true`],
    [
      '|| echo seo-gate: 1 stron podrabia efekt seo-gate',
      L_BUILD,
      (l) =>
        zamien(
          l,
          '> "$TMPDIR/seo-gate.out" &&',
          '> "$TMPDIR/seo-gate.out" || echo "seo-gate: 1 stron" > "$TMPDIR/seo-gate.out" ;',
        ),
    ],
    ['; exit 0 na koncu linii build', L_BUILD, (l) => `${l}; exit 0`],
    ['prog vitest-prog = 0', L_VITEST, (l) => l.replace(/[0-9]+$/, '0')],
    [
      'prog vitest-prog obnizony o 1',
      L_VITEST,
      (l) => l.replace(/[0-9]+$/, (m) => String(Number(m) - 1)),
    ],
    [
      '--exclude testu listy',
      L_VITEST,
      (l) =>
        zamien(l, 'npx vitest run ', 'npx vitest run --exclude tests/scripts/testyZawsze.test.ts '),
    ],
    [
      '--exclude testu Chrome',
      L_VITEST,
      (l) =>
        zamien(l, 'npx vitest run ', 'npx vitest run --exclude tests/scripts/prodSafe.test.ts '),
    ],
    [
      '--passWithNoTests',
      L_VITEST,
      (l) => zamien(l, 'npx vitest run ', 'npx vitest run --passWithNoTests '),
    ],
    [
      '--maxWorkers podniesiony ponad limit',
      L_VITEST,
      (l) => zamien(l, '--maxWorkers=2', '--maxWorkers=8'),
    ],
  ];
  it.each(ataki)('atak: %s = czerwono z numerem linii', (_n, n, f) => {
    czerwonoZLinia(zmienPolecenie(n, f), nrPolecenia(TEKST, n));
  });

  it('atak: krok zakomentowany # = czerwono (brak polecenia z allowlisty)', () => {
    const t = zmienLinie(L_BUILD, (l) => `# ${l}`);
    const b = sprawdzListe(t);
    expect(b.some((x) => x.startsWith(`brak polecenia nr ${DOZWOLONE.length}`))).toBe(true);
  });

  it('atak: krok usuniety = czerwono', () => {
    const nr = nrPolecenia(TEKST, L_VITEST);
    const t = TEKST.split('\n')
      .filter((_l, i) => i + 1 !== nr)
      .join('\n');
    expect(sprawdzListe(t).length).toBeGreaterThan(0);
  });

  it('atak: dodana linia polecenia = czerwono z jej numerem', () => {
    const t = `${TEKST}export HOME=/tmp\n`;
    czerwonoZLinia(t, t.split('\n').length - 1);
  });

  it('atak: zmieniona kolejnosc polecen = czerwono', () => {
    const a = nrPolecenia(TEKST, 0);
    const b = nrPolecenia(TEKST, 1);
    const ls = TEKST.split('\n');
    [ls[a - 1], ls[b - 1]] = [ls[b - 1]!, ls[a - 1]!];
    czerwonoZLinia(ls.join('\n'), a);
  });

  it('atak: \\r w komentarzu (ukryte polecenie dla read_list) = czerwono z numerem linii', () => {
    const t = TEKST.replace('# MIX-2387', '# x\rexport HOME=/tmp #');
    czerwonoZLinia(t, 1);
  });

  it('atak: znak Unicode (U+2028, NBSP) albo tab w linii = czerwono', () => {
    czerwonoZLinia(TEKST.replace('# MIX-2387', '# x\u2028MIX-2387'), 1);
    czerwonoZLinia(
      zmienLinie(L_VITEST, (l) => `\u00a0${l}`),
      nrPolecenia(TEKST, L_VITEST),
    );
    czerwonoZLinia(
      zmienPolecenie(L_VITEST, (l) => `${l}\t`),
      nrPolecenia(TEKST, L_VITEST),
    );
  });

  it('allowlista to dokladnie linie polecen, ktore uruchomi read_list (ASCII, bez \\r)', () => {
    const pk = TEKST.split(/\r\n|\r|\n/)
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#'));
    expect(pk).toEqual(DOZWOLONE.map((l) => ZNACZNIK + l));
  });
});

describe('MIX-3834: znacznik tylko-serwer na kazdym z 4 polecen', () => {
  const numery = DOZWOLONE.map((_l, i) => i);

  it('noga ujemna: kazda linia polecenia zaczyna sie od znacznika, dokladnie raz', () => {
    const surowe = TEKST.split('\n').filter((l) => l !== '' && !l.startsWith('#'));
    expect(surowe).toHaveLength(4);
    for (const l of surowe) {
      expect(l.startsWith(ZNACZNIK)).toBe(true);
      expect(l.split('tylko-serwer')).toHaveLength(2);
    }
  });

  const BEZ = 'bez znacznika "tylko-serwer: " na poczatku';
  const INNE = 'inne niz w allowliscie';
  const formy: [string, string, (c: string) => string][] = [
    ['brak znacznika', BEZ, (c) => c],
    ['bez spacji', BEZ, (c) => `tylko-serwer:${c}`],
    ['dwie spacje', INNE, (c) => `tylko-serwer:  ${c}`],
    ['wielkie litery', BEZ, (c) => `TYLKO-SERWER: ${c}`],
    ['wielka pierwsza litera', BEZ, (c) => `Tylko-serwer: ${c}`],
    ['podkreslenie zamiast lacznika', BEZ, (c) => `tylko_serwer: ${c}`],
    ['spacja przed dwukropkiem', BEZ, (c) => `tylko-serwer : ${c}`],
    ['znacznik dwa razy', INNE, (c) => `tylko-serwer: tylko-serwer: ${c}`],
    ['znacznik po poleceniu', BEZ, (c) => `${c} tylko-serwer: `],
    ['polecenie przed znacznikiem', BEZ, (c) => `true; tylko-serwer: ${c}`],
    ['inne polecenie za znacznikiem', INNE, () => 'tylko-serwer: true'],
  ];
  it.each(formy)('atak: %s, w kazdej z 4 linii = czerwono z trescia', (_n, tresc, f) => {
    for (const n of numery) {
      const t = zmienLinie(n, (l) => f(bezZnacznika(l)));
      const nr = nrPolecenia(TEKST, n);
      const b = sprawdzListe(t);
      expect(b).toHaveLength(1);
      expect(b[0]).toContain(`linia ${nr}: polecenie nr ${n + 1} `);
      expect(b[0]).toContain(tresc);
    }
  });

  const komentarze = [
    '# tylko-serwer: true',
    '#tylko-serwer:true',
    '## Tylko-Serwer: true',
    '  # tylko serwer: true',
  ];
  it.each(komentarze)('atak: znacznik na komentarzu "%s" = czerwono z trescia', (k) => {
    const t = `${TEKST}${k}\n`;
    expect(sprawdzListe(t)).toEqual([
      `linia ${t.split('\n').length - 1}: znacznik tylko-serwer w komentarzu`,
    ]);
  });

  it('atak: oznaczone polecenie zakomentowane = czerwono (komentarz i brak polecenia)', () => {
    const t = zmienLinie(L_BUILD, (l) => `# ${l}`);
    const b = sprawdzListe(t);
    expect(b).toHaveLength(2);
    expect(b[0]).toBe(`linia ${nrPolecenia(TEKST, L_BUILD)}: znacznik tylko-serwer w komentarzu`);
    expect(b[1]).toContain(`brak polecenia nr ${DOZWOLONE.length} z allowlisty`);
  });
});

describe('MIX-2440: pliki strazy listy bez only/skip/todo', () => {
  it.each(PLIKI_STRAZY)('noga ujemna: %s nie wylacza testow', (p) => {
    expect(wylaczeniaTestow(fs.readFileSync(path.join(KORZEN, p), 'utf8'))).toEqual([]);
  });

  const formy = [
    `describe${K}skip('x', () => {`,
    `  describe${K}only('x', () => {`,
    `  it${K}only('x', () => {`,
    `  it${K}skip('x', async (ctx) => {`,
    `  test${K}todo('x');`,
    `  it${K}skipIf(true)('x', () => {`,
    `  it${K}runIf(false)('x', () => {`,
    `  it${K}skip${K}each([1])('x', () => {`,
    `  it${K}concurrent${K}only('x', () => {`,
    `});describe${K}skip('x', () => {`,
  ];
  it.each(PLIKI_STRAZY)('atak: forma wylaczenia wstawiona do %s = czerwono z linia', (p) => {
    const zrodlo = fs.readFileSync(path.join(KORZEN, p), 'utf8');
    for (const f of formy) {
      const t = `${zrodlo}\n${f}\n`;
      const w = wylaczeniaTestow(t);
      expect(w).toHaveLength(1);
      expect(w[0]).toContain(`linia ${t.split('\n').length - 1}:`);
    }
  });

  it('tytul testu ze slowem skip w napisie nie jest wylaczeniem', () => {
    expect(wylaczeniaTestow(`  it('Chrome jest (it${K}skip): czerwono', () => {`)).toEqual([]);
  });
});
