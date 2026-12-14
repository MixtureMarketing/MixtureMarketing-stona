// MIX-3369: uzupełnienie testów odbioru (katalog nieczytelny, ucieczka \xXX, granice 64-hex, nazwy wzorców).
// Napisy-sekrety składane w biegu testu (gitleaks).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  NIECZYTELNY,
  czytajBezDowiazan,
  skanujKatalog,
  znajdzSekrety,
} from '../../scripts/lib/pomiarySekrety.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mix3369u-'));
const BS = String.fromCharCode(92);
const HEX64 = 'cd34'.repeat(16);

describe('MIX-3369 uzupełnienie', () => {
  it('nazwy wzorców: separator _ daje cf-access-, 64-hex daje HEX64', () => {
    expect(znajdzSekrety(['CF', 'ACCESS', 'CLIENT', 'SECRET'].join('_') + '=1')).toEqual([
      'cf-access-',
    ]);
    expect(znajdzSekrety(`"${HEX64}"`)).toEqual(['HEX64']);
  });
  it('ucieczka \\xXX i potrójne URL', () => {
    expect(znajdzSekrety(`CF${BS}x5fAuthorization=1`)).toEqual(['CF_Authorization']);
    expect(znajdzSekrety('CF%25255FAuthorization=1')).toEqual(['CF_Authorization']);
  });
  it('ciasteczko z separatorem - albo bez separatora', () => {
    expect(znajdzSekrety('CF-Authorization=1')).toEqual(['CF_Authorization']);
    expect(znajdzSekrety('cfauthorization=1')).toEqual(['CF_Authorization']);
  });
  it('czytajBezDowiazan: odczyt przez dowiązanie odmówiony (podmiana pliku w trakcie skanu)', () => {
    const d = tmp();
    const cel = path.join(d, 'cel.json');
    const l = path.join(d, 'link.json');
    fs.writeFileSync(cel, '{"ok":1}');
    fs.symlinkSync(cel, l);
    expect(czytajBezDowiazan(cel)).toBe('{"ok":1}');
    expect(() => czytajBezDowiazan(l)).toThrow();
  });
  it('granice 64-hex: ogon alfanumeryczny po hexie = bliźniak, 65 hex = bliźniak', () => {
    expect(znajdzSekrety(`"${HEX64}Zz"`)).toEqual([]);
    expect(znajdzSekrety(`"${HEX64}0"`)).toEqual([]);
  });
  it('katalog nieczytelny (chmod 000) = trafienie NIECZYTELNY; tylko gdy nie root', () => {
    if (process.getuid?.() === 0) return;
    const d = tmp();
    const k = path.join(d, 'zamkniety');
    fs.mkdirSync(k);
    fs.chmodSync(k, 0);
    let w: { plik: string; wzorce: string[] }[] = [];
    expect(() => {
      w = skanujKatalog(d);
    }).not.toThrow();
    fs.chmodSync(k, 0o700);
    expect(w).toEqual([{ plik: k, wzorce: [NIECZYTELNY] }]);
  });
});
