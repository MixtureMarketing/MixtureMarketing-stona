// MIX-2553 (Z9, spec MIX-1315 sekcja 5): WSZYSTKIE widoczne treści ekranów audytu na żywo
// (E1, E2, E3a, E3b, E4, E5) w JEDNYM pliku. Treści T1–T16 to propozycja do akceptacji Jakuba
// na Preview: zmiana brzmienia = edycja tylko tego pliku. Komponenty ekranów nie mają własnych
// literałów tekstowych (pilnuje tego test `auditZ9Teksty.test.ts`).
//
// Decyzja P6 = C (MIX-2514): bez porównania z naszą stroną, więc T7 i T8 nie istnieją, a E3a/E3b
// pokazują tylko wynik odwiedzającego.
//
// Treści oznaczone „(nowe)” nie mają numeru T w specyfikacji (etykiety pól, opisy kroków,
// komunikaty stanu); też czekają na akceptację razem z T1–T16.
import { TRESC_ZGODY_MARKETINGOWEJ } from '../../../lib/audit/zgodaMarketingowa';
import type { KrokAudytu, KrokAudytuId } from '../../../services/auditService';

// ---------- E1. Start ----------
export const E1 = {
  /** T1 */
  naglowek: 'Sprawdź swoją stronę w 60 sekund',
  /** T2 */
  podtytul:
    'Prawdziwy pomiar Google: szybkość, dostępność, bezpieczeństwo i podstawy SEO. Bez rejestracji.',
  etykietaAdresu: 'Adres strony',
  placeholderAdresu: 'np. twoja-firma.pl',
  /** (nowe) rozwijana sekcja „Gdzie jesteś w Google”; w tym wydaniu tylko nazwa firmy (Z13 później). */
  gdzieWGoogle: 'Gdzie jesteś w Google (opcjonalnie)',
  etykietaFirmy: 'Nazwa firmy',
  placeholderFirmy: 'np. Piekarnia Kowalski Rzeszów',
  /** T3 */
  przycisk: 'Sprawdź za darmo',
  /** T4 (decyzja P2); link do polityki prywatności doklejany w komponencie. */
  drobny:
    'Mierzymy tylko stronę główną. Adres strony zapisujemy na 24 godziny, żeby nie liczyć go ponownie; gdy poprosisz o szczegóły, trzymamy go 90 dni. Szczegóły:',
  linkPolityki: 'polityka prywatności',
  adresPolityki: '/privacy-policy/',
} as const;

// ---------- Wejście do E1 (Z15, MIX-1329 1A) ----------
/** T15: przycisk w nagłówku i na stronach usług, prowadzi do E1 (AudytWejscie.tsx). */
export const T15 = 'Sprawdź swoją stronę w minutę';

// ---------- E2. Pomiar ----------
/** T5: kroki w kolejności spec; przypisanie do kroków strumienia Z7 (identyfikatory serwera). */
export const ETYKIETY_KROKOW: Record<KrokAudytuId, string> = {
  pre_psi: 'Łączę się ze stroną…',
  html: 'Sprawdzam nagłówki bezpieczeństwa…',
  psi: 'Google mierzy szybkość na telefonie…',
  score: 'Sprawdzam dostępność i SEO…',
  maps: 'Szukam firmy w Mapach Google…',
};

export const OPIS_STATUSU_KROKU: Record<KrokAudytu['status'], string> = {
  ok: 'gotowe',
  error: 'nie udało się',
  skipped: 'pominięte',
};

export const E2 = {
  naglowek: 'Pomiar w toku…',
  sprawdzamy: 'Sprawdzamy:',
  wToku: 'w toku…',
  etykietaPaska: 'Ukończone kroki pomiaru',
  etykietaLicznika: 'Czas pomiaru',
  /** T6: po 25 s od startu pomiaru. */
  dlugo: 'Google jeszcze liczy. Zwykle to 10–25 sekund, najdłużej 55.',
  /** (nowe) prawa kolumna na komputerze: „Co sprawdzamy i po co” (3 zdania). */
  poCoNaglowek: 'Co sprawdzamy i po co',
  poCo: [
    'Szybkość na telefonie mierzy Google, tym samym narzędziem, którym ocenia strony w wynikach wyszukiwania.',
    'Dostępność i podstawy SEO mówią, czy stronę łatwo przeczytać ludziom i zrozumieć wyszukiwarce.',
    'Nagłówki bezpieczeństwa pokazują, czy przeglądarka chroni odwiedzających przed typowymi atakami.',
  ],
} as const;

/** Sekundy z jednym miejscem po przecinku (pl-PL), np. „12,3 s”. */
export const sekundy = (ms: number) =>
  `${(Math.max(0, ms) / 1000).toLocaleString('pl-PL', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} s`;

/** Licznik E2: pełne sekundy od 0, np. „7 s”. */
export const licznikSekund = (s: number) => `${s} s`;

/** Wiersz ukończonego kroku: „gotowe · 1,2 s”. */
export const statusKroku = (status: KrokAudytu['status'], ms: number) =>
  `${OPIS_STATUSU_KROKU[status]} · ${sekundy(ms)}`;

// ---------- E3a. Wynik ogólny ----------
export const E3A = {
  naglowek: 'Wynik ogólny Twojej strony',
  /** T16 */
  zacheta:
    'Zobacz, z czego wynika Twój wynik: 4 kategorie i 3 najważniejsze poprawki. Wystarczy e-mail.',
  /** T9: ramka, widoczna bez e-maila (lista z sekcji 2 spec). */
  czegoNieNaglowek: 'Czego nie zmierzyliśmy w 60 sekund',
  czegoNie: [
    'Mediany z 3 pomiarów (jeden pomiar może się różnić od kolejnego).',
    'Wersji na komputer (mierzymy telefon).',
    'Podstron, np. oferty, koszyka czy kontaktu.',
    'Pełnej dostępności WCAG (Google sprawdza tylko część reguł).',
    'Zgód na pliki cookie i tagów uruchamianych przed zgodą.',
  ],
  czegoNiePelny: 'To wszystko jest w pełnym raporcie.',
} as const;

/** Liczba w kółku i jej opis dla czytnika ekranu. */
export const etykietaWyniku = (w: number | null) =>
  typeof w === 'number' ? `Wynik ogólny ${w} na 100` : 'Wynik ogólny nieznany';

export const BRAK_LICZBY = '—';

/** Nazwy źródeł, których brak zgłasza serwer (`client.unavailable`), dla T10. */
export const NAZWY_ZRODEL: Record<string, string> = {
  scrape: 'treść strony',
  reputation: 'opinie Google',
};

/** T10: wynik częściowy. */
export const czesciowy = (co: string[]) =>
  `Część pomiaru się nie udała: ${co.join(', ')}. Reszta jest prawdziwa.`;

// ---------- E4. Prośba o e-mail ----------
export const E4 = {
  /** T11 */
  naglowek: 'Zobacz szczegóły teraz, a pełny raport wyślemy w 1 dzień roboczy.',
  etykietaEmail: 'E-mail',
  placeholderEmail: 'twoj@email.pl',
  etykietaTelefonu: 'Telefon (opcjonalnie)',
  /** Decyzja P4: ta sama stała, której skrót zapisuje serwer (lib/audit/zgodaMarketingowa). */
  zgoda: TRESC_ZGODY_MARKETINGOWEJ,
  /** Decyzja P3. */
  informacja:
    'Napiszemy tylko w sprawie tego raportu, chyba że zaznaczysz zgodę wyżej. Dane trzymamy 12 miesięcy od ostatniego kontaktu.',
  /** T12 */
  przycisk: 'Pokaż szczegóły i wyślij raport',
} as const;

/** Komunikaty E4 po nieudanym capture-lead (statusy jak w `komunikatE4`). */
export const BLEDY_E4 = {
  wygasl: 'Wynik audytu wygasł albo nie istnieje. Sprawdź stronę jeszcze raz.',
  zlyEmail: 'Sprawdź adres e-mail i numer telefonu.',
  bezSzczegolow: 'Szczegóły są chwilowo niedostępne. Spróbuj ponownie za chwilę.',
} as const;

// ---------- E3b. Szczegóły ----------
/** T13 */
export const podziekowanie = (email: string) =>
  `Dziękujemy. Pełny raport przygotujemy ręcznie i wyślemy na ${email}.`;

export const E3B = {
  naglowek: 'Z czego wynika Twój wynik',
  kategorieEtykieta: 'Wyniki w 4 kategoriach',
  szybkosc: 'Szybkość',
  dostepnosc: 'Dostępność',
  bezpieczenstwo: 'Bezpieczeństwo',
  seo: 'SEO',
  tytulStrony: 'Tytuł strony w Google:',
  brakTytulu: 'Strona nie ma tytułu.',
  naglowkiEtykieta: 'Nagłówki bezpieczeństwa',
  poprawkiNaglowek: '3 najważniejsze poprawki',
  brakPoprawek: 'Nie znaleźliśmy pilnych poprawek w tym pomiarze.',
  jeszczeRaz: 'Sprawdź inną stronę',
} as const;

/** Opis kafelka dla czytnika ekranu, np. „Szybkość: 41 na 100”. */
export const etykietaKategorii = (nazwa: string, w: number | null) =>
  typeof w === 'number' ? `${nazwa}: ${w} na 100` : `${nazwa}: nie zmierzono`;

/** Nazwy 7 pozycji bezpieczeństwa (klucze jak POZYCJE_NAGLOWKOW w functions/api/audit). */
export const NAZWY_NAGLOWKOW: Record<string, string> = {
  hsts: 'Wymuszone szyfrowanie (HSTS)',
  csp: 'Zasady treści (CSP)',
  x_content_type_options: 'Ochrona typu plików (X-Content-Type-Options)',
  referrer_policy: 'Ochrona adresu poprzedniej strony (Referrer-Policy)',
  permissions_policy: 'Ograniczenie dostępu do kamery i mikrofonu (Permissions-Policy)',
  ochrona_ramek: 'Ochrona przed osadzaniem w ramce',
  przekierowanie_https: 'Przekierowanie z http na https',
};

/** Stan pozycji: jest / brak (spec), plus uczciwe „źle ustawiony” i „nie zmierzono”. */
export const STAN_NAGLOWKA: Record<string, string> = {
  ok: 'jest',
  brak: 'brak',
  zly: 'źle ustawiony',
  nie_zmierzono: 'nie zmierzono',
};

/** Poprawki szybkości prostym językiem (id audytu PSI → zdanie); `s` = oszczędność w sekundach. */
const ZDANIA_POPRAWEK_SZYBKOSCI: Record<string, (s: string) => string> = {
  'uses-optimized-images': (s) => `Obrazy ważą za dużo — strona ładuje się o ${s} dłużej.`,
  'modern-image-formats': (s) =>
    `Obrazy są w starym formacie (zamiast WebP lub AVIF) — strona ładuje się o ${s} dłużej.`,
  'uses-responsive-images': (s) =>
    `Telefon pobiera obrazy większe, niż pokazuje — strona ładuje się o ${s} dłużej.`,
  'offscreen-images': (s) =>
    `Obrazy poniżej ekranu ładują się od razu — strona ładuje się o ${s} dłużej.`,
  'render-blocking-resources': (s) =>
    `Pliki stylów i skryptów wstrzymują wyświetlenie strony o ${s}.`,
  'unused-javascript': (s) => `Strona pobiera nieużywany JavaScript — to ${s} straty.`,
  'unused-css-rules': (s) => `Strona pobiera nieużywane style CSS — to ${s} straty.`,
  'unminified-javascript': (s) => `Skrypty nie są skompresowane — to ${s} straty.`,
  'unminified-css': (s) => `Style nie są skompresowane — to ${s} straty.`,
  'uses-text-compression': (s) => `Serwer nie kompresuje plików — to ${s} straty.`,
  'server-response-time': (s) =>
    `Serwer odpowiada za wolno — pierwsza odpowiedź trwa o ${s} za długo.`,
  redirects: (s) => `Przekierowania opóźniają otwarcie strony o ${s}.`,
  'efficient-animated-content': (s) =>
    `Animacje GIF ważą za dużo (lepsze byłoby wideo) — to ${s} straty.`,
};

/** Poprawka szybkości o nieznanym id: bez tekstu z PSI (nie pokazujemy obcych treści). */
export const poprawkaSzybkosci = (id: string, sekundyTekst: string) =>
  (
    ZDANIA_POPRAWEK_SZYBKOSCI[id] ??
    ((s: string) => `Google wskazuje inną poprawkę szybkości — strona ładuje się o ${s} dłużej.`)
  )(sekundyTekst);

/** Poprawki z braków nagłówków bezpieczeństwa. */
export const POPRAWKI_NAGLOWKOW: Record<string, string> = {
  hsts: 'Brak wymuszonego szyfrowania (HSTS) — przeglądarka może otworzyć stronę bez HTTPS.',
  csp: 'Brak zasad treści (CSP) — strona słabiej chroni odwiedzających przed wstrzykniętym kodem.',
  x_content_type_options:
    'Brak ochrony typu plików — przeglądarka może uruchomić plik jako coś innego, niż jest.',
  referrer_policy: 'Brak ochrony adresu poprzedniej strony — inne serwisy widzą pełne adresy.',
  permissions_policy:
    'Brak ograniczeń dostępu do kamery, mikrofonu i położenia dla obcych skryptów.',
  ochrona_ramek: 'Brak ochrony przed osadzaniem strony w obcej ramce (podszywanie się).',
  przekierowanie_https: 'Wejście przez http nie przekierowuje na bezpieczne https.',
};

// ---------- E5. Błędy ----------
export const E5 = {
  /** Zły adres; ten sam komunikat przy odmowie ochrony A1–A7 (nie zdradzamy reguł). */
  zlyAdres: 'To nie wygląda na adres strony. Spróbuj np. twoja-firma.pl.',
  /** T14 */
  limit:
    'Dziś zmierzyliśmy już dużo stron. Spróbuj za godzinę albo napisz do nas — zmierzymy ręcznie.',
  /** (nowe) 503: PSI nie odpowiedział w 55 s i nie było wyniku z cache (spec sekcja 2). */
  googleNieOdpowiedzial: 'Google nie zdążył zmierzyć strony. Spróbuj ponownie za chwilę.',
  /** (nowe) 403: weryfikacja antybotowa. */
  weryfikacja:
    'Nie udało się potwierdzić, że nie jesteś robotem. Odśwież stronę i spróbuj ponownie.',
  /** (nowe) brak połączenia. */
  siec: 'Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.',
  /** (nowe) inny błąd serwera. */
  inny: 'Coś poszło nie tak po naszej stronie. Spróbuj ponownie za chwilę.',
} as const;

/** Strona niedostępna (kod HTTP strony odwiedzającego). */
export const stronaNiedostepna = (kod: number) =>
  `Nie udało się otworzyć strony (kod ${kod}). Sprawdź adres albo czy strona nie blokuje robotów.`;
