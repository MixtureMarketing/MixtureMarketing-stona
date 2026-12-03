// MIX-2590 (audyt na żywo Z10): dopisek RODO o bezpłatnym audycie na stronie polityki prywatności.
// Tekst = zaakceptowany plik docs/rodo/audyt-polityka-dopisek.md (MIX-1058 p.25 pkt 3) bez nagłówka
// szkicu, znaczników źródeł w nawiasach kwadratowych, uwagi do szkicu i listy źródeł. Słowa właściciela:
// nie zmieniać tu ręcznie; test tests/components/politykaAudytZ10.test.tsx porównuje z plikiem.

export interface DopisekPozycja {
  etykieta: string;
  tekst: string;
}

export interface DopisekPunkt {
  tytul: string;
  pozycje: DopisekPozycja[];
  akapity: string[];
}

export const AUDYT_POLITYKA_DOPISEK: {
  anchorId: string;
  tytul: string;
  wstep: string;
  punkty: DopisekPunkt[];
} = {
  anchorId: 'audyt-360-dane',
  tytul: 'Bezpłatny audyt strony („Audyt 360”)',
  wstep:
    'Na stronie możesz bezpłatnie sprawdzić swoją stronę internetową. Poniżej piszemy, jakie dane wtedy zbieramy, po co, jak długo je trzymamy i komu je przekazujemy.',
  punkty: [
    {
      tytul: '1. Adres sprawdzanej strony',
      pozycje: [
        {
          etykieta: 'Co:',
          tekst: 'adres strony, którą wpisujesz do audytu.',
        },
        {
          etykieta: 'Po co:',
          tekst: 'żeby zmierzyć stronę i pokazać Ci wynik.',
        },
        {
          etykieta: 'Jak długo:',
          tekst:
            'wynik pomiaru razem z adresem trzymamy najwyżej 24 godziny, żeby ponowne sprawdzenie tej samej strony nie wymagało nowego pomiaru. Jeśli zostawisz e-mail po pełny raport, adres strony zapisujemy razem z Twoim zgłoszeniem na 90 dni, a potem usuwamy go z tego zgłoszenia.',
        },
        {
          etykieta: 'Komu przekazujemy:',
          tekst:
            'adres strony wysyłamy do usługi Google PageSpeed Insights (Google), która mierzy szybkość i jakość strony.',
        },
        {
          etykieta: 'Podstawa prawna:',
          tekst:
            'wykonanie usługi, o którą prosisz (art. 6 ust. 1 lit. b RODO). Zwykle adres strony firmy nie jest daną osobową; może nią być, gdy strona należy do jednoosobowej firmy.',
        },
      ],
      akapity: [],
    },
    {
      tytul: '2. Adres IP',
      pozycje: [
        {
          etykieta: 'Co:',
          tekst: 'adres IP urządzenia, z którego robisz audyt.',
        },
        {
          etykieta: 'Po co:',
          tekst:
            'żeby ograniczyć nadużycia, czyli liczbę audytów i zgłoszeń z jednego adresu w ciągu godziny.',
        },
        {
          etykieta: 'Jak przechowujemy:',
          tekst:
            'adresu IP nie zapisujemy w żadnej bazie ani pamięci podręcznej w jawnej postaci. Zapisujemy tylko jego skrót kryptograficzny liczony z tajnym kluczem (HMAC-SHA-256 z solą). Bez tego klucza nie da się sprawdzić, czy skrót pasuje do danego adresu IP. Skrót nadal może być daną osobową, dlatego go opisujemy. Jeśli klucz nie jest ustawiony, audyt w ogóle nie działa i nie zapisuje nic.',
        },
        {
          etykieta: 'Jak długo:',
          tekst: 'licznik ze skrótem wygasa po 1 godzinie.',
        },
        {
          etykieta: 'Komu przekazujemy:',
          tekst:
            'adres IP trafia (bez zapisu u nas) do dostawcy ochrony przed automatami (sprawdzenie, czy formularz wysyła człowiek).',
        },
        {
          etykieta: 'Podstawa prawna:',
          tekst:
            'nasz prawnie uzasadniony interes, czyli ochrona usługi przed nadużyciami (art. 6 ust. 1 lit. f RODO).',
        },
      ],
      akapity: [],
    },
    {
      tytul: '3. Nazwa firmy (wyszukanie firmy w Mapach Google)',
      pozycje: [
        {
          etykieta: 'Co:',
          tekst: 'nazwa firmy albo identyfikator wizytówki firmy w Mapach Google, gdy je podasz.',
        },
        {
          etykieta: 'Po co:',
          tekst: 'żeby pokazać ocenę i liczbę opinii firmy w Mapach Google.',
        },
        {
          etykieta: 'Komu przekazujemy:',
          tekst: 'nazwę firmy wysyłamy do usługi Google Places (Google).',
        },
        {
          etykieta: 'Jak długo:',
          tekst:
            'wynik wyszukania jest częścią wyniku audytu i znika razem z nim po 24 godzinach. Jeśli zostawisz e-mail po pełny raport, nazwę firmy zapisujemy razem ze zgłoszeniem i trzymamy tak długo jak zgłoszenie (punkt 4).',
        },
        {
          etykieta: 'Podstawa prawna:',
          tekst:
            'wykonanie usługi, o którą prosisz (art. 6 ust. 1 lit. b RODO). Są to dane firmy, zwykle nie dane osobowe.',
        },
      ],
      akapity: [],
    },
    {
      tytul: '4. E-mail i telefon (prośba o pełny raport)',
      pozycje: [
        {
          etykieta: 'Co:',
          tekst:
            'adres e-mail (wymagany), numer telefonu (nieobowiązkowy) i nazwa firmy (gdy ją podasz), gdy prosisz o szczegóły wyniku i pełny raport.',
        },
        {
          etykieta: 'Po co:',
          tekst:
            'żeby pokazać szczegóły wyniku, przygotować i wysłać pełny raport oraz napisać do Ciebie w sprawie tego raportu.',
        },
        {
          etykieta: 'Jak długo:',
          tekst:
            'zgłoszenie usuwamy automatycznie po 12 miesiącach od audytu, chyba że w tym czasie zostałeś naszym klientem. Każdy nowy audyt to nowe zgłoszenie z własnym terminem; późniejsza zmiana zgłoszenia nie wydłuża terminu. Raport w pliku PDF dołączony do zgłoszenia usuwamy po 30 dniach.',
        },
        {
          etykieta: 'Komu przekazujemy:',
          tekst: 'dostawcy wysyłki e-maili (wysyłka raportu) i naszemu systemowi obsługi zgłoszeń.',
        },
        {
          etykieta: 'Podstawa prawna:',
          tekst: 'działania na Twoje żądanie przed ewentualną umową (art. 6 ust. 1 lit. b RODO).',
        },
      ],
      akapity: [],
    },
    {
      tytul: '5. Zgoda na porady e-mailem (nieobowiązkowa)',
      pozycje: [
        {
          etykieta: 'Treść zgody:',
          tekst: '„Chcę dostawać porady o stronach i marketingu”.',
        },
        {
          etykieta: 'Jak działa:',
          tekst:
            'pole jest osobne, nieobowiązkowe i domyślnie puste. Bez zaznaczenia piszemy tylko w sprawie Twojego raportu.',
        },
        {
          etykieta: 'Co zapisujemy:',
          tekst:
            'fakt zgody, datę i godzinę jej wyrażenia oraz skrót treści zgody, na którą się zgodziłeś.',
        },
        {
          etykieta: 'Jak długo:',
          tekst: 'do odwołania zgody, najdłużej tak długo jak samo zgłoszenie (punkt 4).',
        },
        {
          etykieta: 'Jak odwołać:',
          tekst:
            'w każdej chwili, odpisując na dowolną naszą wiadomość albo pisząc na adres kontaktowy podany w tej polityce. Odwołanie nie wpływa na zgodność z prawem wiadomości wysłanych wcześniej.',
        },
        {
          etykieta: 'Podstawa prawna:',
          tekst:
            'Twoja zgoda (art. 6 ust. 1 lit. a RODO) oraz zgoda na otrzymywanie informacji handlowych e-mailem wymagana przez przepisy o komunikacji elektronicznej.',
        },
      ],
      akapity: [],
    },
    {
      tytul: '6. Statystyki odwiedzin',
      pozycje: [],
      akapity: [
        'Zdarzenia audytu liczymy w statystykach Google tylko po Twojej zgodzie na pliki analityczne. Do statystyk nie trafia ani adres sprawdzanej strony, ani e-mail. Podstawa prawna: Twoja zgoda na pliki analityczne (art. 6 ust. 1 lit. a RODO), którą możesz w każdej chwili zmienić w ustawieniach plików cookie.',
      ],
    },
  ],
};
