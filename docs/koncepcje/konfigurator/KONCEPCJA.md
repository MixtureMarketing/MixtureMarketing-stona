# Demo konfiguratora produktu (2D / 3D): koncepcja (MIX-1321, etap 1)

Etap 1 nie zmienia strony: jest ten opis i prototyp w `prototyp/`, poza buildem serwisu.
Pomiary: 24.12.2026.

## 1. Co robiło stare demo i dlaczego to była atrapa

Komponenty z `e1bc473^` (usunięte w `e1bc473`): `EcommerceConfigurator.tsx`,
`configurator/ConfiguratorControls.tsx`, `configurator/ConfiguratorVisual.tsx`.
Sekcja „Sprzedawaj Produkty na Wymiar (Custom)”: fotel „ErgoChair Pro” jako SVG, 4 kolory,
2 materiały, zagłówek, podłokietniki, 2 podstawy, cena i przycisk „Dodaj do koszyka”.

W commicie `e1bc473^` cała podstrona `/web-development/ecommerce/` renderuje
„Coś poszło nie tak” (sprawdzone lokalnie na 390 i 1280 px), więc demo nie było tam widoczne.
Zrzuty demo pochodzą z samego komponentu uruchomionego osobno.

| Co obiecywało albo sugerowało                    | Co robiło (klikane w przeglądarce)                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Produkt z ceną „1119 PLN”                        | Produkt zmyślony, cena to suma stałych w kodzie, brak słowa „przykład”                                  |
| „Dodaj do koszyka”                               | Koszyka nie ma; w kodzie strony przycisk otwierał formularz kontaktu **bez konfiguracji**               |
| „Podgląd zmienia się wraz z wyborem opcji”       | Materiał zmieniał cenę (+250), podglądu nie                                                             |
| „Wizualizacje 2D / 3D”                           | Tylko płaski SVG, 3D nie było                                                                           |
| „Logika warunkowa (złoty kolor tylko w Premium)” | Żadnej reguły, złotego koloru ani wersji Premium nie było                                               |
| „Cena z wzorów: m², mb, waga”                    | Nie było wymiarów ani wagi                                                                              |
| Dostępność                                       | 4 z 11 przycisków (kolory) bez nazwy, żaden nie ma stanu `aria-pressed`, etykiety niepowiązane z polami |

Autor przebudowy nazwał to w commicie „atrapa konfiguratora” i usunął razem z innymi
naruszeniami prawdy (`PRODUCT.md`: dowód zamiast dekoracji, bez wymyślonych liczb).

## 2. Propozycja działającego demo

Zasada: **każda kontrolka zmienia podgląd albo mówi, dlaczego nie może**, a produkt jest
otwarcie nazwany przykładowym.

- **Produkt: stół na wymiar.** Wymiar ma tu sens (geometria i cena z m²), a producent mebli,
  blatów czy regałów od razu widzi swój przypadek.
- **Warianty:** materiał blatu (laminat, jesion, dąb lity), wykończenie zależne od materiału,
  nogi (czarne, białe, stal surowa), długość 120–240 cm co 10, szerokość 60–100 cm co 5.
- **Reguły widoczne dla klienta:** laminat najwyżej 200 cm (suwak się skraca, pojawia się
  zdanie dlaczego); powyżej 180 cm dochodzi belka wzmacniająca (w cenie i w podglądzie).
- **Cena na żywo:** stelaż + m² × stawka + dopłaty, z rozbiciem na pozycje i podpisem
  „cena przykładowa”.
- **Dodaj do zapytania:** tekst z pełną konfiguracją trafia do pola wiadomości formularza.
  W prototypie widać go w polu tekstowym i nic nie jest wysyłane.
- **Miejsce:** `/web-development/ecommerce/`, po sekcji integracji, przed „Masz już sklep?”.
  Nie w hero (twarda zasada z `PRODUCT.md`). Na `/web-development/` wystarczy odnośnik.
  Obok link do realizacji z prawdziwym konfiguratorem, jeśli właściciel ją potwierdzi:
  demo pokazuje zachowanie, dowodem pozostaje realizacja.

### Jak przenieść konfigurację do formularza (ustalenia z kodu)

1. `/contact/` umie przyjąć gotowy tekst w stanie nawigacji (`calculatorHandoff.ts`, MIX-1815),
   ale **za przełącznikiem `VITE_MM_RESULT_CONTACT`, w CI włączonym tylko na Preview**, i z
   nagłówkiem „Twoja konfiguracja z kalkulatora”. Demo potrzebuje własnego klucza stanu.
2. Okno kontaktu (`ContactModal`) tekstu nie przyjmuje, więc przycisk prowadzi na `/contact/`.
3. Lead powstaje w kroku 1, a wiadomość jest w kroku 3. Kto przerwie po kroku 1, zostawi
   kontakt **bez konfiguracji**. Rozwiązanie jak przy `similar_project`: pole przy `create`,
   sprawdzone i przycięte po stronie serwera, powtarzane przy `update`.
4. Limity: wiadomość 2000 znaków, przenoszony tekst 1500. Treść z demo ma kilka linii.

## 3. Budżet wydajności (zmierzony na prototypie)

Maszyna puli: AMD EPYC 9V74, 32 wątki, 125 GB, **bez GPU** (WebGL liczy SwiftShader na CPU),
Chromium. Maszyna była w trakcie pomiaru obciążona (load 30–56), więc czasy mają rozrzut;
bajty są stabilne. Bajty po brotli. Wyniki to mediany z 3 prób.

**A. Wejście na stronę** (Lighthouse mobile, bez przewijania):

| Przypadek               | LCP ms | TBT ms | CLS   | kB    |
| ----------------------- | ------ | ------ | ----- | ----- |
| 2D, konfigurator niżej  | 909    | 0      | 0     | 2,4   |
| 3D, konfigurator niżej  | 914    | 0      | 0     | 2,9   |
| 2D, w pierwszym ekranie | 1238   | 0      | 0,002 | 5,6   |
| 3D, w pierwszym ekranie | 1439   | 317    | 0,003 | 144,3 |

**B. Po przewinięciu do konfiguratora** (390 px, wolne 4G 1,6 Mb/s i 150 ms, CPU dławione):

| Przypadek        | CPU | dociągnięte kB | gotowe po ms | blokowanie ms | najdłuższe zadanie ms | reakcja na zmianę ms |
| ---------------- | --- | -------------- | ------------ | ------------- | --------------------- | -------------------- |
| 2D               | 4×  | 2,6            | 420          | 27            | 77                    | 26                   |
| 3D               | 4×  | 140,5          | 3124         | 373           | 279                   | 31                   |
| 3D, ciężki model | 4×  | 192,8          | 3672         | 303           | 231                   | 25                   |
| 2D               | 6×  | 2,6            | 434          | 42            | 92                    | 31                   |
| 3D               | 6×  | 140,5          | 3020         | 475           | 317                   | 34                   |
| 3D, ciężki model | 6×  | 192,8          | 3885         | 575           | 348                   | 30                   |

Rozrzut w próbach B: blokowanie 3D 363–431 ms (4×) i 459–541 ms (6×). Różnic między modelem
demo a ciężkim w blokowaniu ten pomiar nie rozstrzyga; czas do gotowości rośnie o 0,5–0,9 s.

**Model glTF** (cztery części: blat, noga ×4, belka), rozmiary w bajtach:

| Model                                | trójkąty | surowy    | surowy + brotli | meshopt | meshopt + brotli |
| ------------------------------------ | -------- | --------- | --------------- | ------- | ---------------- |
| demo                                 | 13 596   | 184 052   | 22 767          | 36 620  | 12 300           |
| „ciężki” (zastępstwo modelu klienta) | 203 532  | 2 580 816 | 310 909         | 340 304 | 65 893           |

Prawie cały koszt 3D to biblioteka (three.js: ok. 126 kB). Model z prostych brył jest mały;
prawdziwy model klienta z teksturami może ważyć megabajty i **tego pomiar nie obejmuje**.

**Proponowany budżet** (do kontroli przy wdrożeniu):

| Miara                        | 2D                       | 3D                            |
| ---------------------------- | ------------------------ | ----------------------------- |
| Przed wejściem w widok       | TBT +0 ms, LCP bez zmian | jak 2D                        |
| Dociągane po wejściu         | ≤ 15 kB                  | ≤ 200 kB, w tym model ≤ 70 kB |
| Blokowanie (CPU 4×)          | ≤ 100 ms                 | ≤ 500 ms                      |
| Gotowe na wolnym 4G (CPU 4×) | ≤ 1 s                    | ≤ 4 s                         |
| CLS                          | ≤ 0,05                   | ≤ 0,05                        |

Prototyp jest w czystym JS. W serwisie dojdzie kod komponentu React (w osobnym leniwym
kawałku, poza limitem `index` ≤ 300 kB), dlatego budżet 2D ma zapas.

### „Ogranicz ruch” i słaby telefon

- Nie ma animacji ani obrotu automatycznego. 3D rysuje klatkę tylko po zmianie
  (sprawdzone: 2 s bezczynności przy `prefers-reduced-motion` = 0 nowych klatek).
- Kąt zmieniają dwa przyciski (klawiatura) albo przeciągnięcie w poziomie; pionowe
  przewijanie palcem zostaje stronie (`touch-action: pan-y`).
- Oszczędzanie danych albo `deviceMemory` ≤ 2 GB: rysunek 2D, 3D dopiero po kliknięciu.
  Brak WebGL albo nieudane pobranie modelu: rysunek 2D i komunikat.
- `devicePixelRatio` ograniczone do 2, bez cieni i postprocesu.
- **Nie zmierzone na fizycznym telefonie.** Dławienie CPU nie oddaje słabego GPU ani baterii.

## 4. Dwa warianty i rekomendacja

|                                  | A: 2D (SVG)                  | B: 3D (three.js + glTF)                         |
| -------------------------------- | ---------------------------- | ----------------------------------------------- |
| Dociągane                        | ok. 3 kB                     | ok. 140 kB                                      |
| Blokowanie po wejściu (CPU 4–6×) | 27–42 ms                     | 373–475 ms                                      |
| Gotowe                           | ok. 0,4 s                    | ok. 3 s                                         |
| Wrażenie                         | czytelny rysunek z wymiarami | obracana bryła, mocniejszy pokaz                |
| Praca (punkty)                   | 19                           | 19 + 10                                         |
| Ryzyko                           | wygląda skromnie             | obiecuje kompetencję 3D i jakość modeli klienta |

**Rekomendacja: A, a potem 3D jako osobny etap, włączane przyciskiem „Pokaż w 3D”.**
Samo wejście w widok nie pobiera wtedy biblioteki 3D, a kto chce bryłę, ma ją jednym
kliknięciem. Logika, cena i zapytanie są wspólne, więc A nie jest pracą do wyrzucenia.
(Prototyp 3D pokazuje drugi tryb: 3D ładuje się samo po wejściu w widok.)

## 5. Zadania wdrożenia

Etap A (2D), 19 punktów:

| #   | Zadanie                                                                                                                                | Pkt |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | --- |
| A1  | Model, reguły i cena w TS (`lib/`), testy Vitest z przypadków prototypu                                                                | 3   |
| A2  | Komponent React: kontrolki natywne, SVG, leniwy kawałek, zarezerwowana wysokość, bezpieczny przy prerenderze                           | 5   |
| A3  | „Dodaj do zapytania” → `/contact/`: własny klucz stanu, własny nagłówek ramki, niezależnie od `VITE_MM_RESULT_CONTACT`                 | 3   |
| A4  | Konfiguracja w leadzie od kroku 1: walidacja po stronie serwera, D1 `details`, zadanie w Linearze (zabezpieczenie: osobna weryfikacja) | 3   |
| A5  | Sekcja na `/web-development/ecommerce/`, teksty, link do realizacji                                                                    | 2   |
| A6  | Zdarzenia GA4 (pierwsza zmiana, dodanie do zapytania) przez istniejący strażnik                                                        | 1   |
| A7  | Kontrola: axe, 390 i 1280 px, Lighthouse na lokalnym buildzie, limit rozmiaru kawałka                                                  | 2   |

Etap B (3D), 10 punktów:

| #   | Zadanie                                                                    | Pkt |
| --- | -------------------------------------------------------------------------- | --- |
| B1  | Widok 3D za przyciskiem, osobny kawałek, rezerwy (brak WebGL, błąd modelu) | 5   |
| B2  | Model glTF i potok meshopt, limit bajtów pilnowany testem                  | 3   |
| B3  | Próba na fizycznym słabym telefonie (Android) i iPhonie                    | 2   |

## 6. Uruchomienie prototypu

```bash
cd docs/koncepcje/konfigurator/prototyp
npm install
npm test                      # reguły i cena (node --test)
npm run build                 # ./dist: 2d.html, 3d.html, modele glTF
node sprawdz-przegladarka.mjs zrzuty      # zachowanie, axe, zrzuty 390 i 1280
node pomiar.mjs pomiar.json               # tabele z punktu 3
```

Oglądanie ręczne: `node -e "import('./serwer.mjs').then((m) => m.serwuj(4600))"`, potem
`http://127.0.0.1:4600/2d.html` albo `3d.html` (`?gora=1` bez bloku nad konfiguratorem,
`3d.html?ciezki=1` z ciężkim modelem). Ceny, stawki i reguły w `model.mjs` są zmyślone na
potrzeby demo i przed publikacją wymagają zgody właściciela.
