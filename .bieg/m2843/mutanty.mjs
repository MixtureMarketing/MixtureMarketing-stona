// MIX-2843: mutanty poprawki paska. Każdy: podmiana dokładnie jednego miejsca, testy celowane,
// przywrócenie pliku. rc testów ≠ 0 = zabity. Uruchamiać z korzenia repo po `npm ci`:
//   node .bieg/m2843/mutanty.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const HOOK = 'hooks/useLivePriceRange.ts';
const LP = 'components/features/calculator/livePrice.ts';
const CEL = [
  'hooks/useLivePriceRange.stall.test.ts',
  'hooks/useLivePriceRange.captcha.test.ts',
  'hooks/useLivePriceRange.expiredToken.test.ts',
  'components/features/calculator/LivePriceBar.test.tsx',
  'components/features/calculator/LivePriceBar.stale.test.tsx',
  'components/features/calculator/LivePriceBar.captcha.test.tsx',
  'components/features/calculator/livePrice.test.ts',
];

const M = [
  ['M1 zawsze nowy token (bez dzielenia)', HOOK,
    'let p = pendingCaptcha.current;',
    'let p: Promise<{ token: string; at: number }> | null = null;'],
  ['M2 anulowane zapytanie zużywa token', HOOK,
    "      if (cancelled) throw new Error('MIX2843_CANCELLED');\n", ''],
  ['M3 bez progu wieku tokenu', HOOK,
    'if (Date.now() - got.at > CAPTCHA_MAX_AGE_MS) return takeCaptcha();',
    'if (false) return takeCaptcha();'],
  ['M4 limit od nowa przy każdej zmianie', HOOK,
    'stallTimer.current ??= setTimeout(',
    'clearTimeout(stallTimer.current);\n      stallTimer.current = setTimeout('],
  ['M5 wynik nie zdejmuje limitu', HOOK,
    '      clearTimeout(stallTimer.current);\n      stallTimer.current = undefined;\n      setState(next);',
    '      setState(next);'],
  ['M6 limit 20 s zamiast 10 s', LP,
    'export const LIVE_PRICE_STALL_MS = 10000;', 'export const LIVE_PRICE_STALL_MS = 20000;'],
  ['M7 błąd tokenu zostaje w pamięci', HOOK,
    '        if (pendingCaptcha.current === p) pendingCaptcha.current = null;\n        throw e;',
    '        throw e;'],
  ['M8 zużyty token zostaje w pamięci', HOOK,
    '      if (pendingCaptcha.current === p) pendingCaptcha.current = null;\n      // Token leżał',
    '      // Token leżał'],
  ['M9 po limicie bez komunikatu', HOOK,
    "setState((s) => (s.status === 'loading' ? { status: 'error', priceRange: null } : s));",
    'setState((s) => s);'],
  ['M10 próg wieku tokenu 400 s', HOOK,
    'const CAPTCHA_MAX_AGE_MS = 240_000;', 'const CAPTCHA_MAX_AGE_MS = 400_000;'],
];

const wyniki = [];
for (const [nazwa, plik, z, na] of M) {
  const orig = fs.readFileSync(plik, 'utf8');
  const n = orig.split(z).length - 1;
  if (n !== 1) {
    wyniki.push(`${nazwa}: BLAD wzorca (${n} wystąpień)`);
    continue;
  }
  fs.writeFileSync(plik, orig.replace(z, na));
  try {
    const r = spawnSync('npx', ['vitest', 'run', ...CEL], { encoding: 'utf8' });
    const out = (r.stdout || '') + (r.stderr || '');
    // eslint-disable-next-line no-control-regex
    const clean = out.replace(/\x1b\[[0-9;]*m/g, '');
    const tests = (clean.match(/Tests\s+[^\n]*/) || ['?'])[0].trim();
    const padly = [...clean.matchAll(/FAIL\s+(\S+) > [^>]+> ([^\n]+)/g)]
      .map((m) => `${m[1].split('/').pop()}: ${m[2].slice(0, 70)}`)
      .filter((v, i, a) => a.indexOf(v) === i)
      .slice(0, 3);
    wyniki.push(`${nazwa}: ${r.status !== 0 ? 'ZABITY' : 'PRZEZYL'} rc=${r.status} | ${tests} | ${padly.join(' ; ')}`);
  } finally {
    fs.writeFileSync(plik, orig);
  }
}
console.log(wyniki.join('\n'));
const zywe = wyniki.filter((w) => !/ZABITY/.test(w)).length;
console.log(`MUTANTY: ${wyniki.length - zywe}/${wyniki.length} zabite`);
process.exit(zywe ? 1 : 0);
