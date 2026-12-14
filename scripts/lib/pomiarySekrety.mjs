/**
 * MIX-2554 r3: żadne dane Cloudflare Access w plikach pomiarów (tests/__pomiary__/).
 *  - znajdzSekrety(tekst)      → nazwy trafionych wzorców (ciasteczko Access, nagłówek cf-access-*, JWT, 64-hex)
 *  - skanujKatalog(katalog)    → [{ plik, wzorce }] dla każdego pliku z trafieniem (rekurencyjnie)
 *  - oczyscLighthouse(lhr)     → kopia raportu Lighthouse bez nagłówków/ciasteczek i bez napisów-sekretów
 * Moduł niczego nie wypisuje; zwraca tylko nazwy wzorców, nigdy trafionej treści.
 * MIX-3369: separator `-` albo `_` (CF_ACCESS_CLIENT_SECRET), kodowania JSON (\uXXXX, \xXX) i URL (%XX,
 * także wielokrotne), sam 64-znakowy hex (kształt sekretu usługi Access), fail-closed w skanie
 * (dowiązanie, wpis specjalny, plik albo katalog nieczytelny = trafienie NIECZYTELNY).
 */
import fs from 'node:fs';
import path from 'node:path';

export const WZORCE = [
  { nazwa: 'CF_Authorization', re: /CF[-_]?Authorization/i },
  { nazwa: 'cf-access-', re: /cf[-_]access[-_]/i },
  { nazwa: 'JWT', re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { nazwa: 'HEX64', re: /(?<![A-Za-z0-9])[0-9A-Fa-f]{64}(?![A-Za-z0-9])/ },
];
export const NIECZYTELNY = 'NIECZYTELNY';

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

export function czytajBezDowiazan(p) {
  const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    return fs.readFileSync(fd, 'latin1');
  } finally {
    fs.closeSync(fd);
  }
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
        let wzorce;
        try {
          wzorce = znajdzSekrety(czytajBezDowiazan(p));
        } catch {
          wzorce = [NIECZYTELNY];
        }
        if (wzorce.length) wynik.push({ plik: p, wzorce });
      }
    }
  };
  idz(katalog);
  return wynik.sort((a, b) => a.plik.localeCompare(b.plik));
}

// Klucze, które w raporcie Lighthouse niosą nagłówki żądań/odpowiedzi albo ciasteczka.
export const KLUCZE_NAGLOWKOW = /^(extraHeaders|headers|requestHeaders|responseHeaders|cookies?|set-cookie)$/i;
export const ZASTAPIENIE = '[USUNIETO-MIX2554]';

export function oczyscLighthouse(lhr) {
  const czysc = (v) => {
    if (typeof v === 'string') return znajdzSekrety(v).length ? ZASTAPIENIE : v;
    if (Array.isArray(v)) return v.map(czysc);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, w] of Object.entries(v)) {
        if (KLUCZE_NAGLOWKOW.test(k) || znajdzSekrety(k).length) continue;
        o[k] = czysc(w);
      }
      return o;
    }
    return v;
  };
  return czysc(lhr);
}
