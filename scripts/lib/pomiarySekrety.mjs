/**
 * MIX-2554 r3: żadne dane Cloudflare Access w plikach pomiarów (tests/__pomiary__/).
 *  - znajdzSekrety(tekst)      → nazwy trafionych wzorców (ciasteczko Access, nagłówek cf-access-*, JWT)
 *  - skanujKatalog(katalog)    → [{ plik, wzorce }] dla każdego pliku z trafieniem (rekurencyjnie)
 *  - oczyscLighthouse(lhr)     → kopia raportu Lighthouse bez nagłówków/ciasteczek i bez napisów-sekretów
 * Moduł niczego nie wypisuje; zwraca tylko nazwy wzorców, nigdy trafionej treści.
 */
import fs from 'node:fs';
import path from 'node:path';

export const WZORCE = [
  { nazwa: 'CF_Authorization', re: /CF_Authorization/i },
  { nazwa: 'cf-access-', re: /cf-access-/i },
  { nazwa: 'JWT', re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
];

export function znajdzSekrety(tekst) {
  return WZORCE.filter((w) => w.re.test(tekst)).map((w) => w.nazwa);
}

export function skanujKatalog(katalog) {
  const wynik = [];
  const idz = (k) => {
    for (const e of fs.readdirSync(k, { withFileTypes: true })) {
      const p = path.join(k, e.name);
      if (e.isDirectory()) idz(p);
      else if (e.isFile()) {
        const wzorce = znajdzSekrety(fs.readFileSync(p, 'latin1'));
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
