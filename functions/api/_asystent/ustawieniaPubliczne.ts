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
};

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
