// MIX-2761: testy odbioru przyrządu pomiaru (K1 README, K2 katalog surowy, K3 sekrety i pary,
// K4 błędy plików CLI, K5 tabela form). Napisy-sekrety składane w biegu testu (gitleaks); testy nie
// wypisują treści. Bez sieci; skrypt i CLI działają tylko w katalogach tymczasowych.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, it, expect } from 'vitest';
import {
  oczyscLighthouse,
  skanujKatalog,
  znajdzSekrety,
} from '../../scripts/lib/pomiarySekrety.mjs';

const root = path.resolve(__dirname, '../..');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mix2761-')));
const jestRootem = process.getuid?.() === 0;

// --- napisy składane w biegu ---
const b64u = (v: string | Buffer) => Buffer.from(v).toString('base64url');
const zlozJwt = () => {
  const x = '>'.repeat(6) + '?'.repeat(6);
  return [
    b64u(JSON.stringify({ alg: 'RS256', kid: x, typ: 'JWT' })),
    b64u(JSON.stringify({ sub: x, iat: 1700000000 })),
    b64u(Buffer.from([0xfb, 0xef, 0xbe, 0xff, 0xff, 0xff, 0x10, 0x83, 0x10, 0x51, 0x87, 0x20])),
  ].join('.');
};
const CIASTKO = ['CF', 'Authorization'].join('_');
const NAGLOWEK = ['cf', 'access', 'client', 'id'].join('-');
const NIEPRZEZROCZYSTA = ['wartosc', 'nieprzezroczysta', 'q7'].join('~');

type Wpis = { plik: string; wzorce: string[] };

// ---------------------------------------------------------------- K1
type Dane = Record<string, { total: number; page_load: number }>;
type Roznica = {
  a: string;
  b: string;
  metryka: 'total' | 'page_load';
  n?: number;
  m?: number;
  d: number;
};

const DANE_312: Dane = {
  'int-on': { total: 1284997, page_load: 172811 },
  'int-off': { total: 1284893, page_load: 172815 },
  'main-on': { total: 1277475, page_load: 172660 },
  'main-off': { total: 1277735, page_load: 172654 },
};

const liczba = (s: string) => Number(s.replace('−', '-'));

function parsujPary(sekcja: string): Roznica[] {
  const t = sekcja.replace(/\*\*/g, '').replace(/\s+/g, ' ');
  const pary = [
    ...t.matchAll(/\b((?:int|main|base)-(?:on|off)) vs ((?:int|main|base)-(?:on|off))\b/g),
  ];
  const out: Roznica[] = [];
  pary.forEach((p, i) => {
    const segment = t.slice(p.index! + p[0].length, pary[i + 1]?.index ?? t.length);
    const re = /`?(total|page_load)_gzip`?:?\s*(?:(\d+)\s*[−-]\s*(\d+)\s*=\s*)?([+−-]\d+) B\b/g;
    for (const r of segment.matchAll(re)) {
      out.push({
        a: p[1],
        b: p[2],
        metryka: r[1] as Roznica['metryka'],
        n: r[2] === undefined ? undefined : Number(r[2]),
        m: r[3] === undefined ? undefined : Number(r[3]),
        d: liczba(r[4]),
      });
    }
  });
  if (!out.length) throw new Error('brak par w sekcji README');
  const wszystkie = t.match(/[+−-]\d+ B\b/g)?.length ?? 0;
  if (wszystkie !== out.length) throw new Error(`różnice poza parami: ${wszystkie - out.length}`);
  return out;
}

function bledyPar(pary: Roznica[], dane: Dane): string[] {
  const bledy: string[] = [];
  for (const p of pary) {
    const id = `${p.a} vs ${p.b} ${p.metryka}`;
    const a = dane[p.a]?.[p.metryka];
    const b = dane[p.b]?.[p.metryka];
    if (a === undefined || b === undefined) {
      bledy.push(`${id}: brak danych`);
      continue;
    }
    if (p.n !== undefined && p.n !== a) bledy.push(`${id}: odjemna ${p.n} != ${a}`);
    if (p.m !== undefined && p.m !== b) bledy.push(`${id}: odjemnik ${p.m} != ${b}`);
    if (p.d !== a - b) bledy.push(`${id}: różnica ${p.d} != ${a - b}`);
  }
  return bledy;
}

const readme = () =>
  fs.readFileSync(path.join(root, 'tests', '__pomiary__', 'mix1817', 'README.md'), 'utf8');
const sekcje = () => readme().split(/^(?=## )/m);
const sekcja312 = () => sekcje()[0];
const sekcja1412 = () => sekcje().find((s) => /^## .*14\.12/.test(s)) ?? '';
const znajdz = (p: Roznica[], a: string, b: string, metryka: Roznica['metryka']) =>
  p.filter((x) => x.a === a && x.b === b && x.metryka === metryka).map((x) => x.d);

describe('README, pary i różnice', () => {
  it('K1 sekcja 3.12: każda różnica zgadza się z danymi 3.12', () => {
    expect(bledyPar(parsujPary(sekcja312()), DANE_312)).toEqual([]);
  });

  it('K1 sekcja 3.12: int-on vs main-off +7262/+157, int-on vs main-on +7522, int-off vs main-off +161', () => {
    const p = parsujPary(sekcja312());
    expect(znajdz(p, 'int-on', 'main-off', 'total')).toEqual([7262]);
    expect(znajdz(p, 'int-on', 'main-off', 'page_load')).toEqual([157]);
    expect(znajdz(p, 'int-on', 'main-on', 'total')).toEqual([7522]);
    expect(znajdz(p, 'int-off', 'main-off', 'page_load')).toEqual([161]);
  });

  it('K1 sekcja 14.12: każda różnica zgadza się z bundle.jsonl', () => {
    const dane: Dane = {};
    const jsonl = fs.readFileSync(
      path.join(root, 'tests', '__pomiary__', 'mix1817', 'bundle.jsonl'),
      'utf8',
    );
    for (const linia of jsonl.trim().split('\n')) {
      const w = JSON.parse(linia);
      dane[w.label] = { total: w.total_gzip, page_load: w.page_load_gzip };
    }
    const p = parsujPary(sekcja1412());
    expect(p.length).toBe(4);
    expect(bledyPar(p, dane)).toEqual([]);
  });

  it('K1 kontrola ujemna: stara błędna etykieta = błędy odjemnej, odjemnika i różnicy', () => {
    const stara =
      'Para: **int-on vs main-off** (konfigurator włączony) — najgorsza para:\n' +
      '`total_gzip` 1284997 − 1277475 = +7522 B; `page_load_gzip` 172811 − 172654 = +157 B.';
    expect(bledyPar(parsujPary(stara), DANE_312)).toEqual([
      'int-on vs main-off total: odjemnik 1277475 != 1277735',
      'int-on vs main-off total: różnica 7522 != 7262',
    ]);
    const zlaOdjemna = 'int-on vs main-on: `total_gzip` 1284893 − 1277475 = +7522 B';
    expect(bledyPar(parsujPary(zlaOdjemna), DANE_312)).toEqual([
      'int-on vs main-on total: odjemna 1284893 != 1284997',
    ]);
  });

  it('K1 kontrola ujemna: README bez pary = błąd, różnica poza parą = błąd', () => {
    expect(() => parsujPary('## sekcja bez par, próg ≤ 10 kB')).toThrow('brak par');
    expect(() => parsujPary('+5 B; int-on vs main-on: `total_gzip` +7522 B')).toThrow(
      'różnice poza parami: 1',
    );
  });
});

// ---------------------------------------------------------------- K2
const SKRYPTY = [
  'measure-mix1817.sh',
  'measure-mix1817-clean.mjs',
  'measure-mix1817-lh.mjs',
  'measure-mix1817-bundle.sh',
  'measure-mix1817-bundle.mjs',
  'resolve-chrome.mjs',
  'preview-access-check.sh',
];

function kopiujPrzyrzad(cel: string) {
  fs.mkdirSync(path.join(cel, 'scripts'), { recursive: true });
  for (const f of SKRYPTY) {
    fs.copyFileSync(path.join(root, 'scripts', f), path.join(cel, 'scripts', f));
  }
  fs.cpSync(path.join(root, 'scripts', 'lib'), path.join(cel, 'scripts', 'lib'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(cel, 'node_modules'));
  fs.mkdirSync(path.join(cel, 'tests', '__pomiary__', 'mix1817', 'e2e'), { recursive: true });
}

const wykonywalny = (p: string, tresc: string) => {
  fs.writeFileSync(p, tresc);
  fs.chmodSync(p, 0o755);
};
const katalog = (p: string) => {
  fs.mkdirSync(p, { recursive: true });
  fs.chmodSync(p, 0o755);
  return p;
};
const tryb = (p: string) => fs.statSync(p).mode & 0o777;

function swiat({ git = true } = {}) {
  const t = tmp();
  const repo = katalog(path.join(t, 'repo'));
  const home = katalog(path.join(t, 'home'));
  const konf = katalog(path.join(t, 'konf'));
  const dziennik = path.join(t, 'npx.jsonl');
  kopiujPrzyrzad(repo);
  if (git) {
    const r = spawnSync('git', ['init', '-q', repo], {
      env: { PATH: process.env.PATH, HOME: home },
    });
    expect(r.status).toBe(0);
  }
  fs.writeFileSync(path.join(konf, 'cf-access-preview-id'), 'atrapa-id\n');
  fs.writeFileSync(path.join(konf, 'cf-access-preview-secret'), 'atrapa-sekret\n');
  const bin = katalog(path.join(home, 'bin'));
  wykonywalny(
    path.join(bin, 'curl'),
    `#!/usr/bin/env bash
for a in "$@"; do
  case "$a" in
    -w) printf '302 https://x.cloudflareaccess.com/'; exit 0 ;;
    -D) printf 'HTTP/2 302\\r\\nSet-Cookie: ${CIASTKO}=atrapa; Path=/\\r\\n\\r\\n'; exit 0 ;;
  esac
done
exit 7
`,
  );
  wykonywalny(
    path.join(bin, 'npx'),
    `#!/usr/bin/env node
const fs = require('node:fs');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(dziennik)}, JSON.stringify(a) + '\\n');
const o = a.find((x) => x.startsWith('--output-path='));
if (o) fs.writeFileSync(o.slice(14), JSON.stringify({ categories: { performance: { score: 1 } }, audits: {} }));
`,
  );
  wykonywalny(path.join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n');
  const chrome = path.join(t, 'chrome');
  wykonywalny(chrome, '#!/usr/bin/env bash\nexit 0\n');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: home,
    LSYS_KONF: konf,
    CHROME_PATH: chrome,
    POMIN_E2E: '1',
    GIT_CEILING_DIRECTORIES: t,
  };
  return { t, repo, dziennik, env };
}
type Swiat = ReturnType<typeof swiat>;

const uruchom = (s: Swiat, surowe: string, extra: NodeJS.ProcessEnv = {}, cwd = s.repo) =>
  spawnSync('bash', ['scripts/measure-mix1817.sh'], {
    cwd,
    env: { ...s.env, MIX1817_SUROWE: surowe, ...extra },
    encoding: 'utf8',
    timeout: 25000,
  });

const wywolaniaNpx = (s: Swiat): string[][] =>
  fs.existsSync(s.dziennik)
    ? fs
        .readFileSync(s.dziennik, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
    : [];

// Stan repo (bez .git): ścieżka, rodzaj i prawa każdego wpisu.
function stan(repo: string): string[] {
  const out = [`. ${tryb(repo).toString(8)}`];
  const idz = (k: string) => {
    for (const e of fs.readdirSync(k, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(k, e.name);
      const rodzaj = e.isDirectory() ? 'd' : e.isFile() ? 'f' : 'l';
      out.push(`${path.relative(repo, p)} ${rodzaj} ${(fs.lstatSync(p).mode & 0o777).toString(8)}`);
      if (e.isDirectory()) idz(p);
    }
  };
  idz(repo);
  return out.sort();
}

function oczekujOdmowy(s: Swiat, surowe: string, extra: NodeJS.ProcessEnv = {}, cwd = s.repo) {
  const przed = stan(s.repo);
  const r = uruchom(s, surowe, extra, cwd);
  expect(r.status).toBe(2);
  const linie = r.stderr.split('\n').filter((l) => l !== '' && !l.startsWith('resolve-chrome: '));
  expect(linie).toEqual([expect.stringMatching(/^measure-mix1817: ODMOWA: \S.*$/)]);
  expect(wywolaniaNpx(s)).toEqual([]);
  expect(stan(s.repo)).toEqual(przed);
}

function oczekujPrzejscia(s: Swiat, surowe: string, extra: NodeJS.ProcessEnv = {}) {
  const r = uruchom(s, surowe, extra);
  expect(r.status).toBe(0);
  const wyjscia = wywolaniaNpx(s).map((a) =>
    a.find((x) => x.startsWith('--output-path='))!.slice(14),
  );
  expect(wyjscia.length).toBe(3);
  const cel = fs.realpathSync(path.resolve(s.repo, surowe));
  wyjscia.forEach((p, i) => {
    expect(path.basename(p)).toBe(`lighthouse-${i + 1}.json`);
    expect(fs.realpathSync(path.resolve(s.repo, path.dirname(p)))).toBe(cel);
  });
  expect(tryb(cel)).toBe(0o700);
}

const CZAS = 30000;

describe('katalog surowy w repo = ODMOWA', () => {
  it(
    'K2 H1 podkatalog repo, ścieżka bezwzględna (nowy i istniejący)',
    () => {
      const s = swiat();
      oczekujOdmowy(s, path.join(s.repo, 'surowe'));
      oczekujOdmowy(s, katalog(path.join(s.repo, 'jest')));
    },
    CZAS,
  );

  it(
    'K2 H2 katalog główny repo',
    () => {
      const s = swiat();
      oczekujOdmowy(s, s.repo);
    },
    CZAS,
  );

  it(
    'K2 H3 ścieżka względna `surowe`',
    () => {
      const s = swiat();
      oczekujOdmowy(s, 'surowe');
    },
    CZAS,
  );

  it(
    'K2 H4 ścieżka względna prowadząca poza repo `../poza`',
    () => {
      const s = swiat();
      oczekujOdmowy(s, '../poza');
    },
    CZAS,
  );

  it(
    'K2 H5 `-` przy OLDPWD w repo',
    () => {
      const s = swiat();
      const w = katalog(path.join(s.repo, 'wewnatrz'));
      oczekujOdmowy(s, '-', { OLDPWD: w });
    },
    CZAS,
  );

  it(
    'K2 H6 ścieżka względna przy CDPATH wskazującym poza repo',
    () => {
      const s = swiat();
      const cdp = katalog(path.join(s.t, 'cdp'));
      katalog(path.join(cdp, 'surowe'));
      oczekujOdmowy(s, 'surowe', { CDPATH: cdp });
    },
    CZAS,
  );

  it(
    'K2 H7 dowiązanie poza repo prowadzące do repo',
    () => {
      const s = swiat();
      const cel = katalog(path.join(s.repo, 'cel'));
      const link = path.join(s.t, 'link');
      fs.symlinkSync(cel, link);
      oczekujOdmowy(s, link);
    },
    CZAS,
  );

  it(
    'K2 H8 ścieżka bezwzględna z `..` wracająca do repo',
    () => {
      const s = swiat();
      const poza = katalog(path.join(s.t, 'poza'));
      oczekujOdmowy(s, `${poza}/../repo/dane`);
    },
    CZAS,
  );

  it(
    'K2 H9 nazwa zaczynająca się od myślnika `-p`',
    () => {
      const s = swiat();
      oczekujOdmowy(s, '-p');
    },
    CZAS,
  );

  it(
    'K2 H10 w repo poza bieżącym katalogiem (uruchomienie z podkatalogu)',
    () => {
      const s = swiat();
      const sub = katalog(path.join(s.repo, 'sub'));
      kopiujPrzyrzad(sub);
      oczekujOdmowy(s, path.join(s.repo, 'inne'), {}, sub);
    },
    CZAS,
  );

  it(
    'K2 H11 brak repo git = odmowa fail-closed',
    () => {
      const s = swiat({ git: false });
      oczekujOdmowy(s, path.join(s.t, 'poza'));
    },
    CZAS,
  );

  it(
    'K2 H12 GIT_DIR i GIT_WORK_TREE innego repo nie zmieniają odmowy H1',
    () => {
      const s = swiat();
      const inne = katalog(path.join(s.t, 'inne-repo'));
      expect(spawnSync('git', ['init', '-q', inne], { env: s.env }).status).toBe(0);
      oczekujOdmowy(s, path.join(s.repo, 'surowe'), {
        GIT_DIR: path.join(inne, '.git'),
        GIT_WORK_TREE: inne,
      });
    },
    CZAS,
  );
});

describe('katalog surowy poza repo przechodzi (bliźniaki)', () => {
  it(
    'K2 T1 istniejący katalog poza repo',
    () => {
      const s = swiat();
      oczekujPrzejscia(s, katalog(path.join(s.t, 'surowe')));
    },
    CZAS,
  );

  it(
    'K2 T2 nieistniejący katalog poza repo zostaje utworzony',
    () => {
      const s = swiat();
      oczekujPrzejscia(s, path.join(s.t, 'nowy', 'gleboki'));
    },
    CZAS,
  );

  it(
    'K2 T3 rodzeństwo repo z tym samym przedrostkiem',
    () => {
      const s = swiat();
      oczekujPrzejscia(s, `${s.repo}-surowe`);
    },
    CZAS,
  );

  it(
    'K2 T4 spacja w nazwie',
    () => {
      const s = swiat();
      oczekujPrzejscia(s, path.join(s.t, 'z odstepem'));
    },
    CZAS,
  );

  it(
    'K2 T5 CDPATH w środowisku i ścieżka bezwzględna',
    () => {
      const s = swiat();
      oczekujPrzejscia(s, path.join(s.t, 'surowe'), { CDPATH: katalog(path.join(s.t, 'cdp')) });
    },
    CZAS,
  );

  it(
    'K2 T6 dowiązanie poza repo do katalogu poza repo',
    () => {
      const s = swiat();
      const cel = katalog(path.join(s.t, 'cel'));
      const link = path.join(s.t, 'link');
      fs.symlinkSync(cel, link);
      oczekujPrzejscia(s, link);
    },
    CZAS,
  );
});

// ---------------------------------------------------------------- K3
const skan = (pliki: Record<string, Buffer | string>) => {
  const d = tmp();
  for (const [n, c] of Object.entries(pliki)) fs.writeFileSync(path.join(d, n), c);
  return (skanujKatalog(d) as Wpis[]).map((w) => ({
    plik: path.basename(w.plik),
    wzorce: w.wzorce,
  }));
};

describe('sekrety i pary nazwa-wartość', () => {
  it('K3 realistyczny JWT (RS256, kid, typ, znaki - i _) wykryty; bliźniaki = []', () => {
    const jwt = zlozJwt();
    const czesci = jwt.split('.');
    expect(czesci.length).toBe(3);
    for (const c of czesci) {
      expect(c.includes('-')).toBe(true);
      expect(c.includes('_')).toBe(true);
    }
    expect(Object.keys(JSON.parse(Buffer.from(czesci[0], 'base64url').toString()))).toEqual([
      'alg',
      'kid',
      'typ',
    ]);
    expect(znajdzSekrety(`t=${jwt};`)).toEqual(['JWT']);
    expect(znajdzSekrety(`t=${czesci.join('')};`)).toEqual([]);
    expect(znajdzSekrety(czesci.map((c) => c.slice(0, 7)).join('.'))).toEqual([]);
  });

  it('K3 skanujKatalog wykrywa JWT w .txt, .md, .tsv i bez rozszerzenia; bliźniaki = brak', () => {
    const jwt = zlozJwt();
    const bez = jwt.split('.').join('');
    expect(
      skan({
        'a.txt': jwt,
        'b.md': `token: ${jwt}\n`,
        'c.tsv': `x\t${jwt}\n`,
        d: jwt,
        'czysty.txt': bez,
        'czysty.md': bez,
        'czysty.tsv': bez,
        e: bez,
      }),
    ).toEqual(['a.txt', 'b.md', 'c.tsv', 'd'].map((plik) => ({ plik, wzorce: ['JWT'] })));
  });

  it('K3 klucze nagłówków i ciasteczek z nieprzezroczystą wartością znikają, bliźniaki zostają', () => {
    const v = NIEPRZEZROCZYSTA;
    const zostaja = { headersCount: 3, cookieless: true, warningHeader: 'w', n: 1 };
    expect(
      oczyscLighthouse({
        a: { headers: v, cookie: v, cookies: [v], 'Set-Cookie': v, ...zostaja },
      }),
    ).toEqual({ a: zostaja });
  });

  it('K3 rawHeaders, headersText, requestHeadersText znikają przy nieprzezroczystej wartości', () => {
    const v = NIEPRZEZROCZYSTA;
    expect(
      oczyscLighthouse({ a: { rawHeaders: [v], headersText: v, requestHeadersText: v, n: 1 } }),
    ).toEqual({ a: { n: 1 } });
  });

  it('K3 N1 element tablicy z trafioną nazwą (name/key/header) znika w całości', () => {
    const v = NIEPRZEZROCZYSTA;
    const twin = [
      { name: 'accept', value: 'x' },
      { name: 'cache-control', value: 'no-cache' },
    ];
    const items = [
      { name: NAGLOWEK, value: v },
      twin[0],
      { Name: 'Cookie', value: v },
      { key: CIASTKO, value: v },
      { KEY: 'set-cookie', value: v },
      twin[1],
      { header: 'SET-COOKIE', value: v },
      { Header: NAGLOWEK.toUpperCase(), value: v },
    ];
    expect(oczyscLighthouse({ items })).toEqual({ items: twin });
  });

  it('K3 N1 właściwość będąca obiektem z trafioną nazwą znika z obiektu', () => {
    const v = NIEPRZEZROCZYSTA;
    expect(
      oczyscLighthouse({
        a: { pierwszy: { name: 'cookie', value: v }, drugi: { key: NAGLOWEK, value: v }, n: 1 },
        b: { name: 'accept', value: 'x' },
      }),
    ).toEqual({ a: { n: 1 }, b: { name: 'accept', value: 'x' } });
  });

  it('K3 N2 para [nazwa, wartość] z trafioną nazwą znika z tablicy i z obiektu', () => {
    const v = NIEPRZEZROCZYSTA;
    expect(
      oczyscLighthouse({
        h: [
          ['cookie', v],
          ['accept', 'x'],
          ['Set-Cookie', v],
          [NAGLOWEK, v],
          [CIASTKO, v],
        ],
        p: ['cookie', v],
        q: ['accept', 'x'],
      }),
    ).toEqual({ h: [['accept', 'x']], q: ['accept', 'x'] });
  });

  it('K3 bliźniak: liczby pomiaru i zwykłe pary zostają bez zmian', () => {
    const raport = {
      categories: { performance: { score: 1 } },
      audits: { tbt: { numericValue: 91 }, lcp: { numericValue: 959 } },
      total_gzip: 1284997,
      page_load_gzip: 172811,
      h: [{ name: 'accept', value: 'x' }, ['accept', 'x']],
    };
    expect(oczyscLighthouse(raport)).toEqual(raport);
  });

  it('K3 korzeń raportu z trafioną nazwą: brak wartości w wyniku, CLI nie zapisuje (rc 1)', () => {
    const korzen = { name: 'cookie', value: NIEPRZEZROCZYSTA };
    const wynik = JSON.stringify(oczyscLighthouse(korzen) ?? null);
    expect(wynik.includes(NIEPRZEZROCZYSTA)).toBe(false);
    const s = cliSwiat({ 'lighthouse-1.json': JSON.stringify(korzen) });
    const r = cli(s, ['lighthouse-1.json']);
    expect(r.status).toBe(1);
    expect(linieBledow(r.stderr)).toEqual([expect.stringMatching(LINIA_1)]);
    expect(fs.existsSync(path.join(s.repo, 'lighthouse-1.json'))).toBe(false);
    expect(`${r.stdout}${r.stderr}`.includes(NIEPRZEZROCZYSTA)).toBe(false);
  });
});

// ---------------------------------------------------------------- K4
const CLI = path.join(root, 'scripts', 'measure-mix1817-clean.mjs');
const ZNACZNIK = ['tresc', 'pliku', 'surowego'].join('~');
const RAPORT = JSON.stringify({ znacznik: ZNACZNIK, n: 1 });
const LINIA = /^measure-mix1817-clean: \S.*: \S.*$/;
const LINIA_1 = /^measure-mix1817-clean: .*lighthouse-1\.json.*: \S.*$/;
const linieBledow = (stderr: string) => stderr.split('\n').filter((l) => l !== '');

function cliSwiat(surowe: Record<string, string> = { 'lighthouse-1.json': RAPORT }) {
  const t = tmp();
  const sur = katalog(path.join(t, 'surowe'));
  for (const [n, c] of Object.entries(surowe)) fs.writeFileSync(path.join(sur, n), c);
  return { t, sur, repo: path.join(t, 'repo') };
}
const cli = (s: { sur: string; repo: string }, pliki: string[]) =>
  spawnSync(process.execPath, [CLI, s.sur, s.repo, ...pliki], {
    encoding: 'utf8',
    timeout: 15000,
  });

function bezStosuITresci(r: { stdout: string; stderr: string }) {
  for (const slad of ['    at ', 'node:internal', 'Node.js v']) {
    expect(r.stderr.includes(slad), slad).toBe(false);
  }
  expect(`${r.stdout}${r.stderr}`.includes(ZNACZNIK)).toBe(false);
}
function oczekujJednejLinii(r: ReturnType<typeof cli>, wzor: RegExp = LINIA) {
  expect(r.status).toBe(1);
  bezStosuITresci(r);
  expect(linieBledow(r.stderr)).toEqual([expect.stringMatching(wzor)]);
}
function oczekujPominiecia(json: string) {
  const s = cliSwiat({ 'lighthouse-1.json': json });
  oczekujJednejLinii(cli(s, ['lighthouse-1.json']), LINIA_1);
  expect(fs.readdirSync(s.repo)).toEqual([]);
}

describe('błędy plików CLI', () => {
  it('K4 bliźniak: poprawny bieg rc 0, stderr puste, plik zapisany', () => {
    const s = cliSwiat();
    const r = cli(s, ['lighthouse-1.json']);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(JSON.parse(fs.readFileSync(path.join(s.repo, 'lighthouse-1.json'), 'utf8'))).toEqual({
      znacznik: ZNACZNIK,
      n: 1,
    });
  });

  it('K4 E1 katalog repo jest plikiem', () => {
    const s = cliSwiat();
    fs.writeFileSync(s.repo, 'x');
    oczekujJednejLinii(cli(s, ['lighthouse-1.json']));
    expect(fs.readFileSync(s.repo, 'utf8')).toBe('x');
  });

  it('K4 E2 rodzic katalogu repo jest plikiem', () => {
    const s = cliSwiat();
    fs.writeFileSync(path.join(s.t, 'plik'), 'x');
    s.repo = path.join(s.t, 'plik', 'repo');
    oczekujJednejLinii(cli(s, ['lighthouse-1.json']));
  });

  it('K4 E3 cel zapisu jest katalogiem: pozostałe pliki zapisane, skan końcowy biegnie', () => {
    const nazwy = ['lighthouse-1.json', 'lighthouse-2.json', 'lighthouse-3.json'];
    const s = cliSwiat(Object.fromEntries(nazwy.map((n) => [n, RAPORT])));
    katalog(path.join(s.repo, 'lighthouse-1.json'));
    fs.writeFileSync(path.join(s.repo, 'obcy.txt'), zlozJwt());
    const r = cli(s, nazwy);
    expect(r.status).toBe(1);
    bezStosuITresci(r);
    expect(linieBledow(r.stderr)).toEqual([
      expect.stringMatching(LINIA_1),
      expect.stringMatching(/^measure-mix1817-clean: SKAN: .*obcy\.txt: JWT$/),
    ]);
    for (const n of nazwy.slice(1)) {
      expect(JSON.parse(fs.readFileSync(path.join(s.repo, n), 'utf8')).n).toBe(1);
    }
  });

  it.skipIf(jestRootem)('K4 E4 katalog repo bez prawa zapisu', () => {
    const s = cliSwiat();
    katalog(s.repo);
    fs.chmodSync(s.repo, 0o555);
    try {
      oczekujJednejLinii(cli(s, ['lighthouse-1.json']), LINIA_1);
      expect(fs.readdirSync(s.repo)).toEqual([]);
    } finally {
      fs.chmodSync(s.repo, 0o755);
    }
  });

  it('K4 E5 JSON null = pominięty z powodem, nic nie zapisane', () => {
    oczekujPominiecia('null');
  });

  it('K4 E6 JSON liczba = pominięty z powodem, nic nie zapisane', () => {
    oczekujPominiecia('7');
  });

  it('K4 E7 JSON tablica = pominięty z powodem, nic nie zapisane', () => {
    oczekujPominiecia('[{"n":1}]');
  });

  it('K4 E8 zapis nie idzie przez dowiązanie do istniejącego pliku', () => {
    const s = cliSwiat();
    katalog(s.repo);
    const cel = path.join(s.t, 'cel.txt');
    fs.writeFileSync(cel, 'nietkniety');
    fs.symlinkSync(cel, path.join(s.repo, 'lighthouse-1.json'));
    const r = cli(s, ['lighthouse-1.json']);
    expect(fs.readFileSync(cel, 'utf8')).toBe('nietkniety');
    expect(r.status).toBe(1);
    bezStosuITresci(r);
    expect(linieBledow(r.stderr).filter((l) => !l.includes(': SKAN: '))).toEqual([
      expect.stringMatching(LINIA_1),
    ]);
  });

  it('K4 E9 zapis nie idzie przez dowiązanie wiszące (cel nie powstaje)', () => {
    const s = cliSwiat();
    katalog(s.repo);
    const cel = path.join(s.t, 'nie-ma.txt');
    fs.symlinkSync(cel, path.join(s.repo, 'lighthouse-1.json'));
    const r = cli(s, ['lighthouse-1.json']);
    expect(fs.existsSync(cel)).toBe(false);
    expect(r.status).toBe(1);
    bezStosuITresci(r);
    expect(linieBledow(r.stderr).filter((l) => !l.includes(': SKAN: '))).toEqual([
      expect.stringMatching(LINIA_1),
    ]);
  });
});

// ---------------------------------------------------------------- K5
describe('formy skanu i tabela form ataku', () => {
  const czysty = { 'czysty.txt': 'zwykły tekst UTF-8: ąęśź\n' };

  it('K5 F1 gzip z JWT = trafienie, czysty UTF-8 = brak', () => {
    expect(skan({ 'a.json': zlib.gzipSync(zlozJwt()), ...czysty })).toEqual([
      { plik: 'a.json', wzorce: ['ARCHIWUM'] },
    ]);
  });

  it('K5 F2 UTF-16 z JWT = trafienie, czysty UTF-8 = brak', () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(zlozJwt(), 'utf16le')]);
    expect(skan({ 'a.txt': utf16, ...czysty })).toEqual([{ plik: 'a.txt', wzorce: ['NIE_UTF8'] }]);
  });

  it('K5 F3 dowiązanie do pliku z JWT = trafienie, czysty UTF-8 = brak', () => {
    const d = tmp();
    const skanowany = katalog(path.join(d, 'skan'));
    fs.writeFileSync(path.join(d, 'tajny.txt'), zlozJwt());
    fs.writeFileSync(path.join(skanowany, 'czysty.txt'), czysty['czysty.txt']);
    fs.symlinkSync(path.join(d, 'tajny.txt'), path.join(skanowany, 'link'));
    expect(skanujKatalog(skanowany)).toEqual([
      { plik: path.join(skanowany, 'link'), wzorce: ['NIECZYTELNY'] },
    ]);
  });

  // Id form z nazw testów: litera H, T, F, N albo E i numer.
  const idZNazw = (pliki: string[]) => {
    const out = new Set<string>();
    for (const p of pliki) {
      const tresc = fs.readFileSync(p, 'utf8');
      const re = /\b(?:it|test)(?:\.\w+(?:\([^()]*\))?)?\(\s*(['"`])((?:(?!\1).)*)\1/g;
      for (const m of tresc.matchAll(re)) {
        for (const id of m[2].match(/\b[HTFNE]\d+\b/g) ?? []) out.add(id);
      }
    }
    return out;
  };
  const tabela = () => {
    const md = fs.readFileSync(
      path.join(root, 'docs', 'security', 'formy-ataku-pomiary.md'),
      'utf8',
    );
    const linie = md.split('\n').map((l) => l.trim());
    const naglowek = linie.findIndex((l) =>
      /^\|\s*Id\s*\|\s*Forma\s*\|\s*Oczekiwane\s*\|\s*Test\s*\|$/.test(l),
    );
    expect(naglowek).toBeGreaterThanOrEqual(0);
    const ids: string[] = [];
    for (const l of linie.slice(naglowek + 2)) {
      if (!l.startsWith('|')) break;
      ids.push(l.split('|')[1].replace(/[`*]/g, '').trim());
    }
    return ids;
  };
  const zakres = (l: string, n: number) => Array.from({ length: n }, (_, i) => `${l}${i + 1}`);

  it('K5 tabela form i nazwy testów zgadzają się dwustronnie', () => {
    const ids = tabela();
    expect(new Set(ids).size).toBe(ids.length);
    const wymagane = [
      ...zakres('F', 3),
      ...zakres('H', 12),
      ...zakres('T', 6),
      ...zakres('N', 2),
      'E1',
    ];
    expect(wymagane.filter((id) => !ids.includes(id))).toEqual([]);
    const katalogTestow = path.join(root, 'tests', 'scripts');
    const wszystkie = idZNazw(
      fs
        .readdirSync(katalogTestow)
        .filter((n) => /^pomiarySekrety.*\.test\.ts$/.test(n))
        .map((n) => path.join(katalogTestow, n)),
    );
    expect(ids.filter((id) => !wszystkie.has(id))).toEqual([]);
    const odbior = [
      ...idZNazw([path.join(katalogTestow, 'pomiarySekrety.odbior-mix2761.test.ts')]),
    ];
    expect(odbior.filter((id) => !ids.includes(id))).toEqual([]);
  });

  it('K5 kontrola parsera nazw: ten plik daje dokładnie F, H, T, N, E', () => {
    const ten = idZNazw([
      path.join(root, 'tests', 'scripts', 'pomiarySekrety.odbior-mix2761.test.ts'),
    ]);
    expect([...ten].sort()).toEqual(
      [
        ...zakres('F', 3),
        ...zakres('H', 12),
        ...zakres('T', 6),
        ...zakres('N', 2),
        ...zakres('E', 9),
      ].sort(),
    );
  });
});
