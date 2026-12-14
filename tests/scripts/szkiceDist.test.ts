// MIX-2787: strażnik szkiców w dist (scripts/check-szkice-dist.mjs). Z wyłączonym przełącznikiem
// AI Q-PLAST treść szkicu w dist = błąd buildu; z włączonym (Preview) = brak sprawdzania.
// Test odbioru K2 (MIX-2886): build produkcji (przełącznik wyłączony) bez tekstu AI Q-PLAST w dist.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SZKICE, plikiTekstowe, znajdzSzkice } from '../../scripts/lib/szkiceDist.mjs';

const ROOT = path.resolve(__dirname, '../..');
let dir: string;

const zapisz = (rel: string, tresc: string | Buffer) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, tresc);
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'szkice-'));
  zapisz('index.html', '<html><body>Mixture</body></html>');
  zapisz('assets/app-1.js', 'console.log("ok")');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('znajdzSzkice', () => {
  it('czysty dist = 0 trafień przy wyłączonym przełączniku', () => {
    expect(znajdzSzkice(dir, {})).toEqual([]);
  });

  it.each([
    ['assets/caseStudyService-x.js', 'title:"AI Q-PLAST: system AI dla wtryskarek"'],
    ['portfolio/index.html', '<h3>AI Q-PLAST</h3>'],
    ['sitemap.xml', '<loc>https://x/portfolio/ai-q-plast/</loc>'],
    ['llms.txt', 'AI Proto-Plast P.S.A.'],
    ['assets/a.js', '_id:"repo-mix1275-ai-q-plast"'],
    ['_redirects', '/x /portfolio/ai-q-plast/ 301'],
  ])('wyłączony: %s z treścią szkicu = trafienie', (plik, tresc) => {
    zapisz(plik, tresc);
    expect(znajdzSzkice(dir, {})).toEqual([{ plik, flaga: 'VITE_MM_REALIZACJA_AIQP' }]);
  });

  it.each([
    ['assets/b.js', 'ai Q-Plast'],
    ['deep/x/y/z.html', 'Q-PLAST'],
    ['assets/app.js.map', '"x":"q-plast"'],
  ])('forma ataku: %s (%s) = trafienie', (plik, tresc) => {
    zapisz(plik, tresc);
    expect(znajdzSzkice(dir, {}).map((t) => t.plik)).toEqual([plik]);
  });

  it.each(['', '0', 'true', ' 1'])('przełącznik %j to nadal wyłączony (allowlista "1")', (v) => {
    zapisz('assets/a.js', 'AI Q-PLAST');
    expect(znajdzSzkice(dir, { VITE_MM_REALIZACJA_AIQP: v })).toHaveLength(1);
  });

  it('włączony ("1", Preview) = brak sprawdzania', () => {
    zapisz('assets/a.js', 'AI Q-PLAST');
    expect(znajdzSzkice(dir, { VITE_MM_REALIZACJA_AIQP: '1' })).toEqual([]);
  });

  it('pliki binarne (zdjęcia, fonty) nie są czytane', () => {
    zapisz('portfolio/ai-q-plast/terminal-928.webp', Buffer.from('AI Q-PLAST'));
    expect(plikiTekstowe(dir)).toEqual(['assets/app-1.js', 'index.html']);
    expect(znajdzSzkice(dir, {})).toEqual([]);
  });

  it('ogólny przykład wtryskarki bez nazwy produktu (strona usługi AI) nie jest trafieniem', () => {
    zapisz('assets/ai.js', 'Gdy na wtryskarce pojawia się wada wypraski');
    expect(znajdzSzkice(dir, {})).toEqual([]);
  });

  it('lista szkiców zamrożona i zawiera AI Q-PLAST', () => {
    expect(Object.isFrozen(SZKICE)).toBe(true);
    expect(SZKICE.map((s) => s.flaga)).toEqual(['VITE_MM_REALIZACJA_AIQP']);
  });
});

describe('scripts/check-szkice-dist.mjs (rc)', () => {
  const uruchom = (env: Record<string, string>) =>
    spawnSync(process.execPath, ['scripts/check-szkice-dist.mjs', `--dist=${dir}`], {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? '', ...env },
      encoding: 'utf8',
    });

  it('czysty dist = rc 0', () => {
    expect(uruchom({}).status).toBe(0);
  });
  it('treść szkicu przy wyłączonym przełączniku = rc 1 z nazwą pliku', () => {
    zapisz('assets/x.js', 'AI Q-PLAST');
    const r = uruchom({});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('assets/x.js');
  });
  it('treść szkicu przy włączonym przełączniku = rc 0', () => {
    zapisz('assets/x.js', 'AI Q-PLAST');
    expect(uruchom({ VITE_MM_REALIZACJA_AIQP: '1' }).status).toBe(0);
  });
  it('brak katalogu dist = rc 1 (fail-closed)', () => {
    expect(uruchom({}).status).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(uruchom({}).status).toBe(1);
  });
});

describe('package.json: strażnik w buildzie zaraz po vite build', () => {
  it('„build” zaczyna się od vite build && node scripts/check-szkice-dist.mjs', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(
      pkg.scripts.build.startsWith('vite build && node scripts/check-szkice-dist.mjs &&'),
    ).toBe(true);
  });
});
