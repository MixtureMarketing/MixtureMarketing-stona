// Strażnik po buildzie: każda strona w dist/ ma mieć krytyczny CSS w JEDNEJ kopii.
//
// Po co: prerender potrafił przetwarzać Beasties stronę, która już miała wstawiony krytyczny CSS
// (podgląd oddawał gotową stronę główną jako powłokę kolejnych tras). Kopie doklejały się do tego
// samego <style>, a build był zielony i strony wychodziły cięższe o kilkadziesiąt kB.
//
// Reguła: pojedyncza kopia krytycznego CSS jest wycinkiem arkuszy, do których strona linkuje.
// Para (selektor, deklaracje) w tym samym kontekście at-rule, która występuje w <style> częściej
// niż w tych arkuszach (i więcej niż raz), to powtórka. Porównywana jest treść, nie liczba
// znaczników <style>. Opakowania `@media all` i `@layer` (także zagnieżdżone, bez względu na
// wielkość liter) nie należą do kontekstu, tak samo w arkuszu i w <style>. Czerwono, gdy powtarza
// się któraś z pierwszych ANCHOR_UNITS reguł arkusza (zmienne motywu i reset: ma je każda kopia)
// albo powtórki ważą ponad MAX_MINOR_BYTES.
// Drobniejsze powtórki są dozwolone: komponenty z własnym <style> potrafią zadeklarować tę samą
// @keyframes co arkusz (Beasties zlewa to w jeden znacznik).
//
// Fail-closed: strona nieczytelna, bez krytycznego CSS, bez arkusza albo z CSS, którego nie da
// się sparsować = czerwono. Brak jakiejkolwiek strony = czerwono.
//
// Użycie: node scripts/check-critical-css.mjs [katalog dist]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import postcss from 'postcss';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
export const ANCHOR_UNITS = 20;
export const MAX_MINOR_BYTES = 1000;

/** Treść znaczników <style> i adresy arkuszy strony (bez zawartości <noscript>). */
export function readPage(html) {
  const styles = [];
  const sheets = new Set();
  const stack = [parse(html)];
  while (stack.length > 0) {
    const node = stack.pop();
    const attr = (name) => node.attrs?.find((a) => a.name === name)?.value ?? '';
    if (node.nodeName === 'style' && node.namespaceURI === HTML_NS) {
      styles.push(node.childNodes.map((c) => c.value ?? '').join(''));
    }
    if (node.nodeName === 'link') {
      const rel = attr('rel').toLowerCase().split(/\s+/);
      const isSheet =
        rel.includes('stylesheet') || (rel.includes('preload') && attr('as') === 'style');
      if (isSheet && attr('href')) sheets.add(attr('href'));
    }
    // Od końca na stos, żeby <style> wyszły w kolejności dokumentu.
    for (let i = (node.childNodes?.length ?? 0) - 1; i >= 0; i--) stack.push(node.childNodes[i]);
  }
  return { styles, sheets: [...sheets] };
}

const squash = (text) =>
  String(text)
    .replace(/\s+/g, ' ')
    .replace(/ ?([>+~,:]) ?/g, '$1')
    .trim();

const ownDeclarations = (node) =>
  (node.nodes ?? [])
    .filter((n) => n.type === 'decl')
    .map((d) => `${d.prop}:${squash(d.value)}${d.important ? '!important' : ''}`)
    .join(';');

/** `@media all` i `@layer` nie odróżniają jednostek: kopia zawinięta w nie to nadal kopia. */
const isTransparent = (atRule) => {
  const name = atRule.name.toLowerCase();
  return name === 'layer' || (name === 'media' && squash(atRule.params).toLowerCase() === 'all');
};

/**
 * Obchodzi arkusz i pyta `keep(klucz)` o każdą jednostkę (kontekst, selektor, deklaracje).
 * Jednostki, dla których `keep` zwróci false, są z drzewa usuwane (do policzenia nadmiaru bajtów).
 * Selektory liczone są osobno, bo Beasties przycina listy selektorów różnie w każdej kopii.
 */
function scan(container, context, keep) {
  for (const node of [...(container.nodes ?? [])]) {
    if (node.type === 'rule') {
      const declarations = ownDeclarations(node);
      const nested = node.nodes.some((n) => n.type !== 'decl' && n.type !== 'comment');
      if (declarations) {
        const left = node.selectors.filter((s) =>
          keep(JSON.stringify([context, squash(s), declarations])),
        );
        if (nested) scan(node, [...context, squash(node.selector)], keep);
        else if (left.length === 0) node.remove();
        else if (left.length < node.selectors.length) node.selectors = left;
      } else if (nested) {
        scan(node, [...context, squash(node.selector)], keep);
      }
    } else if (node.type === 'atrule') {
      const name = `@${node.name} ${squash(node.params)}`;
      if (!node.nodes) {
        if (!keep(JSON.stringify([context, name, '']))) node.remove();
        continue;
      }
      const declarations = ownDeclarations(node);
      const hadNodes = node.nodes.length > 0;
      if (declarations && !keep(JSON.stringify([context, name, declarations]))) {
        node.remove();
        continue;
      }
      scan(node, isTransparent(node) ? context : [...context, name], keep);
      if (hadNodes && node.nodes.length === 0) node.remove();
    }
  }
}

/** Liczy jednostki arkusza, a jego pierwsze ANCHOR_UNITS dopisuje do `anchors`. */
function countUnits(css, counts, anchors) {
  let index = 0;
  scan(postcss.parse(css), [], (key) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (index++ < ANCHOR_UNITS) anchors.add(key);
    return true;
  });
}

/**
 * @param {string} html
 * @param {(href: string) => string} readSheet treść arkusza spod adresu; rzuca, gdy go nie ma
 * @returns {{ problem: string | null, repeated: number, copies: number, extraBytes: number, inlineBytes: number }}
 */
export function checkPage(html, readSheet) {
  const result = { problem: null, repeated: 0, minor: 0, copies: 0, extraBytes: 0, inlineBytes: 0 };
  const fail = (problem) => ({ ...result, problem });
  const { styles, sheets } = readPage(html);
  const css = styles.join('\n');
  result.inlineBytes = Buffer.byteLength(css);
  if (!css.trim()) return fail('brak krytycznego CSS');
  if (sheets.length === 0) return fail('brak odwołania do arkusza CSS');

  const source = new Map();
  const anchors = new Set();
  for (const href of sheets) {
    try {
      countUnits(readSheet(href), source, anchors);
    } catch (err) {
      return fail(`nie można odczytać arkusza ${href} (${err.message})`);
    }
  }

  let root;
  try {
    root = postcss.parse(css);
  } catch (err) {
    return fail(`nie można sparsować krytycznego CSS (${err.reason ?? err.message})`);
  }
  const seen = new Map();
  const excess = new Set();
  let fromSheets = 0;
  const before = Buffer.byteLength(root.toString());
  scan(root, [], (key) => {
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    const inSource = source.get(key) ?? 0;
    if (inSource > 0) fromSheets++;
    const allowed = Math.max(1, inSource);
    result.copies = Math.max(result.copies, Math.ceil(count / allowed));
    if (count <= allowed) return true;
    excess.add(key);
    return false;
  });
  if (fromSheets === 0) return fail('brak krytycznego CSS (żadna reguła nie pochodzi z arkuszy)');
  if (excess.size > 0) {
    result.extraBytes = before - Buffer.byteLength(root.toString());
    const copy = [...excess].some((key) => anchors.has(key));
    if (!copy && result.extraBytes <= MAX_MINOR_BYTES) {
      result.minor = excess.size;
      return result;
    }
    result.repeated = excess.size;
    return fail(
      `powtórzony krytyczny CSS: ${excess.size} reguł, do ${result.copies} kopii, ` +
        `+${(result.extraBytes / 1000).toFixed(1)} kB`,
    );
  }
  return result;
}

/** Wszystkie pliki .html pod katalogiem. Dowiązań nie ma w poprawnym dist/, więc są błędem. */
function htmlFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return htmlFiles(file);
    if (entry.isSymbolicLink()) throw new Error(`dowiązanie w dist: ${file}`);
    return entry.name.toLowerCase().endsWith('.html') ? [file] : [];
  });
}

/** @returns {{ pages: Array<{ file: string } & ReturnType<typeof checkPage>> }} */
export function checkDist(distDir) {
  const cache = new Map();
  const readSheet = (href) => {
    const clean = href.split(/[?#]/)[0];
    if (!clean.startsWith('/') || clean.startsWith('//')) throw new Error('adres spoza dist');
    if (!cache.has(clean)) cache.set(clean, fs.readFileSync(path.join(distDir, clean), 'utf8'));
    return cache.get(clean);
  };
  const pages = htmlFiles(distDir)
    .sort()
    .map((file) => {
      const name = path.relative(distDir, file);
      try {
        return { file: name, ...checkPage(fs.readFileSync(file, 'utf8'), readSheet) };
      } catch (err) {
        return { file: name, problem: `nie można odczytać strony (${err.message})` };
      }
    });
  return { pages };
}

function main(distDir) {
  let pages;
  try {
    ({ pages } = checkDist(distDir));
  } catch (err) {
    console.error(`❌ critical-css: ${err.message}`);
    return 1;
  }
  if (pages.length === 0) {
    console.error(`❌ critical-css: brak stron .html w ${distDir}`);
    return 1;
  }
  const bad = pages.filter((p) => p.problem);
  for (const page of bad) console.error(`❌ ${page.file}: ${page.problem}`);
  if (bad.length > 0) {
    console.error(`❌ critical-css: ${bad.length} z ${pages.length} stron z błędem`);
    return 1;
  }
  console.log(`✅ critical-css: ${pages.length} stron, każda z jedną kopią krytycznego CSS`);
  const minor = pages.filter((p) => p.minor > 0);
  if (minor.length > 0) {
    console.log(`ℹ️ ${minor.length} stron z drobną powtórką reguł (<style> komponentów)`);
  }
  return 0;
}

const isMain =
  !!process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) process.exitCode = main(path.resolve(process.argv[2] ?? 'dist'));
