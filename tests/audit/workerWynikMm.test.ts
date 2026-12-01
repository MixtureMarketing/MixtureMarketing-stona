// MIX-2448 (Z8): kontrakty Workera dobowego pomiaru (workers/wynik-mm): ten sam klient PSI co
// run_audit (zero kopii), konfiguracja (cron raz na dobę, binding CACHE jak w Pages, sekret tylko
// z nazwy), objęcie przez tsc i vitest.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const KORZEN = path.resolve(__dirname, '../..');
const czytaj = (rel: string) => readFileSync(path.join(KORZEN, rel), 'utf8');

/** Pliki .ts (bez testów) katalogu, rekurencyjnie, jako ścieżki względne od korzenia. */
function zrodla(rel: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(path.join(KORZEN, rel), { withFileTypes: true })) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...zrodla(p));
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('workers/wynik-mm — ten sam klient PSI co run_audit', () => {
  const worker = zrodla('workers/wynik-mm');

  it('worker ma pliki źródłowe', () => {
    expect(worker).toContain('workers/wynik-mm/index.ts');
  });

  it('(−) w workers/ nie ma adresu PSI ani własnego fetchPSI', () => {
    for (const p of zrodla('workers')) {
      const t = czytaj(p);
      expect(t, p).not.toMatch(/pagespeedonline/i);
      expect(t, p).not.toMatch(/function\s+fetchPSI|const\s+fetchPSI\s*=/);
      expect(t, p).not.toMatch(/runPagespeed/i);
    }
  });

  it('worker importuje fetchPSI z modułu funkcji _psi, a run_audit z tego samego pliku', () => {
    expect(czytaj('workers/wynik-mm/index.ts')).toMatch(
      /import\s*\{[^}]*\bfetchPSI\b[^}]*\}\s*from\s*'\.\.\/\.\.\/functions\/api\/audit\/_psi'/,
    );
    expect(czytaj('functions/api/audit/run_audit.ts')).toMatch(
      /import\s*\{[^}]*\bfetchPSI\b[^}]*\}\s*from\s*'\.\/_psi'/,
    );
  });

  it('worker liczy wynik tą samą calculateScore co run_audit (moduł _pomiar)', () => {
    expect(czytaj('workers/wynik-mm/index.ts')).toMatch(
      /import\s*\{[^}]*\bcalculateScore\b[^}]*\}\s*from\s*'\.\.\/\.\.\/functions\/api\/audit\/_pomiar'/,
    );
    expect(czytaj('functions/api/audit/run_audit.ts')).toMatch(
      /import\s*\{[^}]*\bcalculateScore\b[^}]*\}\s*from\s*'\.\/_pomiar'/,
    );
  });

  it('adres PSI i definicje fetchPSI/calculateScore żyją w jednym miejscu (functions/)', () => {
    const wszystkie = zrodla('functions/api').concat(zrodla('workers'));
    const z = (re: RegExp) => wszystkie.filter((p) => re.test(czytaj(p)));
    expect(z(/pagespeedonline/i)).toEqual(['functions/api/audit/_psi.ts']);
    expect(z(/function\s+fetchPSI\b/)).toEqual(['functions/api/audit/_psi.ts']);
    expect(z(/function\s+calculateScore\b/)).toEqual(['functions/api/audit/_pomiar.ts']);
  });
});

describe('workers/wynik-mm/wrangler.toml', () => {
  const toml = czytaj('workers/wynik-mm/wrangler.toml');
  const glowny = czytaj('wrangler.toml');
  const bezKomentarzy = toml
    .split('\n')
    .filter((w) => !w.trim().startsWith('#'))
    .join('\n');

  it('nazwa, wejście i cron raz na dobę (pięć pól, godzina i minuta stałe)', () => {
    expect(bezKomentarzy).toMatch(/^name = "mixture-wynik-mm"$/m);
    expect(bezKomentarzy).toMatch(/^main = "index\.ts"$/m);
    const cron = /crons\s*=\s*\["([^"]+)"\]/.exec(bezKomentarzy)?.[1] ?? '';
    const pola = cron.split(' ');
    expect(pola).toHaveLength(5);
    expect(pola[0]).toMatch(/^\d+$/);
    expect(pola[1]).toMatch(/^\d+$/);
    expect(pola.slice(2)).toEqual(['*', '*', '*']);
  });

  it('binding CACHE wskazuje tę samą przestrzeń KV co Pages', () => {
    const idPages = /binding = "CACHE"\s*\nid = "([0-9a-f]{32})"/.exec(glowny)?.[1];
    const idWorkera = /binding = "CACHE"\s*\nid = "([0-9a-f]{32})"/.exec(bezKomentarzy)?.[1];
    expect(idPages).toBeTruthy();
    expect(idWorkera).toBe(idPages);
  });

  it('sekret tylko z nazwy (GOOGLE_BACKEND_KEY jak w run_audit), bez wartości', () => {
    expect(czytaj('functions/api/audit/run_audit.ts')).toContain('GOOGLE_BACKEND_KEY: string');
    expect(czytaj('workers/wynik-mm/index.ts')).toContain('GOOGLE_BACKEND_KEY: string');
    expect(toml).toContain('GOOGLE_BACKEND_KEY');
    expect(bezKomentarzy).not.toMatch(/GOOGLE_BACKEND_KEY/);
    expect(bezKomentarzy).not.toMatch(/\[vars\]/);
    expect(bezKomentarzy).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
  });
});

describe('workers/** w kontrolach jakości', () => {
  it('functions/tsconfig.json (tsc w CI) obejmuje workers/**, ale bez testów', () => {
    const tsconfig = czytaj('functions/tsconfig.json');
    expect(tsconfig).toContain('"../workers/**/*.ts"');
    expect(tsconfig).toContain('"../workers/**/*.test.ts"');
    expect(czytaj('.github/workflows/ci.yml')).toContain(
      'npx tsc --noEmit -p functions/tsconfig.json',
    );
  });

  it('vitest zbiera testy z workers/ (include **/*.test.{ts,tsx}, workers poza exclude)', () => {
    const vite = czytaj('vite.config.ts');
    expect(vite).toContain("include: ['**/*.test.{ts,tsx}']");
    const exclude = /exclude:\s*\[([^\]]*)\]/.exec(vite)?.[1] ?? '';
    expect(exclude).not.toContain('workers');
  });
});
