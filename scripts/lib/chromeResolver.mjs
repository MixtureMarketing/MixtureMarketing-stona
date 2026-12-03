// MIX-2554 r2 (R2-1): wybór Chrome/Chromium dla Lighthouse na hoście Linux bez przeglądarki
// pobranej przez puppeteer. Kolejność: $CHROME_PATH → puppeteer.executablePath() (gdy plik istnieje)
// → @puppeteer/browsers install chrome@stable do pamięci w repo (.cache/chrome/, gitignore)
// → systemowe google-chrome-stable / google-chrome / chromium / chromium-browser z PATH.
// Czysta funkcja z wstrzykiwanymi zależnościami (testy: tests/scripts/chromeResolver.test.ts).

export const ZRODLA = Object.freeze(['env', 'puppeteer', 'install', 'system']);
export const SYSTEM_NAMES = Object.freeze([
  'google-chrome-stable',
  'google-chrome',
  'chromium',
  'chromium-browser',
]);

/** Kandydaci systemowi: każda nazwa w każdym katalogu PATH (kolejność PATH, potem nazw). */
export function systemCandidates(pathVar) {
  const dirs = String(pathVar ?? '')
    .split(':')
    .filter((d) => d.startsWith('/'));
  const out = [];
  for (const n of SYSTEM_NAMES) for (const d of dirs) out.push(`${d.replace(/\/+$/, '')}/${n}`);
  return out;
}

/** Lista źródeł z env CHROME_RESOLVE_ZRODLA (np. "env,system"); puste/nieznane = wszystkie. */
export function zrodlaZEnv(v) {
  const z = String(v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => ZRODLA.includes(x));
  return z.length ? z : [...ZRODLA];
}

function krotko(e) {
  return String(e?.message ?? e)
    .split('\n')[0]
    .slice(0, 120);
}

/**
 * @param {object} d
 * @param {Record<string,string|undefined>} d.env
 * @param {(p:string)=>boolean} d.isExec  plik istnieje i jest wykonywalny
 * @param {()=>Promise<string|null>|string|null} d.puppeteerPath
 * @param {()=>Promise<string|null>|string|null} d.install
 * @param {string[]} [d.zrodla]
 * @returns {Promise<{path:string|null, source:string|null, tried:string[]}>}
 */
export async function resolveChrome(d) {
  const tried = [];
  const zr = d.zrodla ?? [...ZRODLA];
  const ok = (p) => typeof p === 'string' && p !== '' && d.isExec(p);
  for (const z of zr) {
    if (z === 'env') {
      const p = String(d.env?.CHROME_PATH ?? '').trim();
      if (!p) tried.push('CHROME_PATH (puste)');
      else if (ok(p)) return { path: p, source: 'CHROME_PATH', tried };
      else tried.push(`CHROME_PATH=${p} (brak pliku wykonywalnego)`);
    } else if (z === 'puppeteer') {
      try {
        const p = await d.puppeteerPath();
        if (ok(p)) return { path: p, source: 'puppeteer', tried };
        tried.push(`puppeteer ${p || '(brak ścieżki)'} (brak pliku)`);
      } catch (e) {
        tried.push(`puppeteer (${krotko(e)})`);
      }
    } else if (z === 'install') {
      try {
        const p = await d.install();
        if (ok(p)) return { path: p, source: '@puppeteer/browsers', tried };
        tried.push(`@puppeteer/browsers install chrome@stable (${p || 'brak ścieżki'})`);
      } catch (e) {
        tried.push(`@puppeteer/browsers install chrome@stable (${krotko(e)})`);
      }
    } else if (z === 'system') {
      const c = systemCandidates(d.env?.PATH);
      const hit = c.find((p) => d.isExec(p));
      if (hit) return { path: hit, source: 'system', tried };
      tried.push(`systemowe ${SYSTEM_NAMES.join('/')} w PATH (brak)`);
    }
  }
  return { path: null, source: null, tried };
}
