/**
 * MIX-2554 r3: żadne dane Cloudflare Access w plikach pomiarów (tests/__pomiary__/).
 *  - znajdzSekrety(tekst)      → nazwy trafionych wzorców (ciasteczka Access, nagłówek cf-access-*, JWT, 64-hex)
 *  - skanujKatalog(katalog)    → [{ plik, wzorce }] dla każdego pliku z trafieniem (rekurencyjnie)
 *  - oczyscLighthouse(lhr)     → kopia raportu Lighthouse bez nagłówków/ciasteczek i bez napisów-sekretów;
 *                                undefined, gdy sam korzeń jest wpisem z danymi Access (nie zapisywać)
 * Moduł niczego nie wypisuje; zwraca tylko nazwy wzorców, nigdy trafionej treści.
 * MIX-3369: separator `-` albo `_` (CF_ACCESS_CLIENT_SECRET), kodowania JSON (\uXXXX, \xXX) i URL (%XX,
 * także wielokrotne), sam 64-znakowy hex (kształt sekretu usługi Access), fail-closed w skanie
 * (dowiązanie, wpis specjalny, plik albo katalog nieczytelny = trafienie NIECZYTELNY).
 * MIX-3377: odczyt nie blokuje się na FIFO ani urządzeniu (O_NONBLOCK + fstat); archiwum (rozszerzenie
 * albo sygnatura) = ARCHIWUM; plik inny niż tekst UTF-8 (także z bajtem NUL) = NIE_UTF8, chyba że ma
 * rozszerzenie i sygnaturę z jawnej listy DOZWOLONE_BINARNE (treść takiego pliku i tak jest skanowana);
 * ciasteczka Access CF_AppSession i CF_Binding jak CF_Authorization.
 * MIX-2761: wpis nazwa-wartość (obiekt z polem name/key/header albo para [nazwa, wartość]) z trafioną
 * nazwą albo nazwą cookie/set-cookie znika w całości, bo wartość bywa nieprzezroczysta.
 */
import fs from 'node:fs';
import path from 'node:path';

export const WZORCE = [
  { nazwa: 'CF_Authorization', re: /CF[-_]?Authorization/i },
  { nazwa: 'CF_AppSession', re: /CF[-_]?AppSession/i },
  { nazwa: 'CF_Binding', re: /CF[-_]?Binding/i },
  { nazwa: 'cf-access-', re: /cf[-_]access[-_]/i },
  { nazwa: 'JWT', re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { nazwa: 'HEX64', re: /(?<![A-Za-z0-9])[0-9A-Fa-f]{64}(?![A-Za-z0-9])/ },
];
export const NIECZYTELNY = 'NIECZYTELNY';
export const ARCHIWUM = 'ARCHIWUM';
export const NIE_UTF8 = 'NIE_UTF8';

// PNG z listy dozwolonej: po sygnaturze tylko chunki z jawnej listy (bez skompresowanych tekstów
// zTXt/iTXt/iCCP i chunków nieznanych), pierwszy IHDR, a plik kończy się dokładnie na IEND
// (nic doklejonego, np. zip albo gzip). Treść chunków i tak skanuje znajdzSekrety.
const CHUNKI_PNG = new Set(
  'IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB sBIT bKGD pHYs tIME tEXt'.split(' '),
);
export function pngBezDoklejen(buf) {
  let o = 8;
  let pierwszy = true;
  while (o + 12 <= buf.length) {
    const dl = buf.readUInt32BE(o);
    const typ = buf.toString('latin1', o + 4, o + 8);
    if (!CHUNKI_PNG.has(typ) || (pierwszy && typ !== 'IHDR')) return false;
    pierwszy = false;
    o += 12 + dl;
    if (typ === 'IEND') return dl === 0 && o === buf.length;
  }
  return false;
}

// Jawna lista plików binarnych dozwolonych w pomiarach: rozszerzenie → sygnatura na początku
// i kontrola budowy całego pliku.
export const DOZWOLONE_BINARNE = Object.freeze({
  '.png': Object.freeze({
    sygnatura: Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    budowa: pngBezDoklejen,
  }),
});

const ROZSZERZENIA_ARCHIWOW = new Set(
  ['zip', 'gz', 'tgz', 'tar', 'bz2', 'tbz2', 'xz', 'txz', 'zst', 'br', '7z', 'rar', 'jar'].map(
    (r) => `.${r}`,
  ),
);
// [przesunięcie, bajty] sygnatur archiwów i strumieni skompresowanych.
const SYGNATURY_ARCHIWOW = [
  [0, [0x50, 0x4b, 0x03, 0x04]], // zip (np. Playwright trace.zip)
  [0, [0x50, 0x4b, 0x05, 0x06]], // pusty zip
  [0, [0x50, 0x4b, 0x07, 0x08]], // zip dzielony
  [0, [0x1f, 0x8b]], // gzip
  [0, [0x42, 0x5a, 0x68]], // bzip2
  [0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]], // xz
  [0, [0x28, 0xb5, 0x2f, 0xfd]], // zstd
  [0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]], // 7z
  [0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]], // rar
  [257, [0x75, 0x73, 0x74, 0x61, 0x72]], // tar (ustar)
];
const zaczynaSie = (buf, od, bajty) =>
  buf.length >= od + bajty.length && bajty.every((b, i) => buf[od + i] === b);
const UTF8 = new TextDecoder('utf-8', { fatal: true });

// Trafienia z samego rodzaju pliku (nazwa i bajty), bez wzorców treści.
export function rodzajPliku(nazwa, buf) {
  const ext = path.extname(String(nazwa)).toLowerCase();
  if (
    ROZSZERZENIA_ARCHIWOW.has(ext) ||
    SYGNATURY_ARCHIWOW.some(([o, b]) => zaczynaSie(buf, o, b))
  ) {
    return [ARCHIWUM];
  }
  const dozw = Object.hasOwn(DOZWOLONE_BINARNE, ext) ? DOZWOLONE_BINARNE[ext] : null;
  if (dozw && zaczynaSie(buf, 0, dozw.sygnatura)) return dozw.budowa(buf) ? [] : [NIE_UTF8];
  if (buf.includes(0)) return [NIE_UTF8];
  try {
    UTF8.decode(buf);
  } catch {
    return [NIE_UTF8];
  }
  return [];
}

// Jeden krok dekodowania ucieczek JSON/JS i URL; powtarzany, aż tekst przestanie się zmieniać.
const ODKODUJ = /\\u([0-9A-Fa-f]{4})|\\x([0-9A-Fa-f]{2})|%([0-9A-Fa-f]{2})/g;
const MAKS_KROKOW = 5;

export function warianty(tekst) {
  const w = [tekst];
  let t = tekst;
  for (let i = 0; i < MAKS_KROKOW; i++) {
    const n = t.replace(ODKODUJ, (_, u, x, p) => String.fromCharCode(parseInt(u ?? x ?? p, 16)));
    if (n === t) break;
    w.push(n);
    t = n;
  }
  return w;
}

export function znajdzSekrety(tekst) {
  const w = warianty(String(tekst));
  return WZORCE.filter((wz) => w.some((t) => wz.re.test(t))).map((wz) => wz.nazwa);
}

// Odczyt bez dowiązań i bez blokowania na FIFO/urządzeniu: O_NONBLOCK, potem fstat musi dać zwykły plik.
export function czytajBajtyBezDowiazan(p) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(p, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error('pomiarySekrety: to nie jest zwykły plik');
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function czytajBezDowiazan(p) {
  return czytajBajtyBezDowiazan(p).toString('latin1');
}

// Trafienia dla jednego pliku: rodzaj (archiwum, nie-UTF-8) i wzorce treści; błąd odczytu = NIECZYTELNY.
export function sprawdzPlik(p) {
  let buf;
  try {
    buf = czytajBajtyBezDowiazan(p);
  } catch {
    return [NIECZYTELNY];
  }
  return [...rodzajPliku(p, buf), ...znajdzSekrety(buf.toString('latin1'))];
}

export function skanujKatalog(katalog) {
  const wynik = [];
  const idz = (k) => {
    let wpisy;
    try {
      wpisy = fs.readdirSync(k, { withFileTypes: true });
    } catch {
      wynik.push({ plik: k, wzorce: [NIECZYTELNY] });
      return;
    }
    for (const e of wpisy) {
      const p = path.join(k, e.name);
      if (e.isDirectory()) idz(p);
      else if (!e.isFile()) wynik.push({ plik: p, wzorce: [NIECZYTELNY] });
      else {
        const wzorce = sprawdzPlik(p);
        if (wzorce.length) wynik.push({ plik: p, wzorce });
      }
    }
  };
  idz(katalog);
  return wynik.sort((a, b) => a.plik.localeCompare(b.plik));
}

// Klucze, które w raporcie Lighthouse niosą nagłówki żądań/odpowiedzi albo ciasteczka.
export const KLUCZE_NAGLOWKOW =
  /^(extraHeaders|headers|rawHeaders|headersText|requestHeaders|requestHeadersText|responseHeaders|responseHeadersText|cookies?|set-cookie)$/i;
export const ZASTAPIENIE = '[USUNIETO-MIX2554]';

// Pola wpisu nazwa-wartość i nazwy nagłówków, których wartość to ciasteczka.
const POLA_NAZWY = /^(name|key|header)$/i;
const NAZWY_CIASTECZEK = /^(set-)?cookie$/i;
const USUN = Symbol('usun');

function nazwaTrafiona(n) {
  if (typeof n !== 'string') return false;
  return warianty(n).some((t) => NAZWY_CIASTECZEK.test(t.trim())) || znajdzSekrety(n).length > 0;
}

export function oczyscLighthouse(lhr) {
  const czysc = (v) => {
    if (typeof v === 'string') return znajdzSekrety(v).length ? ZASTAPIENIE : v;
    if (Array.isArray(v)) {
      if (v.length === 2 && nazwaTrafiona(v[0])) return USUN;
      return v.map(czysc).filter((x) => x !== USUN);
    }
    if (v && typeof v === 'object') {
      if (Object.entries(v).some(([k, w]) => POLA_NAZWY.test(k) && nazwaTrafiona(w))) return USUN;
      const o = {};
      for (const [k, w] of Object.entries(v)) {
        if (KLUCZE_NAGLOWKOW.test(k) || znajdzSekrety(k).length) continue;
        const c = czysc(w);
        if (c !== USUN) o[k] = c;
      }
      return o;
    }
    return v;
  };
  const wynik = czysc(lhr);
  return wynik === USUN ? undefined : wynik;
}
