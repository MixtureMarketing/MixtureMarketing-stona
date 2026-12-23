// MIX-2761: formy ponad testy odbioru: treść każdej odmowy katalogu surowego, dowiązanie wiszące,
// `/`, cele zapisu inne niż zwykły plik o jednej nazwie i kolejne postaci wpisu nazwa-wartość.
// Napisy-sekrety składane w biegu; bez sieci (curl i npx to atrapy, które zawsze zawodzą).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { oczyscLighthouse } from '../../scripts/lib/pomiarySekrety.mjs';

const root = path.resolve(__dirname, '../..');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mix2761b-')));
const jestRootem = process.getuid?.() === 0;
const CZAS = 30000;

function swiat({ git = true } = {}) {
  const t = tmp();
  const repo = path.join(t, 'repo');
  const home = path.join(t, 'home');
  const bin = path.join(home, 'bin');
  const konf = path.join(t, 'konf');
  for (const d of [path.join(repo, 'scripts'), bin, konf]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(
    path.join(root, 'scripts', 'measure-mix1817.sh'),
    path.join(repo, 'scripts', 'measure-mix1817.sh'),
  );
  for (const f of ['curl', 'npx']) {
    fs.writeFileSync(path.join(bin, f), '#!/usr/bin/env bash\nexit 7\n', { mode: 0o755 });
  }
  for (const f of ['cf-access-preview-id', 'cf-access-preview-secret']) {
    fs.writeFileSync(path.join(konf, f), 'atrapa\n');
  }
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: home,
    LSYS_KONF: konf,
    GIT_CEILING_DIRECTORIES: t,
  };
  if (git) expect(spawnSync('git', ['init', '-q', repo], { env }).status).toBe(0);
  return { t, repo, env };
}

function odmowa(s: ReturnType<typeof swiat>, surowe: string, powod: string) {
  const r = spawnSync('bash', ['scripts/measure-mix1817.sh'], {
    cwd: s.repo,
    env: { ...s.env, MIX1817_SUROWE: surowe },
    encoding: 'utf8',
    timeout: 20000,
  });
  expect(r.stderr).toBe(`measure-mix1817: ODMOWA: ${powod}\n`);
  expect(r.status).toBe(2);
  expect(fs.existsSync(path.join(s.repo, 'tests'))).toBe(false);
}

const W_REPO = 'katalog surowy Lighthouse w repo';

describe('MIX-2761: treść odmowy katalogu surowego', () => {
  it(
    'H1 w repo i H3 względny: osobne powody',
    () => {
      const s = swiat();
      odmowa(s, path.join(s.repo, 'surowe'), W_REPO);
      odmowa(s, 'surowe', 'katalog surowy musi być ścieżką bezwzględną');
      expect(fs.existsSync(path.join(s.repo, 'surowe'))).toBe(false);
    },
    CZAS,
  );

  it(
    'H11 bez repo git: powód to brak katalogu głównego repo',
    () => {
      const s = swiat({ git: false });
      odmowa(s, path.join(s.t, 'poza'), 'nie można ustalić katalogu głównego repo (git rev-parse)');
      expect(fs.existsSync(path.join(s.t, 'poza'))).toBe(false);
    },
    CZAS,
  );

  it(
    'H13 dowiązanie wiszące poza repo wskazujące w repo',
    () => {
      const s = swiat();
      const link = path.join(s.t, 'link');
      fs.symlinkSync(path.join(s.repo, 'nie-ma'), link);
      odmowa(s, link, W_REPO);
      expect(fs.existsSync(path.join(s.repo, 'nie-ma'))).toBe(false);
    },
    CZAS,
  );

  it.skipIf(jestRootem)(
    'H14 katalog `/`',
    () => {
      odmowa(swiat(), '/', 'katalog surowy nie może być katalogiem /');
    },
    CZAS,
  );

  it(
    'H15 katalogu nie da się utworzyć (rodzic jest plikiem): jedna linia z powodem',
    () => {
      const s = swiat();
      fs.writeFileSync(path.join(s.t, 'plik'), 'x');
      odmowa(
        s,
        path.join(s.t, 'plik', 'surowe'),
        'nie można utworzyć katalogu surowego z prawami 700 (MIX1817_SUROWE)',
      );
    },
    CZAS,
  );
});

const CLI = path.join(root, 'scripts', 'measure-mix1817-clean.mjs');
function cliSwiat(raport = '{"n":1}') {
  const t = tmp();
  const sur = path.join(t, 'surowe');
  const repo = path.join(t, 'repo');
  fs.mkdirSync(sur);
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(sur, 'lighthouse-1.json'), raport);
  return { t, sur, repo, cel: path.join(repo, 'lighthouse-1.json') };
}
const cli = (s: { sur: string; repo: string }) =>
  spawnSync(process.execPath, [CLI, s.sur, s.repo, 'lighthouse-1.json'], {
    encoding: 'utf8',
    timeout: 10000,
  });

describe('MIX-2761: cel zapisu CLI', () => {
  it('E10 dowiązanie twarde: odmowa, drugi plik nietknięty', () => {
    const s = cliSwiat();
    const obcy = path.join(s.t, 'obcy.txt');
    fs.writeFileSync(obcy, 'nietkniety');
    fs.linkSync(obcy, s.cel);
    const r = cli(s);
    expect(fs.readFileSync(obcy, 'utf8')).toBe('nietkniety');
    expect(r.stderr).toBe(
      'measure-mix1817-clean: lighthouse-1.json: nie zapisano (NIE_ZWYKLY_PLIK)\n',
    );
    expect(r.status).toBe(1);
  });

  it('E11 nadpisanie dłuższego pliku nie zostawia resztek', () => {
    const s = cliSwiat();
    fs.writeFileSync(s.cel, 'x'.repeat(500));
    expect(cli(s).status).toBe(0);
    expect(fs.readFileSync(s.cel, 'utf8')).toBe('{\n "n": 1\n}\n');
  });

  it('E12 cel to FIFO: bez blokady, odmowa z powodem', () => {
    const s = cliSwiat();
    expect(spawnSync('mkfifo', [s.cel]).status).toBe(0);
    const r = cli(s);
    expect(r.status).toBe(1);
    expect(r.stderr.split('\n')[0]).toBe(
      'measure-mix1817-clean: lighthouse-1.json: nie zapisano (ENXIO)',
    );
  });

  it('E13 korzeń z danymi Access: powód w linii, nic nie zapisane', () => {
    const s = cliSwiat(JSON.stringify({ name: 'cookie', value: 'q7' }));
    const r = cli(s);
    expect(r.stderr).toBe(
      'measure-mix1817-clean: lighthouse-1.json: cały raport to wpis z danymi Access — nie zapisano\n',
    );
    expect(r.status).toBe(1);
    expect(fs.existsSync(s.cel)).toBe(false);
  });
});

describe('MIX-2761: wpis nazwa-wartość, dalsze postaci', () => {
  const v = ['wartosc', 'nieprzezroczysta'].join('~');

  it('N3 nazwa zakodowana, z odstępami albo para z wartością nie-napisem', () => {
    expect(
      oczyscLighthouse({
        a: [{ name: '%43ookie', value: v }, { name: ' Set-Cookie ', value: v }, 'zostaje'],
        b: [['Set-Cookie', [v, v]], ['x'], ['cookie', 'accept', 'x']],
      }),
    ).toEqual({ a: ['zostaje'], b: [['x'], ['cookie', 'accept', 'x']] });
  });

  it('N4 klucz responseHeadersText znika, bliźniak responseHeadersSize zostaje', () => {
    expect(oczyscLighthouse({ responseHeadersText: v, responseHeadersSize: 12 })).toEqual({
      responseHeadersSize: 12,
    });
  });
});
