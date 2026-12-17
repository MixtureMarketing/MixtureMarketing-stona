// MIX-2787: strażnik szkiców w dist. Treść realizacji za przełącznikiem nie może trafić do buildu
// z wyłączonym przełącznikiem (AI Q-PLAST nigdy na produkcję przed zgodą Jakuba).
// MIX-3367: allowlista binariów — czytamy KAŻDY plik dist poza znanymi binarnymi (obrazy, fonty,
// media), także .svg, .webmanifest, .cjs, pliki bez rozszerzenia i nieznane; tekst normalizujemy
// (UTF-16, NUL, ucieczki JS/URL, encje HTML, NFKC) i szukamy nazwy z dowolnym separatorem
// (`q[\W_]{0,3}plast`); pusty dist (zero plików) = błąd (fail-closed).
// MIX-3376: znaki niewidoczne (Cf: miękki łącznik, ZWSP, łącznik słów; `&shy;`, `<wbr>`) usuwane
// także WEWNĄTRZ słowa; encje i ucieczki dekodowane w pętli (`&amp;#45;`); osobne warianty tekstu
// z rozkodowanymi ucieczkami CSS (`\2d `, `\51 `) i ze sklejonymi literałami JS (`"Q"+"-PLAST"`);
// granica słowa przed `q`/`proto`, po nazwie nie `plastik`/`plastyk`/`plastic` (bez fałszywych
// alarmów na `FAQ: plastik`, `?q=plastik`, `protoplasta`).
import fs from 'node:fs';
import path from 'node:path';

/** Szkic: przełącznik i wzorzec nazw, których nie wolno mieć w dist bez przełącznika. */
export const SZKICE = Object.freeze([
  Object.freeze({
    flaga: 'VITE_MM_REALIZACJA_AIQP',
    // `ai` + q (identyfikator `aiQPlast`) albo samodzielne q (nie `FAQ`, `Iraq`, `faq_`); po `plast`
    // nie `ik`/`yk`/`ic`/`yc`/`yz` (plastik, plastyka, plastics, plastyczny). Proto-Plast: z
    // separatorem albo łącznie jako całe słowo (nie `protoplasta`, `protoplasty`).
    wzorzec:
      /(?:ai[\W_]{0,3}q|(?<![\p{L}\p{N}])q)[\W_]{0,3}plast(?![iy][kcz])|(?<![\p{L}\p{N}])proto(?:[\W_]{1,3}plast|plast(?![\p{L}\p{N}]))|repo[\W_]{0,3}mix[\W_]{0,3}1275/iu,
  }),
]);

/** Znane binaria (allowlista plików, których NIE czytamy). Wszystko inne jest czytane. */
const BINARNE =
  /\.(webp|png|jpe?g|gif|avif|ico|bmp|tiff?|heic|woff2?|ttf|otf|eot|mp4|webm|mov|m4v|ogv|mp3|ogg|oga|wav|flac|aac|m4a|opus)$/i;

/**
 * Wszystkie pliki katalogu (rekurencyjnie, za dowiązaniami do katalogów; pętla dowiązań odcięta
 * przez realpath, zerwane dowiązanie = wyjątek), ścieżki względne, posortowane.
 */
function wszystkiePliki(dir) {
  const out = [];
  const odwiedzone = new Set();
  const walk = (d) => {
    const real = fs.realpathSync(d);
    if (odwiedzone.has(real)) return;
    odwiedzone.add(real);
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = e.isSymbolicLink() ? fs.statSync(p) : e;
      if (st.isDirectory()) walk(p);
      else out.push(path.relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

/** Pliki do sprawdzenia: wszystkie poza znanymi binarnymi. */
export function plikiTekstowe(dir) {
  return wszystkiePliki(dir).filter((p) => !BINARNE.test(path.basename(p)));
}

const znak = (kod) => (kod <= 0x10ffff ? String.fromCodePoint(kod) : ' ');

/** Bufor → tekst: BOM UTF-16 LE/BE, inaczej UTF-8; bez znaków NUL (UTF-16 bez BOM). */
export function dekoduj(buf) {
  let tekst;
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    tekst = buf.subarray(2).toString('utf16le');
  } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const sw = Buffer.from(buf.subarray(2, buf.length - (buf.length % 2)));
    tekst = sw.swap16().toString('utf16le');
  } else {
    tekst = buf.toString('utf8');
  }
  return tekst.replace(/\0/g, '');
}

/** Encje nazwane bez szerokości (usuwane); pozostałe encje nazwane zamieniane na spację. */
const ENCJE_ZEROWE = new Set(['shy', 'zerowidthspace', 'zwsp', 'zwnj', 'zwj', 'nobreak', 'wbr']);

/** Jedna runda: ucieczki JS (\uXXXX, \u{X}, \xXX), URL (%XX), encje numeryczne, `&amp;` → `&`. */
const rundaDekodowania = (t) =>
  t
    .replace(/\\u\{([0-9a-f]{1,6})\}/gi, (_, h) => znak(parseInt(h, 16)))
    .replace(/\\u([0-9a-f]{4})/gi, (_, h) => znak(parseInt(h, 16)))
    .replace(/\\x([0-9a-f]{2})/gi, (_, h) => znak(parseInt(h, 16)))
    .replace(/%([0-9a-f]{2})/gi, (_, h) => znak(parseInt(h, 16)))
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_, h) => znak(parseInt(h, 16)))
    .replace(/&#([0-9]{1,7});?/g, (_, d) => znak(parseInt(d, 10)))
    .replace(/&amp;/gi, '&');

/**
 * Normalizacja przed wzorcem: dekodowanie w pętli (do 4 rund: podwójne kodowanie `&amp;#45;`,
 * `%252D`), encje nazwane (bez szerokości → nic, reszta → spacja), `<wbr>` → nic, NFKC (pełna
 * szerokość → ASCII), na końcu usunięcie znaków formatu Cf (miękki łącznik, ZWSP, łącznik słów, BOM).
 */
export function normalizuj(tekst) {
  let t = tekst;
  for (let i = 0; i < 4; i++) {
    const nast = rundaDekodowania(t);
    if (nast === t) break;
    t = nast;
  }
  return t
    .replace(/&([a-z][a-z0-9]*);/gi, (_, n) => (ENCJE_ZEROWE.has(n.toLowerCase()) ? '' : ' '))
    .replace(/<wbr\s*\/?>/gi, '')
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '');
}

/** Ucieczki CSS: `\` + 1-6 cyfr szesnastkowych + opcjonalnie jeden biały znak (`\2d `, `\51 `). */
export const dekodujCss = (t) =>
  t.replace(/\\([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?/gi, (_, h) => znak(parseInt(h, 16)));

/** Sklejanie literałów JS: `"Q"+"-PLAST"`, `'Q-' + 'PLAST'`, `` `Q-PL`+`AST` `` → jeden literał. */
export const sklejLiteraly = (t) => t.replace(/["'`]\s*\+\s*["'`]/g, '');

/**
 * Warianty tekstu (trafienie, gdy pasuje KTÓRYKOLWIEK): sam tekst, z rozkodowanymi ucieczkami CSS,
 * ze sklejonymi literałami i z obiema zmianami; każdy znormalizowany. Osobne warianty, bo dekodowanie
 * CSS w kodzie JS (np. `\b`, `\d` w wyrażeniach regularnych) mogłoby zasłonić nazwę.
 */
export function warianty(tekst) {
  const css = dekodujCss(tekst);
  return [...new Set([tekst, css, sklejLiteraly(tekst), sklejLiteraly(css)].map(normalizuj))];
}

/**
 * Trafienia: lista `{ plik, flaga }` dla każdego szkicu z wyłączonym przełącznikiem (tylko '1'
 * włącza) i pliku, którego treść (w którymkolwiek wariancie, MIX-3376) albo ścieżka względna
 * (MIX-3368: także binaria, np. zdjęcie z public/ pod portfolio/ai-q-plast/) pasuje do wzorca.
 * Plik najwyżej raz na szkic. Pusta lista = dist czysty. Pusty dist (zero plików, także
 * binarnych) = wyjątek niezależnie od przełącznika.
 */
export function znajdzSzkice(dir, env) {
  const pliki = wszystkiePliki(dir);
  if (pliki.length === 0) throw new Error(`pusty katalog dist (0 plikow): ${dir}`);
  const aktywne = SZKICE.filter((s) => env[s.flaga] !== '1');
  if (aktywne.length === 0) return [];
  const tekstowe = new Set(plikiTekstowe(dir));
  const trafienia = [];
  for (const plik of pliki) {
    const teksty = tekstowe.has(plik)
      ? warianty(dekoduj(fs.readFileSync(path.join(dir, plik))))
      : [];
    for (const s of aktywne) {
      if (s.wzorzec.test(sciezkaDoWzorca(plik)) || teksty.some((t) => s.wzorzec.test(t))) {
        trafienia.push({ plik, flaga: s.flaga });
      }
    }
  }
  return trafienia;
}

const sciezkaPosix = (plik) => plik.split(path.sep).join('/');
// Ścieżka przed wzorcem jak treść: %XX, encje, NFKC (formy ataku MIX-3368: pełna szerokość, %2D).
const sciezkaDoWzorca = (plik) => normalizuj(sciezkaPosix(plik));

/**
 * MIX-3368: Vite kopiuje public/ do dist w całości, więc zdjęcie szkicu
 * (public/portfolio/ai-q-plast/terminal-928.webp) trafiało do produkcji. Usuwa z dist każdy plik
 * szkicu z wyłączonym przełącznikiem, którego ścieżka względna pasuje do wzorca, i katalogi, które
 * po tym zostały puste. Zwraca posortowaną listę usuniętych plików (ścieżki względne, `/`).
 */
export function usunSzkiceZDist(dir, env) {
  const aktywne = SZKICE.filter((s) => env[s.flaga] !== '1');
  if (aktywne.length === 0) return [];
  const usuniete = [];
  for (const plik of wszystkiePliki(dir)) {
    if (!aktywne.some((s) => s.wzorzec.test(sciezkaDoWzorca(plik)))) continue;
    fs.rmSync(path.join(dir, plik));
    usuniete.push(sciezkaPosix(plik));
    // Puste katalogi w górę do dist; dowiązanie (pliki zebrane za nim) zostaje nietknięte.
    let d = path.dirname(path.join(dir, plik));
    while (path.relative(dir, d) !== '' && !fs.lstatSync(d).isSymbolicLink()) {
      if (fs.readdirSync(d).length > 0) break;
      fs.rmdirSync(d);
      d = path.dirname(d);
    }
  }
  return usuniete.sort();
}

/**
 * MIX-3368: wtyczka Vite (vite.config.ts): po zapisaniu buildu usuwa pliki szkiców z outDir.
 * @param {Record<string, string | undefined>} env
 * @returns {{ name: string, apply: 'build',
 *   configResolved(cfg: { root: string, build: { outDir: string } }): void,
 *   closeBundle(): void }}
 */
export function szkiceDistPlugin(env) {
  let outDir;
  return {
    name: 'szkice-dist',
    apply: 'build',
    configResolved(cfg) {
      outDir = path.resolve(cfg.root, cfg.build.outDir);
    },
    closeBundle() {
      for (const p of usunSzkiceZDist(outDir, env)) console.log(`szkice: usuniety z dist ${p}`);
    },
  };
}
