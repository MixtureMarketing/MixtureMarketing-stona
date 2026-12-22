// Wygląd okna czatu strony: ustawienia, które przyjmuje walidator rdzenia i pokazuje widżet.
import fs from 'node:fs';
import { wczytajUstawieniaKlienta } from 'asystent-rdzen';
import { afterEach, describe, expect, it } from 'vitest';
import { uruchomCzat, type Czat } from '@/components/features/asystent/uruchom';
import USTAWIENIA from '@/functions/api/_asystent/ustawienia';
import { WYGLAD } from '@/functions/api/_asystent/ustawieniaPubliczne';

const NAGLOWEK = {
  kolorGlowny: '#3f3d91',
  nazwaKrotka: 'Asystent Mixture',
  podtytul: 'Asystent AI',
  logo: '/apple-touch-icon.png',
};

let czat: Czat | undefined;
afterEach(() => {
  czat?.zniszcz();
  czat = undefined;
});

const korzen = () => document.querySelector('asystent-czat')!.shadowRoot!;
const q = (s: string) => korzen().querySelector(s)!;

describe('wygląd czatu strony', () => {
  it('walidator rdzenia przyjmuje ustawienia z nagłówkiem', () => {
    expect(wczytajUstawieniaKlienta(USTAWIENIA).wyglad).toMatchObject(NAGLOWEK);
  });

  it.each([
    ['logo', '//obcy.example/logo.png'],
    ['logo', 'https://obcy.example/logo.png'],
    ['nazwaKrotka', 'a'.repeat(41)],
    ['podtytul', 'Asystent\nAI'],
    ['kolorGlowny', 'indigo'],
  ])('walidator odmawia złej wartości pola %s', (pole, wartosc) => {
    const zle = { ...USTAWIENIA, wyglad: { ...WYGLAD, [pole]: wartosc } };
    expect(() => wczytajUstawieniaKlienta(zle)).toThrow(`wyglad.${pole}`);
  });

  it('widżet pokazuje krótką nazwę, podtytuł, logo i kolor', () => {
    czat = uruchomCzat();
    expect(q('.naglowek h2').textContent).toBe(NAGLOWEK.nazwaKrotka);
    expect(q('.naglowek .podtytul').textContent).toBe(NAGLOWEK.podtytul);
    expect(q('.naglowek .logo img').getAttribute('src')).toBe(NAGLOWEK.logo);
    expect(q('style').textContent).toContain(`.uruchom,.glowny,.przycisk{background:#3f3d91;`);
  });

  it('plik logo jest obrazem PNG w public/', () => {
    const plik = fs.readFileSync(`public${WYGLAD.logo}`);
    expect(plik.subarray(1, 4).toString('latin1')).toBe('PNG');
  });
});
