# Integracja Leady → Linear (zespół LEA): dokumentacja operacyjna

Stan opisany: gałąź `integracja`, commit `ccd4450` (odświeżenie MIX-627 z 01.12; poprzednia wersja opisywała `edf8472`, przed tokenem OAuth z MIX-2078 i migracją 0011). Każde twierdzenie o kodzie ma odwołanie `plik:wiersz` względem korzenia repo, liczone na tym commicie. Czego w repo nie widać (panel Cloudflare, Linear, timer na serwerze firmy), jest oznaczone „poza repo”. Każdy punkt prawny i każda liczba retencji jest oznaczona **do zatwierdzenia przez Jakuba**. W przykładach używamy tylko domeny `example.com`; nie ma tu żadnych wartości sekretów.

Klauzula RODO pod formularzami (`VITE_RODO_KLAUZULA`, scalenie `b5517dc`) jest już w `integracja`; domyślnie wyłączona, na Preview do obejrzenia (decyzja 4A z MIX-1842, 16.11).

## 1. Przepływ danych

### 1.1 Trzy wejścia

Każde wejście najpierw zapisuje lead w D1 (`leads`), dopiero potem zgłasza go do Lineara w tle (`waitUntil`). Odpowiedź HTTP nie czeka na Lineara (`functions/api/_linear.ts:3-6`).

| wejście | zapis w D1 | zgłoszenie do Lineara |
|---|---|---|
| formularz kontaktowy, krok 1 (`create`) | `functions/api/contact-submit.ts:304` | `functions/api/contact-submit.ts:324` (tylko gdy zapis się udał) |
| formularz, kroki 2 i 3 (`update`) i porzucenie | `functions/api/contact-submit.ts:374` | komentarz kroku: `functions/api/contact-submit.ts:412`, porzucenie: `functions/api/contact-submit.ts:448` |
| audyt strony (`capture-lead`) | `functions/api/audit/capture-lead.ts:276` albo `:283` (ze zgodą marketingową) (błąd D1 = 500 bez zgłoszenia, `:302-305`) | `functions/api/audit/capture-lead.ts:308` |
| kalkulator wyceny (`public-quote`) | `functions/api/estimation/public-quote.ts:365` albo `:375` (z telefonem) | `functions/api/estimation/public-quote.ts:391` (nie czeka na wycenę) |

Ochrona wejść (nie zmieniana przez integrację): Turnstile `functions/api/contact-submit.ts:280`, limit per IP `functions/api/contact-submit.ts:227`, limit odbiorcy w audycie `functions/api/audit/capture-lead.ts:202`, bramka kalkulatora `functions/api/estimation/public-quote.ts:242` (przy `QUOTE_LIMITS_D1`).

### 1.2 Kolejka `linear_leady` i wysyłka

- Zgłoszenie: `zglosLead` (`functions/api/_linear.ts:994`) wstawia wiersz `stan='kolejka'` (`functions/api/_linear.ts:1008`), blokuje go (`w_toku`), przetwarza i przy okazji drenuje do 5 innych wierszy (`functions/api/_linear.ts:1014`).
- Stany wiersza: `kolejka`, `w_toku`, `wyslany`, `zablokowany` (`migrations/0010_linear_leady.sql:5`). `customer_request`: 0 do zrobienia, 1 gotowa, 2 nie dotyczy (`migrations/0010_linear_leady.sql:6`).
- Tworzenie zadania (`functions/api/_linear.ts:781`): identyfikator zadania w Linearze = identyfikator leada (`functions/api/_linear.ts:850`), więc ponowienie po niepewnym wyniku nie tworzy duplikatu (sprawdza istniejące zadanie, `functions/api/_linear.ts:861-866`). Zadanie dostaje etykietę źródła (`formularz`, `audyt`, `kalkulator`), `bez-firmy` dla poczty prywatnej i `test` na Preview (`functions/api/_linear.ts:825-827`).
- Customer (tylko poczta firmowa): nazwa i `externalId` = domena (`functions/api/_linear.ts:722-730`). Awaria Customera nie wstrzymuje zadania; brakujący Customer Request dokończy ponowienie (`functions/api/_linear.ts:752`).
- Prowadzący i stan: gdy ustawione `LINEAR_PROWADZACY_ID` zadanie jest do niego przypisane (`functions/api/_linear.ts:856`), gdy ustawione `LINEAR_STAN_TRIAGE_ID` trafia do Triage (`functions/api/_linear.ts:857`).
- **Dedup per adres, 1 godzina:** klucz KV `linear:dedup:<SHA-256 e-maila małymi literami>` (`functions/api/_linear.ts:789`), TTL 3600 s (`functions/api/_linear.ts:70`). Drugi lead z tego adresu w ciągu godziny nie tworzy zadania, tylko komentarz „Kolejny lead z tego adresu e-mail” w istniejącym (`functions/api/_linear.ts:795-807`). Klucz jest zapisywany po utworzeniu zadania (`functions/api/_linear.ts:876`).
- Komentarz kroku formularza: raz na krok, blokada KV 24 h (`functions/api/_linear.ts:72`, `functions/api/_linear.ts:1027`); tylko gdy zadanie już istnieje (`stan='wyslany'`).

### 1.3 Ponowienia i timer

- Odstępy po kolejnych porażkach: 1, 5, 15, 60, 180, 360, 720 minut (`functions/api/_linear.ts:63`). Ósma porażka daje `zablokowany` (`functions/api/_linear.ts:64`, `functions/api/_linear.ts:671`). Suma odstępów to 1341 minut, czyli ok. 22 godziny od pierwszej porażki do blokady, plus ziarno timera (15 minut na próbę). Odpowiedź 429 czeka `Retry-After` (do 6 h, `functions/api/_linear.ts:69`) albo 300 s (`functions/api/_linear.ts:68`) i też liczy się jako próba.
- Wiersz zawieszony w `w_toku` dłużej niż 120 s wraca do kolejki (`functions/api/_linear.ts:67`, `functions/api/_linear.ts:972`).
- Endpoint `POST /api/leady/ponow` (`functions/api/leady/ponow.ts:52`) woła `drenujKolejke` (`functions/api/leady/ponow.ts:70`): domyślnie 20 wierszy, najwyżej 50 (`functions/api/_linear.ts:1094`, `functions/api/leady/ponow.ts:46`). Body opcjonalne: `limit` 1–50 i `odblokuj` (zamienia `zablokowany` na `kolejka`, zeruje próby, `functions/api/_linear.ts:1095-1104`).
- Podpis: HMAC-SHA256 z osobnym sekretem `LINEAR_PONOW_SECRET` (minimum 32 znaki, `functions/api/leady/ponow.ts:27` i `:59`), okno 300 s (`functions/api/crm/_podpis.ts:12`), powtórzony nonce = 409 (`functions/api/crm/_podpis.ts:125`). Odpowiedzi: 405 inna metoda niż POST (`functions/api/leady/ponow.ts:53`), 503 wyłączone (`functions/api/leady/ponow.ts:60`), 401 zły podpis, 400 zły body.
- Odpowiedź 200 zawiera liczby: `ponowione`, `w_kolejce`, `zablokowane`, `bez_customer_request`, `czas` (`functions/api/_linear.ts:1113-1114`).
- Harmonogram (poza repo): timer na serwerze firmy co 15 minut, także gdy nie ma nowych leadów; w repo opisuje go tylko komentarz `functions/api/leady/ponow.ts:3`. Szkic z 1.11 wskazuje skrypt `leady/ponow.py` w repo narzędzi (`fdbae50`), nie sprawdzony w tej dokumentacji.

### 1.4 Bez autoryzacji Lineara (zachowanie, gdy brak `LINEAR_TEAM_LEADY_ID` albo brak zarówno pary `LINEAR_CLIENT_ID`+`LINEAR_CLIENT_SECRET`, jak i `LINEAR_API_KEY`)

Moduł jest wyłączony (`functions/api/_linear.ts:689-690`, tryb autoryzacji `functions/api/_linearToken.ts:53-65`). Uwaga: od MIX-2078 samo usunięcie `LINEAR_API_KEY` **nie wyłącza** modułu, gdy ustawiona jest para OAuth. Połowa pary (tylko `LINEAR_CLIENT_ID` albo tylko `LINEAR_CLIENT_SECRET`) bez klucza też wyłącza moduł, z logiem `linear:oauth-niepelne` (`functions/api/_linearToken.ts:58`).

- formularz, audyt i kalkulator działają jak dotąd i zwracają 200: zgłoszenie wraca natychmiast z logiem `linear:wylaczone` (`functions/api/_linear.ts:995-998`), a `contact-submit` nie czeka na wynik (`functions/api/contact-submit.ts:324`);
- lead jest w D1 i w mailu do agencji (`functions/api/contact-submit.ts:327`, `functions/api/audit/capture-lead.ts:317`, `functions/api/estimation/public-quote.ts:430`); liczba zadań w Linearze: 0;
- **wiersz `linear_leady` nie powstaje** (powrót jest przed `INSERT`, `functions/api/_linear.ts:995-1008`). Leady przyjęte w czasie, gdy moduł był wyłączony, nie trafią do Lineara po jego przywróceniu; trzeba je przepisać ręcznie albo jednorazowo zakolejkować (pytanie O3);
- komentarze kroków są pomijane (`functions/api/_linear.ts:1033-1035`);
- `POST /api/leady/ponow` zwraca 503 (`functions/api/leady/ponow.ts:58-61`), a wiersze już zakolejkowane czekają bez zmiany.

Awaria Resend nie wstrzymuje leada: brak `RESEND_API_KEY` to log i wynik `ok:false` (`functions/api/_shared/email.ts:33-35`); odpowiedź formularza ma wtedy `degraded:true` (`functions/api/contact-submit.ts:351`), a błąd 500 `LEAD_NOT_SAVED` tylko gdy zawiodły i D1, i mail (`functions/api/contact-submit.ts:335-348`).

### 1.5 Schemat

```
formularz / audyt / kalkulator ─► Pages Function
   ├─► D1 leads (źródło prawdy)
   ├─► Resend ─► skrzynka agencji (NOTIFY_EMAIL) [+ mail do klienta: audyt, kalkulator]
   └─► (po zapisie, w tle) _linear.ts
          ├─► D1 linear_leady (kolejka i stan)
          ├─► KV: dedup 1 h, blokada kroku 24 h, cache etykiet 1 h
          └─► Linear API: Customer (domena), zadanie w LEA, Customer Request, komentarz
timer (poza repo, 15 min) ─► POST /api/leady/ponow ─► drenujKolejke ─► jak wyżej
```

## 2. Sekrety i zmienne: tylko nazwy

Lista pochodzi z użycia `env.` w `functions/` (bez testów). Wartości ustawia człowiek w panelu Cloudflare Pages (Settings → Variables and Secrets), osobno dla środowiska Production i Preview; repo ich nie zawiera, a bindingi produkcji pochodzą z panelu, nie z pliku (`wrangler.toml:3-10`).

| nazwa | rodzaj | gdzie czytana | uwagi |
|---|---|---|---|
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | sekrety (para) | `functions/api/_linearToken.ts:54-56`, `functions/api/_linearToken.ts:129-130` | aplikacja OAuth „Leady” (MIX-2078), token `client_credentials` ze scope `read,write,customer:write` (`functions/api/_linearToken.ts:34`); para ma pierwszeństwo przed kluczem; token trzymany w KV `linear:oauth:token:…` (bez wartości w logach) |
| `LINEAR_API_KEY` | sekret, zapasowy | `functions/api/_linear.ts:27`, `functions/api/_linear.ts:540`, `functions/api/_linearToken.ts:60-62` | klucz osobisty, używany tylko bez pełnej pary OAuth (log `linear:klucz-osobisty`); brak pary i klucza = moduł wyłączony |
| `LINEAR_PONOW_SECRET` | sekret | `functions/api/leady/ponow.ts:58` | podpis timera, minimum 32 znaki; ta sama wartość po stronie timera (poza repo) |
| `AUDIT_RETENCJA_SECRET` | sekret | `functions/api/audit/retencja.ts:66` | podpis timera retencji audytu, minimum 32 znaki; ta sama wartość po stronie timera (`RETENCJA_SECRET`, poza repo) |
| `AUDIT_RETENCJA_KASUJ` | zmienna | `functions/api/audit/retencja.ts:53` | `tak` = retencja kasuje; brak albo inna wartość = tylko tryb próbny |
| `LINEAR_TEAM_LEADY_ID` | zwykła | `functions/api/_linear.ts:31` | identyfikator zespołu LEA; brak = moduł wyłączony |
| `LINEAR_PROWADZACY_ID` | zwykła | `functions/api/_linear.ts:856` | prowadzący zespół Leady (decyzja 2B) |
| `LINEAR_STAN_TRIAGE_ID` | zwykła, opcjonalna | `functions/api/_linear.ts:857` | stan Triage |
| `SRODOWISKO` | zwykła | `functions/api/_linear.ts:788`, `functions/api/audit/retencja.ts:56` | `preview` = etykieta `test` i przedrostek `[Preview]` w tytule; retencja audytu na Preview kasuje tylko z jawnym `"proba": false` |
| `RESEND_API_KEY`, `NOTIFY_EMAIL` | sekret, zwykła | `functions/api/_shared/email.ts:33`, `functions/api/contact-submit.ts:47` | mail do agencji (zapas, patrz 4) |
| `TURNSTILE_SECRET`, `LEAD_TOKEN_SECRET` | sekrety | `functions/api/contact-submit.ts:280`, `functions/api/_leadToken.ts:23` | ochrona formularza i token edycji leada |
| `CRM_STRONA_SECRET` | sekret | `functions/api/crm/_podpis.ts:17` | podpis GET z CRM (nie dotyczy Lineara) |
| `QUOTE_KEY_HMAC_SECRET` | sekret | `functions/api/estimation/_quoteGate.ts` | limity kalkulatora (nie dotyczy Lineara) |

### 2.1 Rotacja co 90 dni (decyzja 3A: konto info@, dwa klucze tylko do zespołu Leady)

Od MIX-2078 podstawą jest aplikacja OAuth „Leady” (para `LINEAR_CLIENT_ID` + `LINEAR_CLIENT_SECRET`), osobna dla Production i Preview; `LINEAR_API_KEY` to tylko zapas. Termin następnej rotacji zapisuje w zadaniu w Linearze osoba, która ją wykonała. Procedura nie wypisuje wartości.

**Sekret aplikacji OAuth (`LINEAR_CLIENT_SECRET`).** Według komentarza modułu rotacja `client_secret` w Linearze unieważnia wydane tokeny od razu (`functions/api/_linearToken.ts:8-9`), więc okno przerwy jest nieuniknione i trzeba je skrócić:

1. Przygotuj panel Pages (Settings → Variables and Secrets) danego środowiska, zanim zmienisz cokolwiek w Linearze.
2. W Linearze (konto info@, aplikacja „Leady” danego środowiska) wygeneruj nowy `client_secret`. Nie kopiuj go do czatu ani do pliku w repo.
3. Od razu wpisz go jako sekret `LINEAR_CLIENT_SECRET` w tym samym środowisku i uruchom nowe wdrożenie (zmiana sekretu działa dopiero na nowym wdrożeniu).
4. Stary token z KV dostanie 401; moduł raz na wywołanie bierze nowy token i ponawia (`functions/api/_linear.ts:578-584`). Zgłoszenia z okna przerwy liczą się jako próby (`functions/api/_linear.ts:665-666`) i wejdą przy następnym biegu timera.
5. Sprawdź: formularz testowy daje zadanie w LEA w czasie krótszym niż 60 s (na produkcji tylko jeden lead próbny z etykietą `test`, potem Canceled), a wywołanie `ponow` zwraca 200 z `zablokowane: 0`. Jeśli zablokowane > 0, powtórz z `{"odblokuj": true}`.

**Klucz zapasowy (`LINEAR_API_KEY`), jeśli jest ustawiony.** Nowy klucz (konto info@, tylko zespół LEA) → sekret w panelu → nowe wdrożenie → test jak w kroku 5 → dopiero wtedy unieważnij stary klucz w Linearze. Przy działającej parze OAuth klucz nie jest używany, więc test kroku 5 go nie sprawdza; do sprawdzenia klucza potrzebne byłoby czasowe usunięcie pary (tylko na Preview).

**`LINEAR_PONOW_SECRET`** wymaga jednoczesnej zmiany po obu stronach (Pages i timer); do tego czasu `ponow` odpowiada 401, a kolejka rośnie bez straty danych. Najlepiej robić ją po ponowieniu timera ręcznie i w oknie 15 minut.

Zapas na przerwy: 7 prób w ok. 22 godziny (1.3), więc kilkuminutowe okno rotacji nie blokuje leadów.

## 3. Rollback

- **Wyłączenie Lineara bez cofania kodu:** usuń ze środowiska (Production albo Preview) `LINEAR_TEAM_LEADY_ID` i uruchom nowe wdrożenie. To jedna zwykła zmienna, łatwa do przywrócenia, i wyłącza moduł niezależnie od trybu autoryzacji (`functions/api/_linear.ts:689-690`). Samo usunięcie `LINEAR_API_KEY` **nie wystarcza**, gdy ustawiona jest para OAuth (1.4); alternatywą jest usunięcie wszystkich trzech: `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` i `LINEAR_API_KEY`. Oczekiwane zachowanie: jak w 1.4 (formularze 200, 0 zadań, lead w D1 i w mailu, `ponow` 503, w logach `linear:wylaczone`). Dane w D1 i zadania już założone w Linearze zostają. Próba na Preview (wyłączenie → formularz działa, 0 zadań, lead w D1 i w mailu) jest kryterium MIX-627; kryterium w karcie mówi „usunięcie `LINEAR_API_KEY`”, co przy parze OAuth trzeba czytać jako wyłączenie modułu jednym z dwóch sposobów powyżej.
- **Powrót do Lineara:** przywróć zmienną (albo sekrety), nowe wdrożenie, wywołanie `ponow` z `{"odblokuj": true}`. Leady z okresu wyłączenia nie mają wiersza w kolejce (1.4).
- **Pełny rollback:** cofnięcie scalenia (`git revert -m 1 <SHA scalenia>` na `main`) i wdrożenie przez CI. Migracje nie są cofane: tabele `linear_leady` i `rate_counters` zostają nieużywane, a kolumny z 0011 mają wartości domyślne i stary kod ich nie czyta (sam plik migracji to zapisuje, `migrations/0011_leads_audyt_zgoda.sql:1-3`). Kopia bazy sprzed migracji jest warunkiem wdrożenia produkcji.

## 4. Alarmy, SLA Jakuba (2B), mail zapasowy i przegląd po 30 dniach (5A)

Decyzje Jakuba z MIX-490: prowadzącym zespół Leady jest Jakub (2B, 30.10); SLA: kontakt do 1 dnia roboczego, oferta do 5 dni, zamknięcie do 30 dni, z automatycznym przypisaniem do prowadzącego (P4 A, 30.10; zadanie jest przypisane przez `LINEAR_PROWADZACY_ID`, `functions/api/_linear.ts:856`). Klucze tworzy konto info@ i rotuje co 90 dni (3A). Mail do agencji zostaje jako zapas, z przeglądem po 30 dniach od wdrożenia produkcji (5A).

Sygnały alarmowe, które daje kod:

| sygnał | gdzie | znaczenie | reakcja |
|---|---|---|---|
| `zablokowane > 0` w odpowiedzi `ponow` | `functions/api/_linear.ts:1113` | lead nie wszedł do Lineara po 8 próbach | ustal przyczynę (log `[linear] lead <id>: <kod> (próba n, stan)`, `functions/api/_linear.ts:676`), napraw, `odblokuj` |
| `bez_customer_request > 0` długo | `functions/api/_linear.ts:1114` | zadanie jest, brak Customer Request | zwykle uprawnienia klucza do Customers |
| `ponow` odpowiada 503 | `functions/api/leady/ponow.ts:60` | brak `LINEAR_PONOW_SECRET`, autoryzacji (pary OAuth i klucza) albo identyfikatora zespołu (`functions/api/leady/ponow.ts:59`) | sprawdź zmienne środowiska (sekcja 2) |
| `ponow` odpowiada 401 | `functions/api/leady/ponow.ts:62` | rozjazd `LINEAR_PONOW_SECRET` albo zegara timera | porównaj datę serwera timera, sekret zmieniaj tylko według 2.1 |
| log `linear:brak-tabeli` | `functions/api/_linear.ts:961` | migracja 0010 nie jest na bazie | sekcja 5 |
| log `linear:wylaczone` na produkcji | `functions/api/_linear.ts:996` | brak `LINEAR_TEAM_LEADY_ID` albo autoryzacji (zamierzone przy rollbacku, sekcja 3) | sekcja 2 |
| log `linear:oauth-niepelne` | `functions/api/_linearToken.ts:58` | ustawiona tylko połowa pary OAuth | uzupełnij brakujący sekret; do tego czasu działa klucz zapasowy albo moduł jest wyłączony |
| log `linear:klucz-osobisty` na produkcji | `functions/api/_linearToken.ts:61` | moduł działa na kluczu zapasowym, nie na aplikacji OAuth | sprawdź parę OAuth (sekcja 2) |
| log `linear:oauth-wyjatek <nazwa>` | `functions/api/_linearToken.ts:261` | wyjątek przy pobieraniu tokenu (sieć, Linear) | lead czeka w kolejce; przy powtarzaniu sprawdź aplikację w Linearze |

Poza repo: timer wysyła alarm, gdy kolejne biegi kończą się błędem (szkic z 1.11, nie sprawdzone tu); odbiorca alarmu to pytanie O1. Lead nie ginie, gdy alarm zawiedzie: leży w D1 i w mailu do agencji.

Mail zapasowy: wysyłka do `NOTIFY_EMAIL` pozostaje bez zmian we wszystkich trzech wejściach (`functions/api/contact-submit.ts:327`, `functions/api/audit/capture-lead.ts:317`, `functions/api/estimation/public-quote.ts:275`). Przegląd po 30 dniach: ocena, czy mail jest nadal potrzebny (stosunek leadów w mailu do zadań w LEA), z decyzją Jakuba. Zadanie przeglądu zakłada L-SYS w dniu wdrożenia produkcji (MIX-627, zakres).

## 5. Migracje

Dwie migracje mają numer 0010 i różne nazwy plików; obie są idempotentne (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`):

| plik | zawartość | idempotencja |
|---|---|---|
| `migrations/0010_linear_leady.sql` | tabela `linear_leady` z kluczem obcym do `leads` (`migrations/0010_linear_leady.sql:8`) i indeksem | `migrations/0010_linear_leady.sql:7`, `:21` |
| `migrations/0010_rate_counters.sql` | tabela `rate_counters` limitów kalkulatora | `migrations/0010_rate_counters.sql:8`, `:14` |

Wrangler śledzi migracje po nazwie pliku, więc zbieżność numerów nie blokuje zastosowania. Plik `0010_rate_counters.sql` jest już w kodzie produkcji (`4557de6`); czy został zastosowany na bazie, rozstrzyga tylko polecenie poniżej.

Od MIX-2447 w `integracja` jest też **`migrations/0011_leads_audyt_zgoda.sql`**: cztery `ALTER TABLE leads ADD COLUMN` (zgoda marketingowa z audytu i `website_retain_until`) i indeks (`migrations/0011_leads_audyt_zgoda.sql:11-15`). Nie jest idempotentna przy ręcznym powtórzeniu (`ADD COLUMN` drugi raz = błąd), ale wrangler stosuje każdy plik raz. Kod używa tych kolumn tylko przy audycie na żywo (`AUDIT_NA_ZYWO=1`, `functions/api/audit/_szczegolyAudytu.ts:40-41`; zapis `functions/api/audit/capture-lead.ts:281-285`); przy wyłączonej fladze zapis jest jak przed 0011 (`functions/api/audit/capture-lead.ts:274`).

Kolejność na produkcji (wykonuje człowiek po `TAK <SHA>`; w tej dokumentacji niczego nie uruchamiamy):

1. Kopia bazy `mixture-db`, sprawdzona (kod 0, rozmiar, liczba tabel).
2. `wrangler d1 migrations list mixture-db --remote`: oczekujące mają być wyłącznie pliki migracji obecne we wdrażanym SHA, a nieobecne na bazie. Dla `ccd4450`: `0010_linear_leady.sql`, `0011_leads_audyt_zgoda.sql`, a `0010_rate_counters.sql` tylko jeśli jeszcze nie zastosowany. Karta MIX-627 zakładała „tylko 0010”; wdrożenie SHA z 0011 wymaga zgody lidera na tę listę (albo wdrożenia SHA sprzed 0011). Każdy inny oczekujący plik = stop i pytanie (`docs/estimation/ZASADY-PRACY.md:51-53`: produkcyjna baza tylko przez `migrations apply --remote`, nigdy `execute --file`).
3. `wrangler d1 migrations apply mixture-db --remote`.
4. Ponowne `migrations list --remote`: 0 oczekujących.
5. Dopiero potem scalenie do `main` i wdrożenie przez CI.

## 6. Dane osobowe

Wszystkie punkty tej sekcji o podstawie prawnej, retencji i usuwaniu są **do zatwierdzenia przez Jakuba**.

### 6.1 Co trafia do Lineara

| dane | gdzie w Linearze | odwołanie |
|---|---|---|
| tytuł: domena firmowa albo „osoba prywatna” i temat; nigdy imię, e-mail ani telefon | tytuł zadania | `functions/api/_linear.ts:286` |
| imię, e-mail, telefon, firma, WWW, pakiet, budżet, rodzaj projektu | opis zadania (tabela) | `functions/api/_linear.ts:403`, `functions/api/_linear.ts:416-425` |
| wiadomość (do 4000 znaków) | opis zadania, komentarz kroku | `functions/api/_linear.ts:445-448`, `functions/api/_linear.ts:469` |
| odpowiedzi kalkulatora (po polsku, MIX-2195) i widełki | opis zadania | `functions/api/_linear.ts:437-443` |
| wynik audytu, adres strony, skrót wyników; o PDF tylko informacja „zapisany” (bez klucza R2 od MIX-2194) | opis zadania | `functions/api/_linear.ts:428-435` |
| temat, budżet, 200 znaków wiadomości | Customer Request | `functions/api/_linear.ts:457` |
| domena firmowa (nie osoba) | Customer | `functions/api/_linear.ts:722` |

Pomijane pola: nazwy pasujące do `token|secret|captcha|passw|haslo|^ip$|agent` (`functions/api/_linear.ts:292`). Adres IP nie trafia do Lineara ani do D1. Logi modułu zawierają tylko identyfikator leada i kod błędu (`functions/api/_linear.ts:18`); formularze mają własne `console.error`, których treść nie była przeglądana (pytanie O7).

### 6.2 Retencja

| miejsce | okres | stan |
|---|---|---|
| leady z audytu w D1 (`source='audit'`) | 12 miesięcy od audytu (`created_at`; późniejsza zmiana leada nie przedłuża), jeśli lead nie został klientem | MIX-1371 A z poprawką MIX-1842; kasowanie: `functions/api/audit/_retencja.ts` przez `POST /api/audit/retencja` (MIX-1820) |
| leady z formularza i kalkulatora w D1, zadania w Linearze | 12 miesięcy od ostatniego kontaktu | tekst klauzuli `data/content/common.ts`; mechanizmu usuwania w kodzie jeszcze nie ma (MIX-1820 obejmuje tylko audyt; zadania w Linearze poza repo) |
| PDF audytu w R2 (`audit/…`) | 30 dni od wgrania | MIX-1371 A (zastępuje 90 dni z MIX-627); kasowanie: `functions/api/audit/_retencja.ts` (MIX-1820) |
| adres strony (`website`, `source_url`) leada z audytu | 90 dni: od `website_retain_until` (zapis na żywo, `functions/api/audit/capture-lead.ts:56`, `:270`) albo od zapisu leada (stary przepływ, MIX-2501) | MIX-2498/MIX-2501; czyszczenie: `functions/api/audit/_retencja.ts:89-90`, uruchamiane codziennie z crona Workera `workers/wynik-mm` (`workers/wynik-mm/wrangler.toml:29`); baza bez 0011 = reguła pominięta (`functions/api/audit/_retencja.ts:198-202`) |
| `linear_leady` | razem z leadem (retencja usuwa wiersz jawnie przed leadem) | `migrations/0010_linear_leady.sql:8` |
| KV: dedup adresu / blokada kroku / licznik odbiorcy audytu / powiadomienia | 1 h / 24 h / 24 h / 30 dni | `functions/api/_linear.ts:70`, `functions/api/_linear.ts:72`, `functions/api/audit/capture-lead.ts:202`, `functions/api/contact-submit.ts:440` |
| rejestr podpisów `crm_zapytania` | ok. 10 minut | `functions/api/crm/_podpis.ts:116` |

Decyzja Jakuba z 02.11 (MIX-627): 12 miesięcy dla leadów i 90 dni dla PDF z audytu. Nowsza decyzja z 16.11 (MIX-1371 A): PDF z audytu 30 dni, dane kontaktowe leada z audytu 12 miesięcy, jeśli nie został klientem.

#### 6.2.1 Wykonanie retencji audytu (MIX-1820)

- `POST /api/audit/retencja` (`functions/api/audit/retencja.ts`), podpis HMAC jak `leady/ponow`, ale osobny sekret `AUDIT_RETENCJA_SECRET` (≥ 32 znaki) i prefiks `audyt-retencja:v1:`. Wywołanie: `scripts/audit-retencja.mjs` (env `RETENCJA_URL`, `RETENCJA_SECRET`), timer na serwerze firmy raz na dobę (poza repo, obok `leady-ponow.timer`).
- Klient (nie kasowany): `status='converted'`, ustawione `user_id` albo konto w `users` z tym samym adresem.
- Tryb próbny jest domyślny. Kasowanie tylko przy `AUDIT_RETENCJA_KASUJ=tak`, bez `"proba": true` w body, a na Preview (`SRODOWISKO=preview`, bez względu na wielkość liter) dodatkowo z jawnym `"proba": false`.
- Lead: 12 miesięcy od audytu (`created_at`, MIX-1842); dla 29.02 próg to 28.02 rok wcześniej. Oba DELETE (kolejka Lineara i lead) w jednym `DB.batch`, z ponownym warunkiem klienta.
- Na przebieg najwyżej 1000 plików i 200 leadów; reszta w kolejnym dniu. Odpowiedź i log `[audyt:retencja]`: liczby, id leadów, klucze plików.
- Nie obejmuje: zadań i Customerów w Linearze, kopii w skrzynce agencji (mail z PDF) ani kopii zapasowych D1.

### 6.3 Usuwanie na żądanie osoby

Termin odpowiedzi: 1 miesiąc od zgłoszenia; procedura ma status **do zatwierdzenia przez Jakuba**. Zgłoszenie przyjmuje Jakub; nikt inny nie usuwa danych sam. Kroki (przykładowy adres: `osoba@example.com`):

1. Zapisz zgłoszenie (data, kanał) i potwierdź tożsamość, zanim odpowiesz z jakimikolwiek danymi.
2. D1, tylko odczyt: `SELECT id, details FROM leads WHERE lower(email) = 'osoba@example.com'` i zapisz identyfikatory leadów. Z `details` odczytaj klucz pliku PDF (`pdf_key`) przed usunięciem leada.
3. Wyceny kalkulatora: najpierw `est_quotes` po `lead_id`, bo klucz obcy ma `ON DELETE SET NULL` (`migrations/0003_estimation_core.sql:161`), a nazwa wyceny zawiera e-mail (`functions/api/estimation/public-quote.ts:396`). Odpowiedzi i pozycje wyceny usuwają się kaskadowo (`migrations/0003_estimation_core.sql:186`).
4. `DELETE FROM leads WHERE id = ?` usuwa też `linear_leady` (kaskada).
5. Linear: usuń zadanie (identyfikator w `linear_leady.identifier`, odczytany przed krokiem 4), jego komentarze i Customer Request; Customera (domena firmy) zostaw, gdy ma inne zadania. Sprawdź wyszukiwarką Linear po e-mailu i telefonie.
6. R2: usuń obiekt `pdf_key`. KV: klucze wygasają same (maksymalnie 30 dni); można je usunąć wcześniej po nazwie z sekcji 6.2.
7. Skrzynka agencji (`NOTIFY_EMAIL`) i log wysyłek Resend: usuń wiadomości z adresem osoby; retencję logów dostawcy trzeba sprawdzić (pytanie O6).
8. Kopie zapasowe bazy: dane wracają przy przywróceniu; podaj osobie termin wygaśnięcia kopii (pytanie O6).
9. Powtórz zapytania z kroku 2 i wyszukiwanie w Linear: 0 wyników. Wpisz do rejestru żądań: data, identyfikator leada, miejsca, wykonawca.

### 6.4 Kto ma dostęp (role)

| rola | dostęp |
|---|---|
| administrator konta Cloudflare | D1, KV, R2, sekrety Pages, logi |
| konto wdrażające (CI) | wdrożenie; sekrety CI to osobna lista (`.github/workflows/ci.yml:141`) |
| administrator workspace Linear | wszystkie zadania, Customerzy, komentarze i klucze |
| członkowie zespołu LEA | zadania leadów i komentarze; prowadzący jest przypisany do zadania |
| odbiorca `NOTIFY_EMAIL` | pełna treść maili z formularzy |
| administrator konta Resend | log wysyłek |
| operator timera ponowień (serwer firmy) | wywołanie `ponow`; w logu tylko liczby i kody |

Zmiana ról: tylko za decyzją Jakuba. Lista osób w każdej roli jest poza repo (pytanie O5).

## 7. Pytania otwarte do Jakuba

Każde ma rekomendację; numery zbierają raport odbioru.

| id | pytanie | rekomendacja |
|---|---|---|
| O1 | Kto dostaje alarm ponowień (zablokowane > 0)? | L-SYS (sprawa techniczna), a Jakub tylko leady po SLA |
| O2 | Jak wykonywana jest retencja? | audyt: automat `POST /api/audit/retencja` (PDF 30 dni, lead 12 miesięcy od audytu, 6.2.1, MIX-1820); formularz i kalkulator: kwartalny przegląd ręczny z listą w Linearze, osobne zadanie na automat |
| O3 | Co z leadami z okresu bez klucza (brak wiersza w kolejce)? | jednorazowy skrypt zakolejkowania po przywróceniu klucza, w zadaniu z oznaczeniem czasu |
| O4 | Czy poczta prywatna ma trafiać do Lineara w opisie zadania (e-mail jawnie)? | **rozstrzygnięte 16.11 (MIX-1842, 2A): tak**; tytuł pozostaje bez danych |
| O5 | Kto jest w rolach z sekcji 6.4 i kto może usuwać zadania w Linear? | lista imienna w rejestrze poza repo, zmiany przez Jakuba |
| O6 | Retencja logów Resend i kopii zapasowych D1: jaka? | sprawdzić w panelach i wpisać do odpowiedzi osobie |
| O7 | Czy `console.error` w formularzach może zawierać treść błędu bazy z wartościami pól? | przegląd w osobnym zadaniu, bez zmiany tej integracji |
| O8 | Podstawa prawna (zgoda czy działania przed umową) i umowy powierzenia z Linear, Cloudflare, Resend: podpisane? | **umowy powierzenia rozstrzygnięte 16.11 (MIX-1842, 3: zaakceptowane w panelach)**; podstawa prawna zgodnie z odpowiedzią z 02.11 (bez osobnej zgody) |
