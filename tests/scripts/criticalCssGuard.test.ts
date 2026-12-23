// Strażnik krytycznego CSS (scripts/check-critical-css.mjs): czerwono, gdy strona ma więcej niż
// jedną kopię, zielono przy jednej; strona nieczytelna albo bez krytycznego CSS = czerwono.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const GUARD = path.join(ROOT, 'scripts/check-critical-css.mjs');

// Pierwsze 20 reguł arkusza (jak zmienne motywu i reset): ma je każda kopia krytycznego CSS.
const RULES = Array.from({ length: 18 }, (_, i) => `.r${i}{order:${i}}`).join('');
const HEAD = `.p,.q{gap:0}${RULES}`;
// Reguła numer 21 i dalsze. `.d` dwa razy w arkuszu = dozwolone dwa razy w stronie.
const REST =
  '.a{color:red}.b,.c{color:blue;margin:0}@media (min-width:640px){.a{color:green}}' +
  '.d{top:0}.d{top:0}@keyframes spin{to{transform:rotate(1turn)}}';
const SHEET = HEAD + REST;
// Krytyczny CSS strony: przycięta lista selektorów, bez nieużytych reguł.
const COPY =
  `.p{gap:0}${RULES}.a{color:red}.b{color:blue;margin:0}` +
  '@media (min-width:640px){.a{color:green}}@keyframes spin{to{transform:rotate(1turn)}}';
const LINK =
  '<link rel="preload" href="/assets/i.css" as="style">' +
  '<noscript><link rel="stylesheet" href="/assets/i.css"></noscript>';

const page = (head: string) => `<!doctype html><html><head>${head}</head><body></body></html>`;
const styled = (...css: string[]) => page(css.map((c) => `<style>${c}</style>`).join('') + LINK);
const wide = (digits: number) => `.z{width:${'1'.repeat(digits)}px}`;

let dir: string;
const write = (rel: string, text: string) => {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const run = (target = dir) => {
  const r = spawnSync(process.execPath, [GUARD, target], { encoding: 'utf8' });
  return { rc: r.status, out: r.stdout + r.stderr };
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'critical-css-'));
  write('assets/i.css', SHEET);
  write('index.html', styled(COPY));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const expectGreen = (minor = false) => {
  const { rc, out } = run();
  expect(out).toContain('✅ critical-css: 2 stron, każda z jedną kopią');
  if (minor) expect(out).toContain('1 stron z drobną powtórką reguł');
  else expect(out).not.toContain('drobną powtórką');
  expect(rc).toBe(0);
};
const expectRepeated = () => {
  const { rc, out } = run();
  expect(out).toMatch(/❌ o-nas\/index\.html: powtórzony krytyczny CSS: \d+ reguł/);
  expect(out).toContain('1 z 2 stron z błędem');
  expect(out).not.toContain('❌ index.html');
  expect(rc).toBe(1);
};

describe('zielono: jedna kopia', () => {
  it.each([
    ['jeden <style>', styled(COPY)],
    ['reguła powtórzona już w arkuszu', styled(`${COPY}.d{top:0}.d{top:0}`)],
    ['dwa <style> z różną treścią', styled(HEAD, REST)],
    ['ta sama deklaracja w innym @media', styled(`${COPY}@media print{.r0{order:0}}`)],
    [
      'kopia w <noscript> się nie liczy',
      page(`<style>${COPY}</style><noscript><style>${COPY}</style></noscript>${LINK}`),
    ],
    [
      '<style> w SVG się nie liczy',
      `<style>${COPY}</style>${LINK}<svg><style>${HEAD}</style></svg>`,
    ],
  ])('%s', (_name, html) => {
    write('o-nas/index.html', html);
    expectGreen();
  });

  it.each([
    ['komponent powtarza @keyframes z arkusza', '@keyframes spin{to{transform:rotate(1turn)}}'],
    ['komponent powtarza regułę z @media', '@media (min-width:640px){.a{color:green}}'],
    ['powtórzona reguła numer 21', '.a{color:red}'],
    ['trzecie wystąpienie przy dwóch w arkuszu', '.d{top:0}.d{top:0}.d{top:0}'],
  ])('drobna powtórka: %s', (_name, own) => {
    write('o-nas/index.html', styled(COPY, own));
    expectGreen(true);
  });

  it('powtórki spoza początku arkusza do 1000 B', () => {
    write('assets/i.css', SHEET + wide(980));
    write('o-nas/index.html', styled(COPY + wide(980) + wide(980)));
    expectGreen(true);
  });

  it('reguła z dwóch arkuszy strony może wystąpić dwa razy', () => {
    write('assets/lazy.css', '.p{gap:0}');
    write(
      'o-nas/index.html',
      page(
        `<style>${COPY}.p{gap:0}</style>${LINK}<link rel="stylesheet" href="/assets/lazy.css?v=1">`,
      ),
    );
    expectGreen();
  });
});

describe('czerwono: powtórzony krytyczny CSS', () => {
  it.each([
    ['cała kopia dwa razy w jednym <style>', styled(COPY + COPY)],
    ['kopia w dwóch <style>', styled(COPY, COPY)],
    ['trzy kopie', styled(COPY + COPY + COPY)],
    ['druga kopia z inaczej przyciętą listą selektorów', styled(COPY, '.p,.q{gap:0}')],
    ['druga kopia z innymi odstępami', styled(COPY, '.r0 { order : 0 }')],
    ['druga kopia samego początku', styled(COPY, HEAD)],
    ['powtórzona ostatnia z 20 pierwszych reguł', styled(`${COPY}.r17{order:17}`)],
    ['druga kopia w <body>', `${styled(COPY)}<div><style>${COPY}</style></div>`],
  ])('%s', (_name, html) => {
    write('o-nas/index.html', html);
    expectRepeated();
  });

  it('druga kopia z innymi odstępami przy kombinatorze', () => {
    write('assets/i.css', `.x>.y{top:0}${SHEET}`);
    write('o-nas/index.html', styled(`.x>.y{top:0}${COPY}`, '.x  >  .y{top:0}'));
    expectRepeated();
  });

  it('dwa razy wstawiony mały arkusz trasy', () => {
    write('assets/lazy.css', '.case{display:flex}');
    write(
      'o-nas/index.html',
      page(
        `<style>.case{display:flex}.case{display:flex}${COPY}</style>${LINK}` +
          '<link rel="stylesheet" href="/assets/lazy.css">',
      ),
    );
    expectRepeated();
  });

  it('powtórki spoza początku arkusza cięższe niż 1000 B', () => {
    write('assets/i.css', SHEET + wide(1000));
    write('o-nas/index.html', styled(COPY + wide(1000) + wide(1000)));
    expectRepeated();
  });

  it('podaje liczbę kopii i nadmiar w kB', () => {
    const big = `${COPY}${wide(3000)}`;
    write('assets/i.css', SHEET + wide(3000));
    write('o-nas/index.html', styled(big + big + big));
    expect(run().out).toMatch(/do 3 kopii, \+6\.\d kB/);
  });
});

describe('czerwono: strona bez krytycznego CSS albo nie do sprawdzenia', () => {
  it.each([
    ['bez <style>', page(LINK), 'brak krytycznego CSS\n'],
    ['pusty <style>', styled('  '), 'brak krytycznego CSS\n'],
    ['pusty plik', '', 'brak krytycznego CSS\n'],
    [
      'CSS tylko w <noscript>',
      page(`<noscript><style>${COPY}</style></noscript>${LINK}`),
      'brak krytycznego CSS\n',
    ],
    ['<style> nie z arkusza', styled('.zzz{color:red}'), 'żadna reguła nie pochodzi z arkuszy'],
    ['sam komentarz', styled('/* nic */'), 'żadna reguła nie pochodzi z arkuszy'],
    ['bez arkusza', page(`<style>${COPY}</style>`), 'brak odwołania do arkusza CSS'],
    ['niedomknięty blok', styled('.a{color:red'), 'nie można sparsować krytycznego CSS'],
    [
      'brakujący arkusz',
      page(`<style>${COPY}</style><link rel="stylesheet" href="/assets/no.css">`),
      'nie można odczytać arkusza /assets/no.css',
    ],
    [
      'arkusz spoza dist',
      page(`<style>${COPY}</style><link rel="stylesheet" href="https://x.test/a.css">`),
      'adres spoza dist',
    ],
  ])('%s', (_name, html, reason) => {
    write('o-nas/index.html', html);
    const { rc, out } = run();
    expect(out).toContain('❌ o-nas/index.html: ');
    expect(out).toContain(reason);
    expect(rc).toBe(1);
  });

  it('plik bez prawa odczytu', () => {
    write('o-nas/index.html', styled(COPY));
    fs.chmodSync(path.join(dir, 'o-nas/index.html'), 0);
    const { rc, out } = run();
    expect(out).toContain('❌ o-nas/index.html: nie można odczytać strony');
    expect(rc).toBe(1);
  });

  it('dowiązanie zamiast pliku', () => {
    fs.symlinkSync(path.join(dir, 'brak'), path.join(dir, 'x.html'));
    const { rc, out } = run();
    expect(out).toContain('dowiązanie w dist');
    expect(rc).toBe(1);
  });

  it('dist bez stron', () => {
    fs.renameSync(path.join(dir, 'index.html'), path.join(dir, 'index.txt'));
    const { rc, out } = run();
    expect(out).toContain('brak stron .html');
    expect(rc).toBe(1);
  });

  it('brak katalogu dist', () => {
    const { rc, out } = run(path.join(dir, 'nie-ma'));
    expect(out).toContain('❌ critical-css: ENOENT');
    expect(rc).toBe(1);
  });
});

describe('kryterium 1: !important i końcówka .HTML', () => {
  // Zielone na bazie z natury; czerwienieją po usunięciu `!important` z klucza deklaracji.
  it('kryterium 1: reguła z !important to inna reguła niż bez niego', () => {
    write('o-nas/index.html', styled(`${COPY}.r0{order:0!important}`));
    expectGreen();
  });

  it('kryterium 1: dwie kopie reguły z !important z arkusza to powtórka', () => {
    write('assets/i.css', `.i{top:0!important}${SHEET}`);
    write('o-nas/index.html', styled(`.i{top:0!important}${COPY}`, '.i{top:0 !important}'));
    expectRepeated();
  });

  // Czerwienieją, gdy htmlFiles przestaje sprowadzać nazwę do małych liter.
  it('kryterium 1: strona .HTML z dwiema kopiami jest czerwona', () => {
    write('o-nas/index.HTML', styled(COPY, COPY));
    const { rc, out } = run();
    expect(out).toContain('❌ o-nas/index.HTML: powtórzony krytyczny CSS: 23 reguł, do 2 kopii');
    expect(out).toContain('1 z 2 stron z błędem');
    expect(rc).toBe(1);
  });

  it('kryterium 1: strona .HTML z jedną kopią jest liczona i zielona', () => {
    write('o-nas/index.HTML', styled(COPY));
    expectGreen();
  });
});

describe('kryterium 2: powtórka zawinięta w @media all albo @layer', () => {
  // Obie kopie całe: 23 powtórzone jednostki, po 2 kopie.
  const expectDoubled = () => {
    const { rc, out } = run();
    expect(out).toContain('❌ o-nas/index.html: powtórzony krytyczny CSS: 23 reguł, do 2 kopii');
    expect(out).toContain('1 z 2 stron z błędem');
    expect(out).not.toContain('❌ index.html');
    expect(rc).toBe(1);
  };

  it.each([
    ['@media all', `@media all{${COPY}}`],
    ['@layer x', `@layer x{${COPY}}`],
    ['anonimowy @layer', `@layer{${COPY}}`],
    ['@layer w @media all', `@media all{@layer x{${COPY}}}`],
    ['@media all w @layer', `@layer x{@media all{${COPY}}}`],
    ['@MEDIA ALL wielkimi literami', `@MEDIA ALL{${COPY}}`],
  ])('kryterium 2: druga kopia w %s', (_name, wrapped) => {
    write('o-nas/index.html', styled(COPY, wrapped));
    expectDoubled();
  });

  it.each([
    ['bez warstwy', COPY],
    ['w innej warstwie', `@layer other{${COPY}}`],
    ['w anonimowej warstwie', `@layer{${COPY}}`],
  ])('kryterium 2: arkusz w @layer, druga kopia %s', (_name, second) => {
    write('assets/i.css', `@layer base{${SHEET}}`);
    write('index.html', styled(`@layer base{${COPY}}`));
    write('o-nas/index.html', styled(`@layer base{${COPY}}`, second));
    expectDoubled();
  });

  it('kryterium 2: jedna kopia w @layer jak w arkuszu jest zielona', () => {
    write('assets/i.css', `@layer base{${SHEET}}`);
    write('index.html', styled(`@layer base{${COPY}}`));
    write('o-nas/index.html', styled(`@layer base{${COPY}}`));
    expectGreen();
  });

  it('kryterium 2: ta sama reguła w dwóch warstwach arkusza i wierna kopia są zielone', () => {
    write('assets/i.css', `@layer a{${SHEET}}@layer b{${HEAD}}`);
    write('index.html', styled(`@layer a{${COPY}}@layer b{${HEAD}}`));
    write('o-nas/index.html', styled(`@layer a{${COPY}}@layer b{${HEAD}}`));
    expectGreen();
  });

  it.each(['@media print', '@media not all', '@media (min-width:640px)'])(
    'kryterium 2: %s to nadal inny kontekst',
    (context) => {
      write('o-nas/index.html', styled(COPY, `${context}{${HEAD}}`));
      expectGreen();
    },
  );
});

describe('wpięcie w build', () => {
  it('npm run build woła strażnika po prerenderze, łańcuchem &&', () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(scripts.build).toContain(
      '&& npm run prerender && npm run audit:gate && node scripts/check-critical-css.mjs dist &&',
    );
  });
});
