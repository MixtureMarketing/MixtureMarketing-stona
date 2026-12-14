// MIX-3376: testy kodu strażnika dist (uzupełnienie testów odbioru szkiceDistFormy3376.test.ts):
// `<wbr>`, encje bez szerokości, podwójne kodowanie URL, ucieczka CSS z CRLF, warianty tekstu,
// granice słowa i końcówki `plastik`/`plastyczny`/`plastics`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  dekodujCss,
  normalizuj,
  sklejLiteraly,
  warianty,
  znajdzSzkice,
} from '../../scripts/lib/szkiceDist.mjs';

let dir: string;
const zapisz = (rel: string, tresc: string) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, tresc);
};
const pliki = () => znajdzSzkice(dir, {}).map((t) => t.plik);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-kod3376-'));
  zapisz('index.html', '<html>Mixture</html>');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('formy z trafieniem', () => {
  it.each([
    ['Q-PL<wbr>AST'],
    ['Q-PL<wbr/>AST'],
    ['Q-PL&zwnj;AST'],
    ['Q-PL&ZeroWidthSpace;AST'],
    ['Q%252DPLAST'],
    ['Q&AMP;#45;PLAST'],
    ['Q&amp;amp;amp;#45;PLAST'],
    ['Q\\2d\r\nPLAST'],
    ['Q-PLAS\\ad T'],
    ['AI Q PLAST.'],
    ['Q-PLASTy'],
    ['ProtoPlast.'],
    ['Proto Plast'],
    ['x/aiqplast/y'],
  ])('%j = trafienie', (t) => {
    zapisz('a.js', t);
    expect(pliki()).toEqual(['a.js']);
  });
});

describe('bez fałszywych alarmów', () => {
  it.each([
    ['q-plastyczny'],
    ['q plastic'],
    ['?q=plastyk'],
    ['q_plastyzol'],
    ['2protoplast'],
    ['protoplastem'],
    ['Faq-plast'],
    ['"faq"+"plastik"'],
    ['/\\bQ-plastik/'],
  ])('%j = brak trafienia', (t) => {
    zapisz('a.js', t);
    expect(pliki()).toEqual([]);
  });
});

describe('funkcje pomocnicze', () => {
  it('normalizuj: inne encje nazwane zostają spacją, Cf usuwane, NFKC', () => {
    expect(normalizuj('a&nbsp;b&hyphen;c')).toBe('a b c');
    expect(normalizuj('a­b​c⁠d﻿e')).toBe('abcde');
    expect(normalizuj('ＱＰ')).toBe('QP');
  });
  it('normalizuj: dekodowanie w pętli kończy się (najwyżej 4 rundy)', () => {
    expect(normalizuj('&amp;amp;amp;amp;amp;#45;')).toBe(' #45;');
  });
  it('dekodujCss: 1-6 cyfr i jeden biały znak', () => {
    expect(dekodujCss('\\51 \\2d  x')).toBe('Q- x');
    expect(dekodujCss('\\00002dP')).toBe('-P');
    expect(dekodujCss('\\110000 ')).toBe(' ');
  });
  it('sklejLiteraly: tylko granica literałów z plusem', () => {
    expect(sklejLiteraly(`"a" + 'b'+\`c\``)).toBe('"abc`');
    expect(sklejLiteraly('a + b')).toBe('a + b');
  });
  it('warianty: bez powtórzeń, wariant bazowy zostaje', () => {
    expect(warianty('abc')).toEqual(['abc']);
    expect(warianty('\\be Q-PLAST')).toContain('\\be Q-PLAST');
  });
  it('wariant bazowy łapie nazwę, której dekodowanie CSS by nie złapało', () => {
    zapisz('a.js', '/\\be Q-PLAST/');
    expect(pliki()).toEqual(['a.js']);
  });
});
