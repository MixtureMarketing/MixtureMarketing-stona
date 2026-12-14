// MIX-3367: testy kodu strażnika dist (uzupełnienie testów odbioru szkiceDistFormy.test.ts):
// dowiązania (pętla, zerwane), UTF-16 BE i bez BOM, ucieczki \u{...} i %XX, separator do 3 znaków,
// encje poza zakresem Unicode, allowlista binariów zakotwiczona na końcu nazwy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dekoduj, normalizuj, plikiTekstowe, znajdzSzkice } from '../../scripts/lib/szkiceDist.mjs';

let dir: string;
const zapisz = (rel: string, tresc: string | Buffer) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, tresc);
};
const pliki = () => znajdzSzkice(dir, {}).map((t) => t.plik);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-kod-'));
  zapisz('index.html', '<html>Mixture</html>');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('dowiązania', () => {
  it('pętla dowiązań nie zawiesza strażnika, treść obok nadal znaleziona', () => {
    zapisz('a/x.js', 'AI Q-PLAST');
    fs.symlinkSync('..', path.join(dir, 'a', 'petla'), 'dir');
    expect(pliki()).toEqual(['a/x.js']);
  });
  it('zerwane dowiązanie = wyjątek (fail-closed)', () => {
    fs.symlinkSync(path.join(dir, 'nie-ma'), path.join(dir, 'zerwane'));
    expect(() => znajdzSzkice(dir, {})).toThrow();
  });
  it('dowiązanie do pliku jest czytane', () => {
    const obok = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-plik-'));
    try {
      fs.writeFileSync(path.join(obok, 'cel.txt'), 'Q-PLAST');
      fs.symlinkSync(path.join(obok, 'cel.txt'), path.join(dir, 'l.js'));
      expect(pliki()).toEqual(['l.js']);
    } finally {
      fs.rmSync(obok, { recursive: true, force: true });
    }
  });
});

describe('kodowanie i normalizacja', () => {
  const be = (s: string) => Buffer.from('﻿' + s, 'utf16le').swap16();
  it('UTF-16 LE z BOM, pełna szerokość = trafienie', () => {
    zapisz('a.js', Buffer.from('﻿ＡＩ Ｑ-ＰＬＡＳＴ', 'utf16le'));
    expect(pliki()).toEqual(['a.js']);
  });
  it('UTF-16 BE z BOM, pełna szerokość = trafienie', () => {
    zapisz('a.js', be('ＡＩ Ｑ-ＰＬＡＳＴ'));
    expect(pliki()).toEqual(['a.js']);
  });
  it('UTF-16 BE nieparzysta długość nie wywraca dekodowania', () => {
    expect(dekoduj(Buffer.concat([be('Q-PLAST'), Buffer.from([0x41])]))).toContain('Q-PLAST');
  });
  it('UTF-16 LE bez BOM = trafienie (NUL usuwane)', () => {
    zapisz('a.js', Buffer.from('AI Q-PLAST', 'utf16le'));
    expect(pliki()).toEqual(['a.js']);
  });
  it.each([
    ['Q\\u{2011}PLAST'],
    ['Q%2DPLAST'],
    ['Q&#8209;PLAST'],
    ['Q - PLAST'],
    ['Q​‑​PLAST'],
    ['repo_mix-1275'],
  ])('%s = trafienie', (t) => {
    zapisz('a.js', t);
    expect(pliki()).toEqual(['a.js']);
  });
  it('separator dłuższy niż 3 znaki nie jest nazwą (Q .... plastik)', () => {
    zapisz('a.js', 'FAQ .... plastik');
    expect(pliki()).toEqual([]);
  });
  it('encja i ucieczka poza zakresem Unicode nie wywraca strażnika', () => {
    zapisz('a.js', 'x&#9999999;y \\u{FFFFFF} &#xFFFFFF; Mixture');
    expect(pliki()).toEqual([]);
    expect(normalizuj('&#9999999;')).toBe(' ');
  });
});

describe('allowlista binariów', () => {
  it('rozszerzenie binarne tylko na końcu nazwy (x.webp.js czytany)', () => {
    zapisz('x.webp.js', 'AI Q-PLAST');
    zapisz('y.png', 'AI Q-PLAST');
    expect(plikiTekstowe(dir)).toEqual(['index.html', 'x.webp.js']);
    expect(pliki()).toEqual(['x.webp.js']);
  });
  it('dist z samymi binariami nie jest pusty (bez wyjątku, 0 trafień)', () => {
    fs.rmSync(path.join(dir, 'index.html'));
    zapisz('img/a.webp', Buffer.from([1, 2, 3]));
    expect(znajdzSzkice(dir, {})).toEqual([]);
  });
});
