import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import USTAWIENIA from '@/functions/api/_asystent/ustawienia';
import { FORMULARZ, PRYWATNOSC, WYGLAD } from '@/functions/api/_asystent/ustawieniaPubliczne';

const root = path.resolve(__dirname, '../..');
const czytaj = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const POLITYKA = 'https://mixturemarketing.pl/privacy-policy/';

describe('jedno źródło tekstów dla serwera i przeglądarki', () => {
  it('serwer używa tych samych obiektów', () => {
    expect(USTAWIENIA.wyglad).toBe(WYGLAD);
    expect(USTAWIENIA.prywatnosc).toBe(PRYWATNOSC);
    expect(USTAWIENIA.formularz).toBe(FORMULARZ);
  });

  it('przyjęte teksty znak w znak', () => {
    expect(PRYWATNOSC).toEqual({
      tekst:
        'Rozmawiasz z asystentem AI. Nie wpisuj danych wrażliwych. Rozmowę przechowujemy 24 godziny. Dane kontaktowe zapisujemy tylko, gdy sam wyślesz zgłoszenie. Więcej w polityce prywatności.',
      tekstLinku: 'polityce prywatności',
      adresPolityki: POLITYKA,
    });
    expect(FORMULARZ).toEqual({
      wlaczony: true,
      tekstZgody: 'Akceptuję Politykę Prywatności i wyrażam zgodę na przetwarzanie danych.',
      tekstLinku: 'Politykę Prywatności',
      adresPolityki: POLITYKA,
      sposobZgody: 'checkbox',
    });
    expect(WYGLAD).toEqual({
      nazwa: 'Asystent Mixture Marketing',
      powitanie: 'Cześć! W czym mogę pomóc?',
      kolorGlowny: '#3f3d91',
      kolorTekstu: '#ffffff',
      nazwaKrotka: 'Asystent Mixture',
      podtytul: 'Asystent AI',
      logo: '/apple-touch-icon.png',
      pozycja: 'prawo',
      przyciskiStartowe: ['Co robicie?', 'Ile kosztuje strona?', 'Chcę porozmawiać z człowiekiem'],
      dozwoloneDomeny: ['mixturemarketing.pl'],
      domenyObrazow: ['mixturemarketing.pl', 'cdn.sanity.io'],
    });
  });

  it('kod przeglądarki nie importuje serwera: tylko widzet rdzenia i plik publiczny', () => {
    expect(czytaj('functions/api/_asystent/ustawieniaPubliczne.ts')).not.toMatch(/\bimport\b/);
    const katalog = 'components/features/asystent';
    const importy = fs
      .readdirSync(path.join(root, katalog))
      .flatMap((p) =>
        [
          ...czytaj(`${katalog}/${p}`).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g),
        ].map((m) => m[1]),
      );
    expect(importy.filter((i) => i.includes('asystent-rdzen'))).toEqual(['asystent-rdzen/widzet']);
    expect(importy.filter((i) => i.includes('functions/'))).toEqual([
      '@/functions/api/_asystent/ustawieniaPubliczne',
    ]);
  });
});

describe('CSP (bez zmian) obejmuje wszystko, czego czat używa w przeglądarce', () => {
  const linia = czytaj('public/_headers')
    .split('\n')
    .find((l) => /^\s*Content-Security-Policy-Report-Only:/.test(l))!;
  const dyrektywa = (nazwa: string) =>
    linia
      .split(':')
      .slice(1)
      .join(':')
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .find((d) => d[0] === nazwa)
      ?.slice(1) ?? [];

  it.each([
    ['script-src', "'self'"], // chunk czatu
    ['script-src', 'https://challenges.cloudflare.com'], // api.js Turnstile
    ['frame-src', 'https://challenges.cloudflare.com'], // ramka wyzwania
    ['connect-src', 'https://challenges.cloudflare.com'],
    ['connect-src', "'self'"], // /api/asystent/*
    ['style-src', "'unsafe-inline'"], // <style> w Shadow DOM
  ])('%s ma %s', (nazwa, zrodlo) => {
    expect(dyrektywa(nazwa)).toContain(zrodlo);
  });
});
