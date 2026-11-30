// MIX-2418: straz listy pelnej kontroli (.agentic/testy-zawsze). Pelna kontrola czyta liste z COMMITA i ten test
// biegnie w jej linii vitest na tej samej migawce, wiec commit, ktory wycina seo-gate z linii build albo regule
// vitest-prog z linii vitest, daje czerwona pelna kontrole.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LISTA = path.resolve(__dirname, '../../.agentic/testy-zawsze');
const linie = fs
  .readFileSync(LISTA, 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l !== '' && !l.startsWith('#'));

const SEO_GATE = 'node scripts/seo-gate.js dist > "$TMPDIR/seo-gate.out"';
const SEO_GREP = 'grep -qE "seo-gate: [1-9][0-9]* stron" "$TMPDIR/seo-gate.out"';

describe('lista pelnej kontroli (.agentic/testy-zawsze)', () => {
  it('ma 4 linie polecen (lint, tsc, vitest, build)', () => {
    expect(linie).toHaveLength(4);
  });

  it('linia build: seo-gate po krokach apply, potem grep jego efektu, potem size-limit', () => {
    const build = linie.filter((l) => l.includes('npx vite build'));
    expect(build).toHaveLength(1);
    const b = build[0]!;
    const poz = (s: string) => b.indexOf(s);
    expect(poz(': > "$TMPDIR/seo-gate.out"')).toBeGreaterThan(-1);
    expect(poz(': > "$TMPDIR/seo-gate.out"')).toBeLessThan(poz('npx vite build'));
    expect(poz('node scripts/apply-artykuly-sprzedaz-build.mjs')).toBeGreaterThan(
      poz('npx vite build'),
    );
    expect(poz(SEO_GATE)).toBeGreaterThan(poz('node scripts/apply-artykuly-sprzedaz-build.mjs'));
    expect(poz(SEO_GREP)).toBeGreaterThan(poz(SEO_GATE));
    expect(poz('npx size-limit')).toBeGreaterThan(poz(SEO_GREP));
  });

  it('linia vitest: konczy sie regula vitest-prog z liczbowym progiem', () => {
    const vitest = linie.filter((l) => l.includes('npx vitest run'));
    expect(vitest).toHaveLength(1);
    expect(vitest[0]).toMatch(/--reporter=json --outputFile\.json="\$TMPDIR\/vitest\.json"/);
    expect(vitest[0]).toMatch(/&& node scripts\/vitest-prog\.mjs "\$TMPDIR\/vitest\.json" [0-9]+$/);
  });

  it('zadna linia nie udaje braku Chrome ani nie gasi bledu', () => {
    for (const l of linie) {
      expect(l).not.toMatch(/PUPPETEER_EXECUTABLE_PATH/);
      expect(l).not.toMatch(/\|\|\s*(true|:)/);
      expect(l).not.toMatch(/;\s*(true|:)\s*$/);
    }
  });
});
