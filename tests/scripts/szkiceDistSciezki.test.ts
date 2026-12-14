// MIX-3368: K1, build produkcji (przełącznik wyłączony) nie ma żadnego pliku pod
// portfolio/ai-q-plast/. Strażnik zgłasza też ścieżki (także binaria), a wtyczka Vite usuwa je z dist.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { szkiceDistPlugin, usunSzkiceZDist, znajdzSzkice } from '../../scripts/lib/szkiceDist.mjs';

const ROOT = path.resolve(__dirname, '../..');
const FLAGA = 'VITE_MM_REALIZACJA_AIQP';
const FOTO = 'portfolio/ai-q-plast/terminal-928.webp';
let dir: string;

const zapisz = (rel: string, tresc: string | Buffer = '') => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, tresc);
};
const istnieje = (rel: string) => fs.existsSync(path.join(dir, rel));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-sc-'));
  zapisz('index.html', '<html><body>Mixture</body></html>');
  zapisz('assets/app-1.js', 'console.log("ok")');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('znajdzSzkice: ścieżka pliku (K1)', () => {
  it('K1: binarny plik pod portfolio/ai-q-plast/ = trafienie', () => {
    zapisz(FOTO, Buffer.from([0, 1, 2]));
    expect(znajdzSzkice(dir, {})).toEqual([{ plik: FOTO, flaga: FLAGA }]);
  });

  it('K1: ścieżka i treść pasują = jeden wpis na plik', () => {
    zapisz('portfolio/ai-q-plast/index.html', '<h3>AI Q-PLAST</h3>');
    expect(znajdzSzkice(dir, {})).toEqual([
      { plik: 'portfolio/ai-q-plast/index.html', flaga: FLAGA },
    ]);
  });

  it.each(['', '0', 'true', ' 1'])('K1: przełącznik %j = ścieżka nadal trafieniem', (v) => {
    zapisz(FOTO, 'x');
    expect(znajdzSzkice(dir, { [FLAGA]: v })).toEqual([{ plik: FOTO, flaga: FLAGA }]);
  });

  it('K1: przełącznik "1" = brak trafień dla ścieżki', () => {
    zapisz(FOTO, 'x');
    expect(znajdzSzkice(dir, { [FLAGA]: '1' })).toEqual([]);
  });

  it('K1: plik spoza szkicu (portfolio/inna/x.webp) nie jest trafieniem', () => {
    zapisz('portfolio/inna/x.webp', 'x');
    expect(znajdzSzkice(dir, {})).toEqual([]);
  });
});

describe('usunSzkiceZDist (K1)', () => {
  it('K1: usuwa pliki szkicu i puste katalogi, zwraca posortowaną listę', () => {
    zapisz(FOTO);
    zapisz('portfolio/ai-q-plast/b/zdjecie.png');
    zapisz('portfolio/inna/x.webp');
    const usuniete = usunSzkiceZDist(dir, {});
    expect(usuniete).toEqual(['portfolio/ai-q-plast/b/zdjecie.png', FOTO]);
    expect(istnieje('portfolio/ai-q-plast')).toBe(false);
    expect(istnieje('portfolio/inna/x.webp')).toBe(true);
    expect(istnieje('index.html')).toBe(true);
    expect(istnieje('assets/app-1.js')).toBe(true);
  });

  it('K1: brak szkicu = [] i nic nie ruszone', () => {
    zapisz('portfolio/inna/x.webp');
    expect(usunSzkiceZDist(dir, {})).toEqual([]);
    expect(istnieje('portfolio/inna/x.webp')).toBe(true);
  });

  it('K1: przełącznik "1" = nic nie usuwa, zwraca []', () => {
    zapisz(FOTO);
    expect(usunSzkiceZDist(dir, { [FLAGA]: '1' })).toEqual([]);
    expect(istnieje(FOTO)).toBe(true);
  });

  it.each(['', 'true', '0'])('K1: przełącznik %j to wyłączony = usuwa', (v) => {
    zapisz(FOTO);
    expect(usunSzkiceZDist(dir, { [FLAGA]: v })).toEqual([FOTO]);
    expect(istnieje(FOTO)).toBe(false);
  });

  it('K1: po usunięciu strażnik nie zgłasza trafień', () => {
    zapisz(FOTO);
    usunSzkiceZDist(dir, {});
    expect(znajdzSzkice(dir, {})).toEqual([]);
  });
});

describe('szkiceDistPlugin (K1)', () => {
  const uruchom = (env: Record<string, string>) => {
    const w = szkiceDistPlugin(env);
    w.configResolved({ root: path.dirname(dir), build: { outDir: path.basename(dir) } });
    w.closeBundle();
    return w;
  };

  it('K1: kształt wtyczki', () => {
    const w = szkiceDistPlugin({});
    expect(w.name).toBe('szkice-dist');
    expect(w.apply).toBe('build');
    expect(typeof w.configResolved).toBe('function');
    expect(typeof w.closeBundle).toBe('function');
  });

  it('K1: closeBundle usuwa terminal-928.webp z outDir (przełącznik wyłączony)', () => {
    zapisz(FOTO);
    zapisz('portfolio/inna/x.webp');
    uruchom({});
    expect(istnieje(FOTO)).toBe(false);
    expect(istnieje('portfolio/ai-q-plast')).toBe(false);
    expect(istnieje('portfolio/inna/x.webp')).toBe(true);
    expect(istnieje('index.html')).toBe(true);
  });

  it('K1: przełącznik "1" = wtyczka nie usuwa zdjęcia', () => {
    zapisz(FOTO);
    uruchom({ [FLAGA]: '1' });
    expect(istnieje(FOTO)).toBe(true);
  });

  it('K1: vite.config.ts importuje wtyczkę i dodaje ją do plugins', () => {
    const src = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    expect(src).toMatch(
      /import\s*\{[^}]*\bszkiceDistPlugin\b[^}]*\}\s*from\s*'\.\/scripts\/lib\/szkiceDist\.mjs'/,
    );
    const plugins = src.slice(src.indexOf('plugins: ['));
    expect(plugins).toContain('szkiceDistPlugin(env)');
  });
});

describe('prawdziwe public/ (K1, lista plików dist bez pełnego buildu)', () => {
  const lista = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(d, e.name);
      return e.isDirectory() ? lista(p).map((r) => `${e.name}/${r}`) : [e.name];
    });

  it('K1: public/ ma terminal-928.webp; po usunSzkiceZDist kopia bez portfolio/ai-q-plast/', () => {
    const pliki = lista(path.join(ROOT, 'public'));
    expect(pliki).toContain(FOTO);
    for (const rel of pliki) zapisz(rel);
    const usuniete = usunSzkiceZDist(dir, {});
    expect(usuniete).toContain(FOTO);
    const po = lista(dir);
    expect(po.filter((p) => p.startsWith('portfolio/ai-q-plast/'))).toEqual([]);
    expect(istnieje('portfolio/ai-q-plast')).toBe(false);
    expect(po).toContain('assets/app-1.js');
  });

  it('K1: z przełącznikiem "1" kopia public/ zachowuje terminal-928.webp', () => {
    const pliki = lista(path.join(ROOT, 'public'));
    for (const rel of pliki) zapisz(rel);
    expect(usunSzkiceZDist(dir, { [FLAGA]: '1' })).toEqual([]);
    expect(istnieje(FOTO)).toBe(true);
  });
});
