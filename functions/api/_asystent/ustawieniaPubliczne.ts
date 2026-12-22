// Publiczna część konfiguracji czatu (MIX-3274): jedno źródło dla serwera (ustawienia.ts) i przeglądarki
// (components/features/asystent). Ten plik trafia do bundla strony: tylko treści widoczne dla gościa,
// nigdy prompt, frazy strażników ani nic z serwera.
const POLITYKA = 'https://mixturemarketing.pl/privacy-policy/';

export const WYGLAD = {
  nazwa: 'Asystent Mixture Marketing',
  powitanie: 'Cześć! W czym mogę pomóc?',
  kolorGlowny: '#3f3d91',
  kolorTekstu: '#ffffff',
  // Nagłówek okna: krótka nazwa, linia pod nią i logo z public/.
  nazwaKrotka: 'Asystent Mixture',
  podtytul: 'Asystent AI',
  logo: '/apple-touch-icon.png',
  pozycja: 'prawo' as const,
  przyciskiStartowe: ['Co robicie?', 'Ile kosztuje strona?', 'Chcę porozmawiać z człowiekiem'],
  dozwoloneDomeny: ['mixturemarketing.pl'],
  // Hosty zdjęć w kartach; CSP strony (img-src) już na nie pozwala.
  domenyObrazow: ['mixturemarketing.pl', 'cdn.sanity.io'],
};

/**
 * MIX-3903: na Preview karta prowadzi na Preview, więc jego host dochodzi do list TYLKO tam. Każdy inny
 * host (produkcja, hashowe adresy *.pages.dev, podróbki) dostaje dokładnie listy z WYGLAD.
 */
export const HOSTY_PREVIEW: readonly string[] = [
  'dev.mixturemarketing-stona.pages.dev',
  'integracja.mixturemarketing-stona.pages.dev',
];

export function wygladDlaHosta(host: string): typeof WYGLAD {
  if (!HOSTY_PREVIEW.includes(host)) return WYGLAD;
  return {
    ...WYGLAD,
    dozwoloneDomeny: [...WYGLAD.dozwoloneDomeny, host],
    domenyObrazow: [...WYGLAD.domenyObrazow, host],
  };
}

// MIX-3270, decyzja 2A (MIX-3801): tekst bez zmian.
export const PRYWATNOSC = {
  tekst:
    'Rozmawiasz z asystentem AI. Nie wpisuj danych wrażliwych. Rozmowę przechowujemy 24 godziny. ' +
    'Dane kontaktowe zapisujemy tylko, gdy sam wyślesz zgłoszenie. Więcej w polityce prywatności.',
  tekstLinku: 'polityce prywatności',
  adresPolityki: POLITYKA,
};

// MIX-3271, decyzja 1A: zgoda jak w formularzu kontaktowym strony (ContactStep1).
export const FORMULARZ = {
  wlaczony: true,
  tekstZgody: 'Akceptuję Politykę Prywatności i wyrażam zgodę na przetwarzanie danych.',
  tekstLinku: 'Politykę Prywatności',
  adresPolityki: POLITYKA,
  sposobZgody: 'checkbox' as const,
};
