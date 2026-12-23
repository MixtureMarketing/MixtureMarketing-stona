/**
 * MIX-3842 K5: w plikach klienta zbudowanej strony nie ma promptu systemowego ani fraz strażników czatu.
 *
 * Zwykły vitest sprawdza tylko sam strażnik (na plikach próbnych, bez budowy). Zbudowaną stronę sprawdza
 * po budowie to polecenie (brak katalogu albo brak w nim strony i skryptów = czerwone):
 *   MM_CZAT_DIST=dist npx vitest run tests/asystent/dist.test.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { instrukcjaJezyka } from 'asystent-rdzen';
import { afterAll, describe, expect, it } from 'vitest';
import USTAWIENIA from '@/functions/api/_asystent/ustawienia';

const BINARNE = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|pdf|zip|gz|br)$/i;
/** Krótsze kawałki promptu („Zasady:”) mogą trafić w zwykłe treści strony. */
const NAJKROTSZY = 25;

/** Minifikator może zapisać polskie litery jako \uXXXX albo \xXX; porównujemy po zdekodowaniu. */
const norma = (t: string) =>
  t
    .replace(
      /\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi,
      (_m, a: string, u: string, x: string) => String.fromCodePoint(parseInt(a ?? u ?? x, 16)),
    )
    .replace(/\\[nrt]|\s+/g, ' ')
    .toLowerCase();

const zdania = `${USTAWIENIA.prompt}\n${instrukcjaJezyka()}`
  .split(/\n|(?<=[.!?:])\s+/)
  .map((z) => z.replace(/^-\s*/, '').trim())
  .filter((z) => z.length >= NAJKROTSZY);
const frazy = USTAWIENIA.straze.reguly.flatMap((r) => r.frazy);
const ZAKAZANE = [...new Set([...zdania, ...frazy])];

function przeszukaj(katalog: string): { pliki: number; trafienia: string[] } {
  const pliki = fs
    .readdirSync(katalog, { recursive: true, encoding: 'utf8' })
    .filter((p) => !BINARNE.test(p) && fs.statSync(path.join(katalog, p)).isFile());
  if (!pliki.some((p) => p.endsWith('.html')) || !pliki.some((p) => p.endsWith('.js'))) {
    throw new Error(`to nie jest zbudowana strona: ${katalog}`);
  }
  const igly = ZAKAZANE.map((z) => [z, norma(z)] as const);
  const trafienia = pliki.flatMap((p) => {
    const tresc = norma(fs.readFileSync(path.join(katalog, p), 'utf8'));
    return igly.filter(([, igla]) => tresc.includes(igla)).map(([z]) => `${p}: ${z}`);
  });
  return { pliki: pliki.length, trafienia };
}

const probne: string[] = [];
/** Katalog jak po budowie: strona i jeden skrypt z podaną treścią. */
function strona(skrypt: string): string {
  const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'czat-dist-'));
  probne.push(katalog);
  fs.mkdirSync(path.join(katalog, 'assets'));
  fs.writeFileSync(path.join(katalog, 'index.html'), '<!doctype html><title>Strona</title>');
  fs.writeFileSync(path.join(katalog, 'assets', 'uruchom-x.js'), skrypt);
  return katalog;
}
// Tylko własne katalogi próbne tego biegu.
afterAll(() => probne.forEach((k) => fs.rmSync(k, { recursive: true, force: true })));

const escape = (t: string) =>
  [...t]
    .map((c) => (c.charCodeAt(0) < 128 ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`))
    .join('');

describe('strażnik zbudowanej strony', () => {
  it('lista zakazanych obejmuje wszystkie frazy strażników i prompt', () => {
    expect(frazy.length).toBeGreaterThanOrEqual(8);
    expect(zdania.length).toBeGreaterThanOrEqual(10);
    expect(zdania.some((z) => USTAWIENIA.prompt.startsWith(z))).toBe(true);
  });

  it('czysta strona: zero trafień', () => {
    expect(przeszukaj(strona('const powitanie="Cześć! W czym mogę pomóc?"')).trafienia).toEqual([]);
  });

  it.each(ZAKAZANE)('wstawione do skryptu jest wykryte: %s', (z) => {
    expect(przeszukaj(strona(`const x=${JSON.stringify(z)}`)).trafienia).toContain(
      `assets/uruchom-x.js: ${z}`,
    );
  });

  it('wykrywa cały prompt jako jeden napis, zapis \\uXXXX i wielkie litery', () => {
    for (const skrypt of [
      JSON.stringify(USTAWIENIA.prompt),
      escape(JSON.stringify(USTAWIENIA.prompt)),
      JSON.stringify(USTAWIENIA.prompt.toUpperCase()),
    ]) {
      const zPromptu = zdania.filter((z) => USTAWIENIA.prompt.includes(z));
      expect(zPromptu.length).toBeGreaterThanOrEqual(10);
      // Fraza strażnika może być częścią zdania promptu, więc liczymy wszystkie zakazane napisy.
      const male = USTAWIENIA.prompt.toLowerCase();
      const oczekiwane = ZAKAZANE.filter((z) => male.includes(z.toLowerCase()));
      expect(przeszukaj(strona(skrypt)).trafienia).toHaveLength(oczekiwane.length);
    }
  });

  it('fraza w pliku HTML też jest wykryta', () => {
    const katalog = strona('1');
    fs.writeFileSync(path.join(katalog, 'o-nas.html'), `<p>${frazy[0]}</p>`);
    expect(przeszukaj(katalog).trafienia).toEqual([`o-nas.html: ${frazy[0]}`]);
  });

  it.each(['index.html', 'skrypt.js'])(
    'katalog z samym plikiem %s to błąd, nie zielone',
    (plik) => {
      const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'czat-dist-'));
      probne.push(katalog);
      fs.writeFileSync(path.join(katalog, plik), '1');
      expect(() => przeszukaj(katalog)).toThrow('to nie jest zbudowana strona');
    },
  );

  it('pusty katalog i katalog bez skryptów to błąd, nie zielone', () => {
    const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'czat-dist-'));
    probne.push(katalog);
    expect(() => przeszukaj(katalog)).toThrow('to nie jest zbudowana strona');
    expect(() => przeszukaj(path.join(katalog, 'brak'))).toThrow();
  });
});

const DIST = process.env.MM_CZAT_DIST;
if (DIST !== undefined) {
  describe(`zbudowana strona (MM_CZAT_DIST=${DIST})`, () => {
    it('nie ma promptu ani fraz strażników w plikach klienta', () => {
      const wynik = przeszukaj(path.resolve(__dirname, '../..', DIST));
      console.log(`przeszukane pliki: ${wynik.pliki}, zakazane napisy: ${ZAKAZANE.length}`);
      expect(wynik.trafienia).toEqual([]);
    });
  });
}
