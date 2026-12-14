// MIX-3368: formy ataku na ścieżki szkicu w dist (po testach odbioru, plik dopisany razem z
// poprawką): ścieżka normalizowana jak treść (pełna szerokość, %XX), dowiązanie do katalogu.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { usunSzkiceZDist, znajdzSzkice } from '../../scripts/lib/szkiceDist.mjs';

let dir: string;

const zapisz = (rel: string) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.from([0x52, 0x49, 0x46, 0x46]));
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-formy-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<html>ok</html>');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('ścieżka szkicu: formy ataku (K1)', () => {
  it.each([
    'portfolio/ai-ｑ-plast/x.webp',
    'portfolio/ai-q%2Dplast/x.webp',
    'portfolio/ai-q&#45;plast/x.webp',
    'portfolio/ai-q‑plast/x.webp',
  ])('K1: %s = trafienie strażnika i usunięcie z dist', (rel) => {
    zapisz(rel);
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: rel, flaga: 'VITE_MM_REALIZACJA_AIQP' }]);
    expect(usunSzkiceZDist(dir, {})).toEqual([rel]);
    expect(fs.existsSync(path.join(dir, rel))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'portfolio'))).toBe(false);
  });

  it('K1: plik za dowiązaniem do katalogu usunięty, dowiązanie zostaje (bez wyjątku)', () => {
    const zew = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-zew-'));
    try {
      fs.mkdirSync(path.join(zew, 'ai-q-plast'));
      fs.writeFileSync(path.join(zew, 'ai-q-plast/t.webp'), 'x');
      fs.symlinkSync(zew, path.join(dir, 'neutralny'));
      expect(znajdzSzkice(dir, {}).map((t) => t.plik)).toEqual(['neutralny/ai-q-plast/t.webp']);
      expect(usunSzkiceZDist(dir, {})).toEqual(['neutralny/ai-q-plast/t.webp']);
      expect(fs.lstatSync(path.join(dir, 'neutralny')).isSymbolicLink()).toBe(true);
      expect(fs.readdirSync(zew)).toEqual([]);
    } finally {
      fs.rmSync(zew, { recursive: true, force: true });
    }
  });
});
