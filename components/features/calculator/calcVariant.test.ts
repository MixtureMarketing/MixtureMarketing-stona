// MIX-2793: przełącznik VITE_MM_CALC_VARIANTS (tylko `1`), parametr `?wariant=a|b|c` (dokładnie,
// bez przycinania, pierwsza wartość wygrywa) i wpis w ci.yml (1 tylko dla celu preview).
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { isCalcVariantsEnabled, readCalcVariant, variantUi } from './calcVariant';
import { calcUi } from './calcUi';

afterEach(() => vi.unstubAllEnvs());

describe('MIX-2793 isCalcVariantsEnabled', () => {
  it('włącza tylko "1"', () => {
    expect(isCalcVariantsEnabled('1')).toBe(true);
    for (const v of ['', undefined, null, 'true', 'TRUE', '0', ' 1', '1 ', 1, true])
      expect(isCalcVariantsEnabled(v)).toBe(false);
  });

  it('domyślnie czyta VITE_MM_CALC_VARIANTS (brak/puste = wyłączony)', () => {
    vi.stubEnv('VITE_MM_CALC_VARIANTS', '');
    expect(isCalcVariantsEnabled()).toBe(false);
    vi.stubEnv('VITE_MM_CALC_VARIANTS', '1');
    expect(isCalcVariantsEnabled()).toBe(true);
  });

  it('nie dziedziczy innych przełączników (VITE_MM_CALC_NEW_UI=1 nie włącza wariantów)', () => {
    vi.stubEnv('VITE_MM_CALC_VARIANTS', '');
    vi.stubEnv('VITE_MM_CALC_NEW_UI', '1');
    vi.stubEnv('VITE_MM_LIVE_PRICE_BAR', '1');
    expect(isCalcVariantsEnabled()).toBe(false);
    expect(readCalcVariant('?wariant=a')).toBeNull();
  });
});

describe('MIX-2793 readCalcVariant', () => {
  it.each(['a', 'b', 'c'] as const)('?wariant=%s → wariant', (v) => {
    expect(readCalcVariant(`?wariant=${v}`, true)).toBe(v);
    expect(readCalcVariant(`?x=1&wariant=${v}`, true)).toBe(v);
  });

  it.each(['A', 'B', 'd', '', ' a', 'a ', 'ab', '%20a', 'a%00', '1'])(
    '?wariant=%j → null',
    (raw) => {
      expect(readCalcVariant(`?wariant=${raw}`, true)).toBeNull();
    },
  );

  it('brak parametru, pusty adres, inny parametr → null', () => {
    expect(readCalcVariant('', true)).toBeNull();
    expect(readCalcVariant('?', true)).toBeNull();
    expect(readCalcVariant('?wariantx=a', true)).toBeNull();
    expect(readCalcVariant('?Wariant=a', true)).toBeNull();
  });

  it('wyłączony przełącznik + ?wariant=a → null', () => {
    expect(readCalcVariant('?wariant=a', false)).toBeNull();
    vi.stubEnv('VITE_MM_CALC_VARIANTS', '');
    expect(readCalcVariant('?wariant=a')).toBeNull();
    vi.stubEnv('VITE_MM_CALC_VARIANTS', '1');
    expect(readCalcVariant('?wariant=a')).toBe('a');
  });

  it('powtórzony parametr: wygrywa pierwsza wartość', () => {
    expect(readCalcVariant('?wariant=b&wariant=a', true)).toBe('b');
    expect(readCalcVariant('?wariant=x&wariant=a', true)).toBeNull();
  });
});

describe('MIX-2793 variantUi', () => {
  it('każdy wariant ma pełny zestaw klas nowego wyglądu i cele dotyku ≥ 48 px', () => {
    const keys = Object.keys(calcUi(true)).sort();
    for (const v of ['a', 'b', 'c'] as const) {
      const ui = variantUi(v);
      expect(Object.keys(ui).sort()).toEqual(keys);
      expect(ui.newUi).toBe(true);
      for (const k of ['optionBtn', 'btnPrimary', 'btnBack', 'btnSecondary', 'input'] as const)
        expect(ui[k]).toMatch(/\bmin-h-1[2-4]\b/);
    }
  });

  it('B (biała karta): bez primary (#61b6de) i bez szarości z index.css', () => {
    const b = Object.values(variantUi('b'))
      .filter((x) => typeof x === 'string')
      .join(' ');
    expect(b).not.toMatch(/(^|[\s:])(text|border|bg)-primary\b/);
    expect(b).not.toMatch(/text-gray-(300|400|500)\b/);
  });
});

describe('MIX-2793 ci.yml: VITE_MM_CALC_VARIANTS tylko w Preview', () => {
  const ci = fs.readFileSync(path.join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  const lines = ci.split('\n');
  const idx = lines.findIndex((l) => /^\s+VITE_MM_CALC_VARIANTS:/.test(l));

  /** Wartość wyrażenia `${{ steps.target.outputs.target == '<cel>' && '1' || '' }}` dla celu. */
  const evaluate = (expr: string, target: string): string => {
    const m = /^\$\{\{ steps\.target\.outputs\.target == '([a-z]+)' && '1' \|\| '' \}\}$/.exec(
      expr,
    );
    if (!m) throw new Error(`nieznana postać wyrażenia: ${expr}`);
    return target === m[1] ? '1' : '';
  };

  it('wpis jest raz, obok VITE_MM_CALC_NEW_UI, z tym samym wcięciem', () => {
    expect(lines.filter((l) => /^\s+VITE_MM_CALC_VARIANTS:/.test(l))).toHaveLength(1);
    expect(lines[idx - 1]).toMatch(/^\s+VITE_MM_CALC_NEW_UI:/);
    expect(lines[idx].match(/^\s+/)![0]).toBe(lines[idx - 1].match(/^\s+/)![0]);
  });

  it('wyrażenie daje "1" tylko dla preview (prod i PR = "")', () => {
    const m = /^\s+VITE_MM_CALC_VARIANTS: (\$\{\{.*?\}\})\s*(#.*)?$/.exec(lines[idx]);
    expect(m).not.toBeNull();
    const expr = m![1];
    expect(evaluate(expr, 'preview')).toBe('1');
    expect(evaluate(expr, 'prod')).toBe('');
    expect(evaluate(expr, 'none')).toBe('');
    expect(evaluate(expr, '')).toBe('');
  });

  it('wyrażenie prod albo stała "1" = odrzucone (negatywna noga)', () => {
    expect(evaluate("${{ steps.target.outputs.target == 'prod' && '1' || '' }}", 'preview')).toBe(
      '',
    );
    expect(() => evaluate("'1'", 'preview')).toThrow('nieznana postać wyrażenia');
  });
});
