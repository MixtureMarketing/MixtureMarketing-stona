// Testy dopisane do gotowego strażnika szkiców (treść i ścieżka naraz, outDir wtyczki,
// formy ataku na ścieżkę, dowiązania). Znaki niewidoczne i nietypowe tylko jako ucieczki \uXXXX.
// Bez dyrektywy środowiska node: tests/setup.ts wymaga `window`, a esbuild nie startuje w jsdom,
// więc prawdziwy `build()` Vite idzie w osobnym procesie node.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { szkiceDistPlugin, usunSzkiceZDist, znajdzSzkice } from '../../scripts/lib/szkiceDist.mjs';

const ROOT = path.resolve(__dirname, '../..');
const FLAGA = 'VITE_MM_REALIZACJA_AIQP';
const FOTO = 'portfolio/ai-q-plast/terminal-928.webp';
const BAJTY = Buffer.from([0x52, 0x49, 0x46, 0x46]);
let tmp: string;
let dir: string;

const zapisz = (rel: string, tresc: string | Buffer = BAJTY, baza = dir) => {
  const p = path.join(baza, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, tresc);
};
const istnieje = (rel: string, baza = dir) => fs.existsSync(path.join(baza, rel));

// Proces node z katalogu repo; flaga tylko z argumentu. Wyjście dziecka idzie do plików, bez potoków.
const dziecko = (args: string[], flaga?: string) => {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' };
  delete env[FLAGA];
  if (flaga !== undefined) env[FLAGA] = flaga;
  const out = path.join(tmp, 'stdout.log');
  const err = path.join(tmp, 'stderr.log');
  const fdOut = fs.openSync(out, 'w');
  const fdErr = fs.openSync(err, 'w');
  const r = spawnSync(process.execPath, args, {
    cwd: ROOT,
    env,
    stdio: ['ignore', fdOut, fdErr],
  });
  fs.closeSync(fdOut);
  fs.closeSync(fdErr);
  return {
    rc: r.status,
    stdout: fs.readFileSync(out, 'utf8'),
    stderr: fs.readFileSync(err, 'utf8'),
  };
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-3549-'));
  dir = path.join(tmp, 'dist');
  zapisz('index.html', '<html><body>Mixture</body></html>');
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('binarny szkic i tekst z ucieczkami CSS w jednym dist', () => {
  const CSS = 'assets/styl.css';
  const obieDrogi = () => {
    zapisz(FOTO);
    zapisz(CSS, '.a::after{content:"\\51\\2d PLAST"}');
    zapisz('assets/app-1.js', 'console.log("ok")');
    zapisz('portfolio/inna/x.webp');
  };
  const straznik = (flaga?: string) =>
    dziecko(['scripts/check-szkice-dist.mjs', `--dist=${dir}`], flaga);

  it('znajdzSzkice zwraca dokładnie dwa wpisy z flagą', () => {
    obieDrogi();
    expect(znajdzSzkice(dir, {})).toEqual([
      { plik: CSS, flaga: FLAGA },
      { plik: FOTO, flaga: FLAGA },
    ]);
    expect(znajdzSzkice(dir, { [FLAGA]: '1' })).toEqual([]);
  });

  it('check-szkice-dist.mjs = rc 1, obie ścieżki i liczba 2', () => {
    obieDrogi();
    expect(straznik()).toEqual({
      rc: 1,
      stdout: '',
      stderr:
        `szkice: ${CSS}: tresc szkicu ${FLAGA} w dist\n` +
        `szkice: ${FOTO}: tresc szkicu ${FLAGA} w dist\n` +
        'szkice: BLAD: 2 trafien przy wylaczonym przelaczniku\n',
    });
  });

  it('check-szkice-dist.mjs z przełącznikiem "1" = rc 0', () => {
    obieDrogi();
    expect(straznik('1')).toEqual({
      rc: 0,
      stdout: 'szkice: dist bez tresci szkicow za wylaczonymi przelacznikami (0 trafien)\n',
      stderr: '',
    });
  });

  it('usunSzkiceZDist usuwa tylko binarny, tekst CSS nadal jest trafieniem', () => {
    obieDrogi();
    expect(usunSzkiceZDist(dir, {})).toEqual([FOTO]);
    expect(istnieje(FOTO)).toBe(false);
    expect(istnieje(CSS)).toBe(true);
    expect(istnieje('portfolio/inna/x.webp')).toBe(true);
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: CSS, flaga: FLAGA }]);
  });
});

describe('outDir wtyczki szkiceDistPlugin', () => {
  const uruchom = (root: string, outDir: string, env: Record<string, string> = {}) => {
    const w = szkiceDistPlugin(env);
    w.configResolved({ root, build: { outDir } });
    w.closeBundle();
  };

  it.each([
    ['względny od cfg.root, nazwa inna niż dist', () => 'wynik', 'projekt/wynik'],
    ['zagnieżdżony', () => 'build/out', 'projekt/build/out'],
    ['wychodzący z root', () => '../wyjscie', 'wyjscie'],
    ['bezwzględny', () => path.join(tmp, 'bezwzgledny'), 'bezwzgledny'],
  ])('outDir %s: szkic znika tylko z outDir', (_opis, outDir, gdzie) => {
    const root = path.join(tmp, 'projekt');
    const cel = path.join(tmp, gdzie);
    const publiczny = path.join(root, 'public');
    const staryDist = path.join(root, 'dist');
    for (const b of [cel, publiczny, staryDist]) zapisz(FOTO, BAJTY, b);
    zapisz('portfolio/inna/x.webp', BAJTY, cel);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    uruchom(root, outDir());
    expect(log.mock.calls).toEqual([[`szkice: usuniety z dist ${FOTO}`]]);
    expect(istnieje(FOTO, cel)).toBe(false);
    expect(istnieje('portfolio/inna/x.webp', cel)).toBe(true);
    expect(istnieje(FOTO, publiczny)).toBe(true);
    expect(istnieje(FOTO, staryDist)).toBe(true);
  });

  it('outDir z ai-q-plast we własnej ścieżce: czyste pliki zostają, szkic znika', () => {
    const cel = path.join(tmp, 'ai-q-plast', 'wynik');
    zapisz('index.html', 'ok', cel);
    zapisz('portfolio/inna/x.webp', BAJTY, cel);
    zapisz(FOTO, BAJTY, cel);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    uruchom(tmp, 'ai-q-plast/wynik');
    expect(log.mock.calls).toEqual([[`szkice: usuniety z dist ${FOTO}`]]);
    expect(istnieje('index.html', cel)).toBe(true);
    expect(istnieje('portfolio/inna/x.webp', cel)).toBe(true);
    expect(istnieje(FOTO, cel)).toBe(false);
  });

  it('nieistniejący outDir = wyjątek ENOENT, nic nie wypisane', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => uruchom(tmp, 'nie-ma')).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    expect(log.mock.calls).toEqual([]);
  });

  describe('prawdziwy Vite build', () => {
    const SKRYPT = `
      import { build } from 'vite';
      import { szkiceDistPlugin } from './scripts/lib/szkiceDist.mjs';
      await build({
        root: process.argv[1],
        configFile: false,
        logLevel: 'silent',
        build: { outDir: 'wynik' },
        plugins: [szkiceDistPlugin(process.env)],
      });
    `;
    const zbuduj = (flaga?: string) => {
      const root = path.join(tmp, 'mini');
      zapisz('index.html', '<!doctype html><html><body>Mini</body></html>', root);
      zapisz(`public/${FOTO}`, BAJTY, root);
      zapisz('public/portfolio/inna/x.webp', BAJTY, root);
      return { root, wynik: dziecko(['--input-type=module', '-e', SKRYPT, root], flaga) };
    };

    it('w wyniku nie ma szkicu, public/ nietknięte', () => {
      const { root, wynik } = zbuduj();
      expect(wynik).toEqual({ rc: 0, stdout: `szkice: usuniety z dist ${FOTO}\n`, stderr: '' });
      expect(istnieje(`wynik/${FOTO}`, root)).toBe(false);
      expect(istnieje('wynik/portfolio/ai-q-plast', root)).toBe(false);
      expect(istnieje('wynik/portfolio/inna/x.webp', root)).toBe(true);
      expect(istnieje('wynik/index.html', root)).toBe(true);
      expect(istnieje(`public/${FOTO}`, root)).toBe(true);
      expect(istnieje('public/portfolio/inna/x.webp', root)).toBe(true);
    }, 30_000);

    it('z przełącznikiem "1" szkic zostaje w wyniku', () => {
      const { root, wynik } = zbuduj('1');
      expect(wynik).toEqual({ rc: 0, stdout: '', stderr: '' });
      expect(fs.readFileSync(path.join(root, 'wynik', FOTO))).toEqual(BAJTY);
      expect(istnieje('wynik/portfolio/inna/x.webp', root)).toBe(true);
    }, 30_000);
  });
});

describe('formy ataku na ścieżkę', () => {
  it.each([
    [
      'cała nazwa katalogu pełnej szerokości',
      'portfolio/\uFF41\uFF49\uFF0D\uFF51\uFF0D\uFF50\uFF4C\uFF41\uFF53\uFF54/x.webp',
    ],
    [
      'nazwa pliku pełnej szerokości',
      'portfolio/inna/\uFF21\uFF29\uFF0D\uFF31\uFF0D\uFF30\uFF2C\uFF21\uFF33\uFF34.webp',
    ],
    ['łącznik %2d małą literą', 'portfolio/ai-q%2dplast/x.webp'],
    ['łącznik podwójnie zakodowany %252D', 'portfolio/ai-q%252Dplast/x.webp'],
    ['litera q zakodowana %71', 'portfolio/ai-%71-plast/x.webp'],
    ['wielkie litery', 'portfolio/AI-Q-PLAST/X.WEBP'],
    ['U+00AD w środku słowa', 'portfolio/ai-q-pl\u00ADast/x.webp'],
    ['U+200B w środku słowa', 'portfolio/ai-q-pl\u200Bast/x.webp'],
    ['nazwa rozbita na dwa katalogi', 'portfolio/ai-q/plast/x.webp'],
    ['nazwa tylko w pliku w korzeniu dist', 'ai-q-plast-928.webp'],
    ['trzy separatory w "proto---plast"', 'portfolio/proto---plast/x.webp'],
    ['trzy separatory w "repo---mix-1275"', 'portfolio/repo---mix-1275/x.webp'],
    ['trzy separatory w "repo-mix---1275"', 'portfolio/repo-mix---1275/x.webp'],
  ])('%s = trafienie i usunięcie', (_opis, rel) => {
    zapisz(rel);
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: rel, flaga: FLAGA }]);
    expect(usunSzkiceZDist(dir, {})).toEqual([rel]);
    expect(istnieje(rel)).toBe(false);
    expect(fs.readdirSync(dir)).toEqual(['index.html']);
  });

  it('bliźniaki faq-plastik i protoplasta: bez trafienia i bez usunięcia', () => {
    const blizniaki = ['portfolio/faq-plastik/x.webp', 'portfolio/protoplasta/x.webp'];
    for (const rel of [...blizniaki, FOTO]) zapisz(rel);
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: FOTO, flaga: FLAGA }]);
    expect(usunSzkiceZDist(dir, {})).toEqual([FOTO]);
    for (const rel of blizniaki) expect(istnieje(rel)).toBe(true);
    expect(znajdzSzkice(dir, {})).toEqual([]);
  });

  it('sprzątanie zostawia katalog z czystym plikiem razem z tym plikiem', () => {
    zapisz('portfolio/galeria/ai-q-plast.webp');
    zapisz('portfolio/galeria/czysty.webp');
    expect(usunSzkiceZDist(dir, {})).toEqual(['portfolio/galeria/ai-q-plast.webp']);
    expect(fs.readdirSync(path.join(dir, 'portfolio/galeria'))).toEqual(['czysty.webp']);
  });
});

describe('dowiązania', () => {
  let zew: string;
  const dowiaz = (cel: string, rel: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.symlinkSync(cel, path.join(dir, rel));
  };
  const jestDowiazaniem = (rel: string) => fs.lstatSync(path.join(dir, rel)).isSymbolicLink();
  beforeEach(() => {
    zew = path.join(tmp, 'poza-dist');
    fs.mkdirSync(zew);
  });

  it('dowiązanie o nazwie szkicu do katalogu: plik usunięty, dowiązanie i katalog zostają', () => {
    zapisz('t.webp', BAJTY, zew);
    dowiaz(zew, 'portfolio/ai-q-plast');
    const rel = 'portfolio/ai-q-plast/t.webp';
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: rel, flaga: FLAGA }]);
    expect(usunSzkiceZDist(dir, {})).toEqual([rel]);
    expect(istnieje('t.webp', zew)).toBe(false);
    expect(jestDowiazaniem('portfolio/ai-q-plast')).toBe(true);
    expect(fs.statSync(zew).isDirectory()).toBe(true);
  });

  it('dowiązanie o nazwie szkicu do pliku: usuwane dowiązanie, plik docelowy zostaje', () => {
    zapisz('neutralny.webp', BAJTY, zew);
    const rel = 'portfolio/ai-q-plast.webp';
    dowiaz(path.join(zew, 'neutralny.webp'), rel);
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: rel, flaga: FLAGA }]);
    expect(usunSzkiceZDist(dir, {})).toEqual([rel]);
    expect(fs.readdirSync(dir)).toEqual(['index.html']);
    expect(fs.readFileSync(path.join(zew, 'neutralny.webp'))).toEqual(BAJTY);
  });

  it('głęboki szkic za dowiązaniem: sprzątanie kończy się na dowiązaniu, bez wyjątku', () => {
    zapisz('a/ai-q-plast/b/t.webp', BAJTY, zew);
    dowiaz(zew, 'portfolio/neutralny');
    const rel = 'portfolio/neutralny/a/ai-q-plast/b/t.webp';
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: rel, flaga: FLAGA }]);
    expect(usunSzkiceZDist(dir, {})).toEqual([rel]);
    expect(fs.readdirSync(zew)).toEqual([]);
    expect(jestDowiazaniem('portfolio/neutralny')).toBe(true);
  });

  // Odnośnik o neutralnej nazwie (dzisiejsze zachowanie, nie ochrona): strażnik ogląda nazwy widziane
  // pod dist, nie cel dowiązania. Neutralna nazwa do pliku albo do katalogu o nazwie szkicu poza dist
  // = brak trafienia.
  // Zmierzona luka do osobnej karty, celowo bez asercji: dowiązanie wewnątrz dist do katalogu
  // portfolio/ai-q-plast przeglądane PRZED nim (np. portfolio/aaa) daje znajdzSzkice = [] i
  // usunSzkiceZDist = [], a plik szkicu zostaje w dist, bo katalog szkicu jest pomijany jako już
  // odwiedzony (realpath). Z dowiązaniem przeglądanym PO nim (np. portfolio/zzz) trafienie jest.
  it.each([
    ['do pliku', 'ai-q-plast.webp', 'ai-q-plast.webp', 'portfolio/neutralny.webp'],
    ['do katalogu', 'ai-q-plast/t.webp', 'ai-q-plast', 'portfolio/neutralny'],
  ])(
    'neutralna nazwa %s o nazwie szkicu poza dist: brak trafienia, dowiązanie zostaje',
    (_opis, plik, cel, rel) => {
      zapisz(plik, BAJTY, zew);
      dowiaz(path.join(zew, cel), rel);
      expect(znajdzSzkice(dir, {})).toEqual([]);
      expect(usunSzkiceZDist(dir, {})).toEqual([]);
      expect(jestDowiazaniem(rel)).toBe(true);
      expect(fs.readFileSync(path.join(zew, plik))).toEqual(BAJTY);
    },
  );
});

describe('outDir wtyczki z samymi plikami szkicu', () => {
  it.each([
    ['jeden szkic w korzeniu outDir', ['ai-q-plast.webp']],
    [
      'szkice w korzeniu i w podkatalogu',
      ['ai-q-plast.webp', 'portfolio/ai-q-plast/terminal-1856.webp', FOTO],
    ],
  ])('%s: wszystkie znikają, bez wyjątku, outDir zostaje pusty', (_opis, szkice) => {
    const root = path.join(tmp, 'projekt');
    const cel = path.join(root, 'wynik');
    for (const rel of szkice) zapisz(rel, BAJTY, cel);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const w = szkiceDistPlugin({});
    w.configResolved({ root, build: { outDir: 'wynik' } });
    expect(() => w.closeBundle()).not.toThrow();
    expect(log.mock.calls).toEqual(szkice.map((rel) => [`szkice: usuniety z dist ${rel}`]));
    expect(fs.readdirSync(cel)).toEqual([]);
  });
});

// Zapis dzisiejszego zachowania, nie ochrona: wzorzec nie zna liter cyrylicy podobnych do łacińskich
// (taki zapis nazwy omija strażnika) i dopuszcza najwyżej trzy separatory: między "q" a "plast",
// w "proto-plast" oraz w obu miejscach "repo-mix-1275".
describe('litery cyrylicy i cztery separatory w ścieżce', () => {
  it.each([
    ['cztery separatory między q a "plast"', 'portfolio/ai-q----plast/x.webp'],
    ['U+0430 zamiast a w "plast"', 'portfolio/ai-q-plаst/x.webp'],
    ['U+051B zamiast q', 'portfolio/ai-ԛ-plast/x.webp'],
    ['cztery separatory w "proto----plast"', 'portfolio/proto----plast/x.webp'],
    ['cztery separatory w "repo----mix-1275"', 'portfolio/repo----mix-1275/x.webp'],
    ['cztery separatory w "repo-mix----1275"', 'portfolio/repo-mix----1275/x.webp'],
  ])('ryzyko przyjęte: %s = brak trafienia, plik zostaje w dist', (_opis, rel) => {
    zapisz(rel);
    expect(znajdzSzkice(dir, {})).toEqual([]);
    expect(usunSzkiceZDist(dir, {})).toEqual([]);
    expect(istnieje(rel)).toBe(true);
  });
});
