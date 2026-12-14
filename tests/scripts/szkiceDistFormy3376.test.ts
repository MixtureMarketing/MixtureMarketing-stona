// MIX-3376: testy odbioru strażnika szkiców w dist (scripts/lib/szkiceDist.mjs), ciąg dalszy MIX-3367.
// K1 separator wewnątrz słowa, K2 escapy CSS, K3 podwójnie zakodowane encje,
// K4 sklejanie literałów JS, K5 brak fałszywych alarmów i kontrole, że stare trafienia zostają.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { znajdzSzkice } from '../../scripts/lib/szkiceDist.mjs';

let dir: string;

const zapisz = (rel: string, tresc: string | Buffer) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, tresc);
};
const pliki = () => znajdzSzkice(dir, {}).map((t) => t.plik);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-formy3376-'));
  zapisz('index.html', '<html><body>Mixture</body></html>');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const rozszerzenia = (exts: string[], tresci: string[]) =>
  tresci.flatMap((t) => exts.map((e) => [e, t] as [string, string]));

describe('K1: separator wewnątrz słowa = trafienie', () => {
  const tresci = ['Q-PLAS­T', 'Q-P​LAST', 'Q-PL⁠AST', 'Q-PL&shy;AST', 'Proto-Pla­st'];
  it.each(rozszerzenia(['js', 'html', 'css'], tresci))('K1: f.%s z %j', (ext, tresc) => {
    zapisz(`assets/f.${ext}`, tresc);
    expect(pliki()).toEqual([`assets/f.${ext}`]);
  });
});

describe('K2: escapy CSS = trafienie', () => {
  const tresci = [
    'Q\\2d PLAST',
    'Q\\2011 PLAST',
    '\\51 -PLAST',
    '\\51\\2d PLAST',
    'Q\\00002dPLAST',
  ];
  it.each(rozszerzenia(['css', 'js'], tresci))('K2: f.%s z %j', (ext, tresc) => {
    zapisz(`assets/f.${ext}`, tresc);
    expect(pliki()).toEqual([`assets/f.${ext}`]);
  });
});

describe('K3: podwójnie zakodowane encje = trafienie', () => {
  const tresci = ['Q&amp;#45;PLAST', 'Q&amp;#x2D;PLAST', 'Q-PL&amp;shy;AST', 'Q&amp;amp;#45;PLAST'];
  it.each(rozszerzenia(['js', 'html'], tresci))('K3: f.%s z %j', (ext, tresc) => {
    zapisz(`assets/f.${ext}`, tresc);
    expect(pliki()).toEqual([`assets/f.${ext}`]);
  });
});

describe('K4: sklejanie literałów JS = trafienie', () => {
  it.each([['"Q"+"-PLAST"'], ["'Q-' + 'PLAST'"], ['`Q-PL`+`AST`'], ['"Q-PL" + "AS" + "T"']])(
    'K4: f.js z %s',
    (tresc) => {
      zapisz('assets/f.js', tresc);
      expect(pliki()).toEqual(['assets/f.js']);
    },
  );
});

describe('K5: brak fałszywych alarmów', () => {
  const nie = [
    'FAQ: plastik',
    'FAQ - Plastyka',
    'faq_plastik',
    '?q=plastik',
    'Iraq plastics',
    'protoplasta',
    'protoplasty rodu',
    '/szukaj?q=plastikowe',
  ];
  it.each(rozszerzenia(['js', 'html'], nie))('K5: n.%s z %j = brak trafienia', (ext, tresc) => {
    zapisz(`assets/n.${ext}`, tresc);
    expect(pliki()).toEqual([]);
  });

  it.each(
    rozszerzenia(
      ['js', 'html'],
      ['aiQPlast', '/portfolio/ai-q-plast/', 'Proto-Plast', 'AI Q-PLAST', 'Q-PLASTu'],
    ),
  )('K5: kontrola n.%s z %j nadal = trafienie', (ext, tresc) => {
    zapisz(`assets/n.${ext}`, tresc);
    expect(pliki()).toEqual([`assets/n.${ext}`]);
  });
});
