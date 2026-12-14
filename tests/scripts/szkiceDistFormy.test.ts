// MIX-3367: testy odbioru strażnika szkiców w dist (scripts/lib/szkiceDist.mjs, scripts/check-szkice-dist.mjs).
// K1 allowlista binariów, K2 normalizacja nazwy, K3 pusty dist = rc 1, K4 formy ataku.
// K4: każda forma z formy-ataku.md (sekcja MIX-2787/MIX-3367) ma tu test negatywny, czyli dist z tą formą
// musi dać trafienie (formy pozytywne K1, K2) albo nie dać fałszywego alarmu (formy K2 „nie trafienie”).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { znajdzSzkice } from '../../scripts/lib/szkiceDist.mjs';

const ROOT = path.resolve(__dirname, '../..');
const FLAGA = 'VITE_MM_REALIZACJA_AIQP';
let dir: string;
let obok: string;

const zapisz = (rel: string, tresc: string | Buffer) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, tresc);
};
const pliki = () => znajdzSzkice(dir, {}).map((t) => t.plik);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-formy-'));
  obok = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-obok-'));
  zapisz('index.html', '<html><body>Mixture</body></html>');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(obok, { recursive: true, force: true });
});

describe('K1: allowlista binariów, czytane każde inne rozszerzenie', () => {
  it.each([
    ['logo.svg', '<svg><text>AI Q-PLAST</text></svg>'],
    ['manifest.webmanifest', '{"name":"AI Q-PLAST"}'],
    ['server.cjs', 'module.exports="AI Q-PLAST"'],
    ['dane.foo', 'AI Q-PLAST'],
    ['LICENSE', 'AI Q-PLAST'],
  ])('K1: %s z treścią szkicu = trafienie', (plik, tresc) => {
    zapisz(plik, tresc);
    expect(pliki()).toEqual([plik]);
  });

  it('K1: UTF-16 LE z BOM w .js = trafienie', () => {
    zapisz('assets/u16.js', Buffer.from('﻿AI Q-PLAST', 'utf16le'));
    expect(pliki()).toEqual(['assets/u16.js']);
  });

  it('K1: dowiązanie do katalogu z treścią szkicu = trafienie przez dowiązanie', () => {
    fs.writeFileSync(path.join(obok, 'x.js'), 'AI Q-PLAST');
    fs.symlinkSync(obok, path.join(dir, 'link'), 'dir');
    expect(pliki()).toEqual(['link/x.js']);
  });

  it('K1: znane binaria (.webp, .png, .woff2, .mp4) z bajtami szkicu nie są trafieniem', () => {
    for (const n of ['a.webp', 'b.png', 'c.woff2', 'd.mp4'])
      zapisz(`m/${n}`, Buffer.from('AI Q-PLAST'));
    expect(pliki()).toEqual([]);
  });

  it('K1: kontrola, czysty plik .svg i LICENSE = 0 trafień', () => {
    zapisz('logo.svg', '<svg/>');
    zapisz('LICENSE', 'MIT');
    expect(pliki()).toEqual([]);
  });

  it('K1: włączony przełącznik = brak trafień mimo .svg', () => {
    zapisz('logo.svg', 'AI Q-PLAST');
    expect(znajdzSzkice(dir, { [FLAGA]: '1' })).toEqual([]);
  });
});

describe('K2: normalizacja nazwy, formy pozytywne', () => {
  const formy: [string, string][] = [
    ['U+2011', 'Q‑PLAST'],
    ['U+2011 Proto', 'Proto‑Plast'],
    ['U+2010', 'Q‐PLAST'],
    ['U+2013', 'Q–PLAST'],
    ['miękki łącznik U+00AD', 'Q­PLAST'],
    ['brak łącznika', 'QPLAST'],
    ['spacja', 'Q PLAST'],
    ['NBSP', 'Q PLAST'],
    ['encja dziesiętna', 'Q&#45;PLAST'],
    ['encja szesnastkowa', 'Q&#x2D;PLAST'],
    ['encja nazwana', 'Q&hyphen;PLAST'],
    ['ucieczka JS u2011', 'Q\\u2011PLAST'],
    ['ucieczka JS x2d', 'Q\\x2dPLAST'],
    ['podkreślnik', 'Q_PLAST'],
    ['pełna szerokość', 'ＡＩ Ｑ-ＰＬＡＳＴ'],
  ];
  for (const ext of ['js', 'html']) {
    it.each(formy)(`K2: ${ext}, %s = trafienie`, (_n, tresc) => {
      const plik = `assets/f.${ext}`;
      zapisz(plik, `x ${tresc} y`);
      expect(pliki()).toEqual([plik]);
    });
  }
});

describe('K2: normalizacja nie daje fałszywych alarmów', () => {
  it.each([
    ['wtryskarka', 'Gdy na wtryskarce pojawia się wada wypraski'],
    ['plastik', 'plastik i tworzywa'],
    ['Q&A', 'Q&A o plastyce'],
  ])('K2: %s nie jest trafieniem', (_n, tresc) => {
    zapisz('assets/n.js', tresc);
    zapisz('n.html', tresc);
    expect(pliki()).toEqual([]);
  });
});

describe('K3: pusty dist = rc 1', () => {
  const uruchom = (d: string, zmienne: Record<string, string>) =>
    spawnSync(process.execPath, ['scripts/check-szkice-dist.mjs', `--dist=${d}`], {
      cwd: ROOT,
      env: { PATH: process['env'].PATH ?? '', ...zmienne },
      encoding: 'utf8',
    });

  it('K3: dist całkiem pusty = rc 1 i „pusty” w stderr', () => {
    fs.rmSync(path.join(dir, 'index.html'));
    const r = uruchom(dir, {});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('pusty');
  });
  it('K3: dist z samymi pustymi podkatalogami = rc 1 i „pusty”', () => {
    fs.rmSync(path.join(dir, 'index.html'));
    fs.mkdirSync(path.join(dir, 'a/b'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'c'));
    const r = uruchom(dir, {});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('pusty');
  });
  it('K3: pusty dist przy włączonym przełączniku = rc 1 i „pusty”', () => {
    fs.rmSync(path.join(dir, 'index.html'));
    const r = uruchom(dir, { [FLAGA]: '1' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('pusty');
  });
  it('K3: kontrola, czysty dist z plikiem = rc 0 (też z przełącznikiem)', () => {
    expect(uruchom(dir, {}).status).toBe(0);
    expect(uruchom(dir, { [FLAGA]: '1' }).status).toBe(0);
  });
});
