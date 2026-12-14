// MIX-2787: strażnik szkiców w dist. Treść realizacji za przełącznikiem nie może trafić do buildu
// z wyłączonym przełącznikiem (AI Q-PLAST nigdy na produkcję przed zgodą Jakuba). Sprawdzamy
// pliki tekstowe dist (JS, HTML, XML, TXT, JSON, CSS, _redirects, _headers).
import fs from 'node:fs';
import path from 'node:path';

/** Szkic: przełącznik i wzorzec nazw, których nie wolno mieć w dist bez przełącznika. */
export const SZKICE = Object.freeze([
  Object.freeze({
    flaga: 'VITE_MM_REALIZACJA_AIQP',
    wzorzec: /q-plast|proto-plast|repo-mix1275/i,
  }),
]);

const TEKSTOWE = /\.(m?js|html?|xml|txt|json|css|map)$|^_(redirects|headers)$/i;

/** Pliki tekstowe w katalogu (rekurencyjnie), ścieżki względne, posortowane. */
export function plikiTekstowe(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (TEKSTOWE.test(e.name)) out.push(path.relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * Trafienia: lista `{ plik, flaga }` dla każdego szkicu z wyłączonym przełącznikiem (tylko '1'
 * włącza) i pliku, którego treść pasuje do wzorca. Pusta lista = dist czysty.
 */
export function znajdzSzkice(dir, env) {
  const aktywne = SZKICE.filter((s) => env[s.flaga] !== '1');
  if (aktywne.length === 0) return [];
  const trafienia = [];
  for (const plik of plikiTekstowe(dir)) {
    const tekst = fs.readFileSync(path.join(dir, plik), 'utf8');
    for (const s of aktywne) if (s.wzorzec.test(tekst)) trafienia.push({ plik, flaga: s.flaga });
  }
  return trafienia;
}
