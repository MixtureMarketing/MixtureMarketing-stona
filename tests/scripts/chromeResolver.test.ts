// MIX-2554 r2 (R2-1): wybór Chrome dla Lighthouse (scripts/lib/chromeResolver.mjs + CLI
// scripts/resolve-chrome.mjs): kolejność źródeł, znaleziony / nie znaleziony, jedna linia bez stosu.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
import {
  SYSTEM_NAMES,
  ZRODLA,
  resolveChrome,
  systemCandidates,
  zrodlaZEnv,
} from '../../scripts/lib/chromeResolver.mjs';

const root = path.resolve(__dirname, '../..');
const nic = () => null;
const boom = () => {
  throw new Error('Could not find Chrome (ver. 1)\n    at stack');
};

describe('resolveChrome: kolejność', () => {
  it('CHROME_PATH wygrywa, gdy plik wykonywalny', async () => {
    const r = await resolveChrome({
      env: { CHROME_PATH: '/x/chrome', PATH: '/usr/bin' },
      isExec: (p: string) => p === '/x/chrome' || p === '/usr/bin/chromium',
      puppeteerPath: () => '/pp/chrome',
      install: () => '/inst/chrome',
    });
    expect(r).toEqual({ path: '/x/chrome', source: 'CHROME_PATH', tried: [] });
  });
  it('CHROME_PATH bez pliku → puppeteer', async () => {
    const r = await resolveChrome({
      env: { CHROME_PATH: '/brak' },
      isExec: (p: string) => p === '/pp/chrome',
      puppeteerPath: () => '/pp/chrome',
      install: boom,
    });
    expect(r.path).toBe('/pp/chrome');
    expect(r.source).toBe('puppeteer');
    expect(r.tried).toEqual(['CHROME_PATH=/brak (brak pliku wykonywalnego)']);
  });
  it('puppeteer bez pobranej przeglądarki → instalacja chrome@stable', async () => {
    let installs = 0;
    const r = await resolveChrome({
      env: {},
      isExec: (p: string) => p === '/repo/.cache/chrome/linux/chrome',
      puppeteerPath: () => '/home/u/.cache/puppeteer/chrome/linux-1/chrome',
      install: async () => {
        installs++;
        return '/repo/.cache/chrome/linux/chrome';
      },
    });
    expect(installs).toBe(1);
    expect(r.source).toBe('@puppeteer/browsers');
    expect(r.tried).toEqual([
      'CHROME_PATH (puste)',
      'puppeteer /home/u/.cache/puppeteer/chrome/linux-1/chrome (brak pliku)',
    ]);
  });
  it('wyjątki puppeteer i instalacji → systemowy chromium (pierwszy z PATH)', async () => {
    const r = await resolveChrome({
      env: { PATH: '/opt/a:/usr/bin' },
      isExec: (p: string) => p === '/usr/bin/chromium' || p === '/opt/a/chromium-browser',
      puppeteerPath: boom,
      install: boom,
    });
    expect(r.path).toBe('/usr/bin/chromium');
    expect(r.source).toBe('system');
    expect(r.tried[1]).toBe('puppeteer (Could not find Chrome (ver. 1))');
    expect(r.tried[2]).toBe(
      '@puppeteer/browsers install chrome@stable (Could not find Chrome (ver. 1))',
    );
  });
  it('instalacja zwraca ścieżkę bez pliku wykonywalnego → systemowy', async () => {
    const r = await resolveChrome({
      env: { PATH: '/usr/bin' },
      isExec: (p: string) => p === '/usr/bin/google-chrome',
      puppeteerPath: nic,
      install: () => '/repo/.cache/chrome/zepsuty/chrome',
    });
    expect(r.path).toBe('/usr/bin/google-chrome');
    expect(r.source).toBe('system');
    expect(r.tried[2]).toBe(
      '@puppeteer/browsers install chrome@stable (/repo/.cache/chrome/zepsuty/chrome)',
    );
  });
  it('nic nie znalezione → path null i pełna lista prób', async () => {
    const r = await resolveChrome({
      env: { CHROME_PATH: ' ', PATH: '/usr/bin' },
      isExec: () => false,
      puppeteerPath: nic,
      install: nic,
    });
    expect(r).toEqual({
      path: null,
      source: null,
      tried: [
        'CHROME_PATH (puste)',
        'puppeteer (brak ścieżki) (brak pliku)',
        '@puppeteer/browsers install chrome@stable (brak ścieżki)',
        'systemowe google-chrome-stable/google-chrome/chromium/chromium-browser w PATH (brak)',
      ],
    });
  });
  it('zawężone źródła: instalacja nie jest wołana', async () => {
    let called = false;
    const r = await resolveChrome({
      env: {},
      isExec: () => false,
      puppeteerPath: nic,
      install: () => {
        called = true;
        return '/x';
      },
      zrodla: ['env', 'system'],
    });
    expect(called).toBe(false);
    expect(r.tried).toHaveLength(2);
  });
});

describe('pomocnicze', () => {
  it('systemCandidates: tylko ścieżki bezwzględne, kolejność nazw, potem PATH', () => {
    expect(systemCandidates('/a/:rel:/b')).toEqual(
      SYSTEM_NAMES.flatMap((n) => [`/a/${n}`, `/b/${n}`]),
    );
    expect(systemCandidates(undefined)).toEqual([]);
  });
  it('zrodlaZEnv', () => {
    expect(zrodlaZEnv(undefined)).toEqual([...ZRODLA]);
    expect(zrodlaZEnv('system, env,zle')).toEqual(['system', 'env']);
    expect(zrodlaZEnv('zle')).toEqual(['env', 'puppeteer', 'install', 'system']);
  });
});

describe('CLI scripts/resolve-chrome.mjs', () => {
  const cli = (env: Record<string, string>) =>
    spawnSync(process.execPath, ['scripts/resolve-chrome.mjs'], {
      cwd: root,
      encoding: 'utf8',
      env: { HOME: os.tmpdir(), ...env },
      timeout: 30000,
    });

  it('znaleziony (CHROME_PATH na plik wykonywalny): stdout = ścieżka, rc 0', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mix2554-chrome-'));
    const f = path.join(d, 'chrome');
    fs.writeFileSync(f, '#!/bin/sh\n');
    fs.chmodSync(f, 0o755);
    const r = cli({ CHROME_PATH: f, CHROME_RESOLVE_ZRODLA: 'env,system', PATH: d });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${f}\n`);
  });
  it('plik bez prawa wykonania nie jest Chrome', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mix2554-chrome-'));
    const f = path.join(d, 'chrome');
    fs.writeFileSync(f, 'x');
    fs.chmodSync(f, 0o644);
    const r = cli({ CHROME_PATH: f, CHROME_RESOLVE_ZRODLA: 'env', PATH: d });
    expect(r.status).toBe(3);
  });
  it('nie znaleziony: rc 3, jedna linia stderr z listą prób, bez stosu, pusty stdout', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mix2554-pusty-'));
    const r = cli({ CHROME_PATH: '/nie/ma/chrome', CHROME_RESOLVE_ZRODLA: 'env,system', PATH: d });
    expect(r.status).toBe(3);
    expect(r.stdout).toBe('');
    const lines = r.stderr.trimEnd().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(
      'resolve-chrome: brak Chrome/Chromium; próbowano: CHROME_PATH=/nie/ma/chrome (brak pliku wykonywalnego); systemowe google-chrome-stable/google-chrome/chromium/chromium-browser w PATH (brak)',
    );
    expect(r.stderr).not.toMatch(/\n\s+at /);
  });
});

describe('measure-mix1817.sh używa resolvera', () => {
  it('bez starego node -e i z przerwaniem przy braku Chrome', () => {
    const sh = fs.readFileSync(path.join(root, 'scripts/measure-mix1817.sh'), 'utf8');
    expect(sh).not.toContain('executablePath()');
    expect(sh).toContain('CHROME_PATH="$(node scripts/resolve-chrome.mjs)" || {');
  });
  it('pamięć pobrania w .gitignore', () => {
    expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')).toContain('/.cache/chrome/');
  });
});
