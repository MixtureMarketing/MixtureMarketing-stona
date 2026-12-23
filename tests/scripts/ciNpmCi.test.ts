// scripts/ci-npm-ci.sh: klucz do prywatnego pakietu. Prawdziwy bash i ssh, atrapa `npm` (bez sieci);
// klucze są jednorazowe, generowane w teście.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const skrypt = path.resolve(__dirname, '../../scripts/ci-npm-ci.sh');
const BRAK = /^::error::Brak klucza do prywatnego pakietu asystent-rdzen: ustaw sekret /;
const ZLY = /^::error::Sekret ASYSTENT_RDZEN_DEPLOY_KEY nie jest całym kluczem prywatnym bez hasła/;

/** Atrapa npm: zapisuje to, co widzi instalacja (argumenty, środowisko, ustawienia ssh). */
const ATRAPA = `#!/usr/bin/env bash
printf '%s\\n' "$@" >"$SLAD/argumenty"
env >"$SLAD/env"
eval "$GIT_SSH_COMMAND -G github.com" >"$SLAD/ssh"
plik() { sed -n "s/^$1 //p" "$SLAD/ssh"; }
ssh-keygen -y -P '' -f "$(plik identityfile)" >"$SLAD/publiczny"
ssh-keygen -lf "$(plik userknownhostsfile)" >"$SLAD/hosty"
stat -c %a "$(plik identityfile)" >"$SLAD/prawa"
exit "\${NPM_RC:-0}"
`;

let baza: string;
let prywatny: string;
let publiczny: string;
let zHaslem: string;
let bieg: { dir: string; slad: string; temp: string; home: string };

const generuj = (haslo: string) => {
  const p = path.join(baza, `k${haslo.length}`);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', haslo, '-C', 'test', '-f', p]);
  return [fs.readFileSync(p, 'utf8'), fs.readFileSync(`${p}.pub`, 'utf8')];
};

beforeAll(() => {
  baza = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-npm-ci-'));
  [prywatny, publiczny] = generuj('');
  [zHaslem] = generuj('tajne-haslo');
  fs.writeFileSync(path.join(baza, 'npm'), ATRAPA, { mode: 0o755 });
});
afterAll(() => fs.rmSync(baza, { recursive: true, force: true }));
beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(baza, 'bieg-'));
  bieg = {
    dir,
    slad: path.join(dir, 'slad'),
    temp: path.join(dir, 'temp'),
    home: path.join(dir, 'home'),
  };
  for (const d of [bieg.slad, bieg.temp, bieg.home]) fs.mkdirSync(d);
});

const uruchom = (klucz: string | undefined, dodatkowe: Record<string, string> = {}, opcje = '') => {
  const env: Record<string, string> = {
    PATH: `${baza}:${process.env.PATH}`,
    HOME: bieg.home,
    RUNNER_TEMP: bieg.temp,
    SLAD: bieg.slad,
    ...dodatkowe,
  };
  if (klucz !== undefined) env.ASYSTENT_RDZEN_DEPLOY_KEY = klucz;
  const w = spawnSync('bash', [...(opcje ? [opcje] : []), skrypt], {
    env: env as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
  return { rc: w.status, out: w.stdout, wszystko: w.stdout + w.stderr };
};
const slad = (n: string) => fs.readFileSync(path.join(bieg.slad, n), 'utf8');
const npmRuszyl = () => fs.existsSync(path.join(bieg.slad, 'argumenty'));
/** Żadna linia z treścią klucza nie trafia do logu. */
const bezKlucza = (log: string, klucz: string) => {
  for (const linia of klucz.split(/\r?\n/).filter((l) => l.length > 20 && !l.startsWith('---')))
    expect(log).not.toContain(linia);
};
const posprzatane = () => {
  expect(fs.readdirSync(bieg.temp)).toEqual([]);
  expect(fs.readdirSync(bieg.home)).toEqual([]);
};

describe('ci-npm-ci.sh: odmowy (bez npm)', () => {
  it.each<[string, string | undefined]>([
    ['brak zmiennej (pull request z forka)', undefined],
    ['pusta', ''],
    ['same spacje', '   '],
    ['same końce linii', '\r\n\n\t'],
  ])('%s = jedno zdanie o brakującym sekrecie', (_n, klucz) => {
    const w = uruchom(klucz);
    expect(w.rc).toBe(1);
    expect(w.out).toMatch(BRAK);
    expect(w.out).toContain('Settings > Secrets and variables > Actions');
    expect(w.out).toContain('pull request z forka');
    expect(w.wszystko.trim().split('\n')).toHaveLength(1);
    expect(npmRuszyl()).toBe(false);
    posprzatane();
  });

  it.each<[string, () => string]>([
    ['śmieci', () => 'to-nie-jest-klucz-tylko-dlugi-napis-testowy'],
    ['klucz publiczny', () => publiczny],
    ['klucz z hasłem', () => zHaslem],
    ['klucz ucięty', () => prywatny.split('\n').slice(0, 3).join('\n')],
  ])('%s = odmowa bez wypisania wartości', (_n, klucz) => {
    const w = uruchom(klucz());
    expect(w.rc).toBe(1);
    expect(w.out).toMatch(ZLY);
    bezKlucza(w.wszystko, klucz());
    expect(npmRuszyl()).toBe(false);
    posprzatane();
  });
});

describe('ci-npm-ci.sh: instalacja', () => {
  it.each<[string, (k: string) => string]>([
    ['zwykły', (k) => k],
    ['CRLF', (k) => k.replace(/\n/g, '\r\n')],
    ['bez ostatniego końca linii', (k) => k.trimEnd()],
  ])('klucz %s: npm ci dostaje klucz plikiem i tylko na czas instalacji', (_n, forma) => {
    const w = uruchom(forma(prywatny));
    expect(w.rc).toBe(0);
    expect(slad('publiczny').split(' ')[1]).toBe(publiczny.split(' ')[1]);
    expect(slad('prawa').trim()).toBe('600');
    const argumenty = slad('argumenty').trim().split('\n');
    expect(argumenty.slice(0, 5)).toEqual([
      'ci',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--cache',
    ]);
    expect(argumenty[5].startsWith(`${bieg.temp}/`)).toBe(true);
    expect(slad('env')).not.toContain('ASYSTENT_RDZEN_DEPLOY_KEY');
    expect(slad('env')).not.toContain('PRIVATE KEY');
    bezKlucza(slad('env') + slad('argumenty') + w.wszystko, prywatny);
    posprzatane();
  });

  it('ssh: tylko przypięte klucze github.com, nieznany klucz hosta = odmowa', () => {
    expect(uruchom(prywatny).rc).toBe(0);
    const ssh = slad('ssh');
    expect(ssh).toMatch(/^stricthostkeychecking (true|yes)$/m);
    expect(ssh).toMatch(/^globalknownhostsfile \/dev\/null$/m);
    expect(ssh).toMatch(/^identitiesonly yes$/m);
    expect(ssh).toMatch(/^batchmode yes$/m);
    // odciski z dokumentacji GitHuba („GitHub's SSH key fingerprints”)
    expect(
      slad('hosty')
        .trim()
        .split('\n')
        .map((l) => l.split(' ')[1]),
    ).toEqual([
      'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU',
      'SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM',
      'SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s',
    ]);
  });

  it('starsza wersja bez prywatnego pakietu: prawdziwy npm ci w jej katalogu przechodzi', () => {
    const wersja = path.join(bieg.dir, 'wycofanie');
    fs.mkdirSync(wersja);
    const meta = { name: 'stara-wersja', version: '1.0.0' };
    fs.writeFileSync(path.join(wersja, 'package.json'), JSON.stringify(meta));
    fs.writeFileSync(
      path.join(wersja, 'package-lock.json'),
      JSON.stringify({ ...meta, lockfileVersion: 3, requires: true, packages: { '': meta } }),
    );
    const w = spawnSync('bash', [skrypt], {
      cwd: wersja,
      env: {
        PATH: process.env.PATH,
        HOME: bieg.home,
        RUNNER_TEMP: bieg.temp,
        npm_config_offline: 'true',
        npm_config_update_notifier: 'false',
        npm_config_logs_max: '0',
        ASYSTENT_RDZEN_DEPLOY_KEY: prywatny,
      } as unknown as NodeJS.ProcessEnv,
      encoding: 'utf8',
    });
    expect(w.status, w.stdout + w.stderr).toBe(0);
    bezKlucza(w.stdout + w.stderr, prywatny);
    expect(fs.readdirSync(bieg.temp)).toEqual([]);
  });

  it('błąd npm: ten sam kod wyjścia, podpowiedź, klucz usunięty', () => {
    const w = uruchom(prywatny, { NPM_RC: '7' });
    expect(w.rc).toBe(7);
    expect(w.out).toContain('::error::Instalacja nie powiodła się');
    bezKlucza(w.wszystko, prywatny);
    posprzatane();
  });

  it.each(['-x', '-v'])('bash %s (także przy odmowie) nie wypisuje klucza', (opcja) => {
    const w = uruchom(prywatny, {}, opcja);
    expect(w.rc).toBe(0);
    bezKlucza(w.wszystko, prywatny);
    bezKlucza(uruchom(zHaslem, {}, opcja).wszystko, zHaslem);
  });
});
