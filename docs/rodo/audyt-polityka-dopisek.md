# Szkic: dopisek do polityki prywatności — bezpłatny audyt strony

Status: SZKIC do akceptacji właściciela (decyzja P5 = A, źródło [S9]). Tekst nie jest jeszcze na stronie.
Strona polityki prywatności w serwisie nie jest zmieniana w tej karcie. Znaczniki w nawiasach kwadratowych
([K1], [S1] itd.) wskazują, skąd pochodzi każde zdanie; lista źródeł jest na końcu. Przed wgraniem znaczniki
usuwamy, zostaje sam tekst dla odwiedzającego.

---

## Bezpłatny audyt strony („Audyt 360”)

Na stronie możesz bezpłatnie sprawdzić swoją stronę internetową. Poniżej piszemy, jakie dane wtedy
zbieramy, po co, jak długo je trzymamy i komu je przekazujemy.

### 1. Adres sprawdzanej strony

- **Co:** adres strony, którą wpisujesz do audytu [S1].
- **Po co:** żeby zmierzyć stronę i pokazać Ci wynik [S1].
- **Jak długo:** wynik pomiaru razem z adresem trzymamy najwyżej 24 godziny, żeby ponowne sprawdzenie
  tej samej strony nie wymagało nowego pomiaru [K1] [K2]. Jeśli zostawisz e-mail po pełny raport,
  adres strony zapisujemy razem z Twoim zgłoszeniem na 90 dni, a potem usuwamy go z tego zgłoszenia [K3] [S1].
- **Komu przekazujemy:** adres strony wysyłamy do usługi Google PageSpeed Insights (Google), która mierzy
  szybkość i jakość strony [K4] [S7].
- **Podstawa prawna:** wykonanie usługi, o którą prosisz (art. 6 ust. 1 lit. b RODO). Zwykle adres strony
  firmy nie jest daną osobową; może nią być, gdy strona należy do jednoosobowej firmy [S1].

### 2. Adres IP

- **Co:** adres IP urządzenia, z którego robisz audyt [S2].
- **Po co:** żeby ograniczyć nadużycia, czyli liczbę audytów i zgłoszeń z jednego adresu w ciągu godziny
  [K5] [S2].
- **Jak przechowujemy:** adresu IP nie zapisujemy w żadnej bazie ani pamięci podręcznej w jawnej postaci.
  Zapisujemy tylko jego skrót kryptograficzny liczony z tajnym kluczem (HMAC-SHA-256 z solą) [K6]. Bez
  tego klucza nie da się sprawdzić, czy skrót pasuje do danego adresu IP. Skrót nadal może być daną
  osobową, dlatego go opisujemy [S2]. Jeśli klucz nie jest ustawiony, audyt w ogóle nie działa i nie
  zapisuje nic [K7].
- **Jak długo:** licznik ze skrótem wygasa po 1 godzinie [K5].
- **Komu przekazujemy:** adres IP trafia (bez zapisu u nas) do dostawcy ochrony przed automatami
  (sprawdzenie, czy formularz wysyła człowiek) [K8].
- **Podstawa prawna:** nasz prawnie uzasadniony interes, czyli ochrona usługi przed nadużyciami
  (art. 6 ust. 1 lit. f RODO).

### 3. Nazwa firmy (wyszukanie firmy w Mapach Google)

- **Co:** nazwa firmy albo identyfikator wizytówki firmy w Mapach Google, gdy je podasz [K9].
- **Po co:** żeby pokazać ocenę i liczbę opinii firmy w Mapach Google [K9] [S3].
- **Komu przekazujemy:** nazwę firmy wysyłamy do usługi Google Places (Google) [K9] [S3] [S8].
- **Jak długo:** wynik wyszukania jest częścią wyniku audytu i znika razem z nim po 24 godzinach [K1] [K2].
  Jeśli zostawisz e-mail po pełny raport, nazwę firmy zapisujemy razem ze zgłoszeniem i trzymamy tak
  długo jak zgłoszenie (punkt 4) [K15] [K11].
- **Podstawa prawna:** wykonanie usługi, o którą prosisz (art. 6 ust. 1 lit. b RODO). Są to dane firmy,
  zwykle nie dane osobowe [S3].

Uwaga do szkicu (nie dla odwiedzającego): specyfikacja przewiduje także miasto i hasła w części „Gdzie
jesteś w Google” [S3]. W obecnym kodzie do Google Places trafia tylko nazwa firmy albo identyfikator
wizytówki [K9]. Zdanie o mieście i hasłach dopisujemy, gdy ta część zostanie włączona.

### 4. E-mail i telefon (prośba o pełny raport)

- **Co:** adres e-mail (wymagany), numer telefonu (nieobowiązkowy) i nazwa firmy (gdy ją podasz), gdy prosisz o szczegóły wyniku
  i pełny raport [K10] [S4] [S5].
- **Po co:** żeby pokazać szczegóły wyniku, przygotować i wysłać pełny raport oraz napisać do Ciebie
  w sprawie tego raportu [S4] [S5].
- **Jak długo:** zgłoszenie usuwamy automatycznie po 12 miesiącach od audytu, chyba że w tym czasie
  zostałeś naszym klientem [K11]. Każdy nowy audyt to nowe zgłoszenie z własnym terminem; późniejsza
  zmiana zgłoszenia nie wydłuża terminu [K11]. Raport w pliku PDF dołączony do zgłoszenia usuwamy po
  30 dniach [K12].
- **Komu przekazujemy:** dostawcy wysyłki e-maili (wysyłka raportu) i naszemu systemowi obsługi
  zgłoszeń [K13].
- **Podstawa prawna:** działania na Twoje żądanie przed ewentualną umową (art. 6 ust. 1 lit. b RODO).

### 5. Zgoda na porady e-mailem (nieobowiązkowa)

- **Treść zgody:** „Chcę dostawać porady o stronach i marketingu” [K14] [S5] [S6].
- **Jak działa:** pole jest osobne, nieobowiązkowe i domyślnie puste [S5] [S6]. Bez zaznaczenia piszemy
  tylko w sprawie Twojego raportu [S5].
- **Co zapisujemy:** fakt zgody, datę i godzinę jej wyrażenia oraz skrót treści zgody, na którą się
  zgodziłeś [K14] [S4].
- **Jak długo:** do odwołania zgody [S4], najdłużej tak długo jak samo zgłoszenie (punkt 4) [K11].
- **Jak odwołać:** w każdej chwili, odpisując na dowolną naszą wiadomość albo pisząc na adres kontaktowy
  podany w tej polityce. Odwołanie nie wpływa na zgodność z prawem wiadomości wysłanych wcześniej.
- **Podstawa prawna:** Twoja zgoda (art. 6 ust. 1 lit. a RODO) oraz zgoda na otrzymywanie informacji
  handlowych e-mailem wymagana przez przepisy o komunikacji elektronicznej.

### 6. Statystyki odwiedzin

Zdarzenia audytu liczymy w statystykach Google tylko po Twojej zgodzie na pliki analityczne. Do statystyk
nie trafia ani adres sprawdzanej strony, ani e-mail [S4]. Podstawa prawna: Twoja zgoda na pliki
analityczne (art. 6 ust. 1 lit. a RODO), którą możesz w każdej chwili zmienić w ustawieniach plików
cookie [S4].

---

## Źródła (kod w repozytorium strony, gałąź `p7-mix-2500`, i specyfikacja)

Kod (ścieżki względem katalogu głównego repozytorium):

- [K1] `functions/api/audit/run_audit.ts:338` — wynik w pamięci podręcznej z czasem życia 86 400 s (24 h).
- [K2] `functions/api/audit/_szczegolyAudytu.ts:17` — szczegóły audytu pod identyfikatorem: 86 400 s;
  pilnuje test `functions/api/audit/kvAdres24h.test.ts`.
- [K3] `functions/api/audit/capture-lead.ts:59` — `RETENCJA_ADRESU_DNI = 90` (adres strony przy zgłoszeniu).
- [K4] `functions/api/audit/_psi.ts:186` — zapytanie do PageSpeed Insights z adresem strony.
- [K5] `functions/api/audit/run_audit.ts:237` i `functions/api/audit/capture-lead.ts:202` — okno licznika
  IP 3600 s.
- [K6] `functions/api/_shared/publicGate.ts:145` i `functions/api/_shared/publicGate.ts:173` — klucz
  licznika = HMAC-SHA-256(sól `AUDIT_IP_SALT`, IP po normalizacji); test
  `functions/api/audit/skrotIp.test.ts`.
- [K7] `functions/api/_shared/publicGate.ts:143`, `functions/api/audit/run_audit.ts` i
  `functions/api/audit/capture-lead.ts` (kontrola soli na początku obsługi) — brak soli = odmowa 503,
  zero zapisów; test `functions/api/audit/skrotIp.test.ts`.
- [K8] `functions/api/_shared/security.ts:59` i `functions/api/_shared/security.ts:128` — IP w zapytaniu
  weryfikacji ochrony przed automatami.
- [K9] `functions/api/audit/run_audit.ts:437` — wyszukanie w Google Places: tylko nazwa firmy albo
  identyfikator wizytówki.
- [K10] `functions/api/audit/capture-lead.ts:293` — zapis zgłoszenia: e-mail, telefon, zgoda, termin adresu.
- [K11] `functions/api/audit/_retencja.ts:4` i `functions/api/audit/_retencja.ts:31` — usunięcie zgłoszenia
  z audytu po 12 miesiącach od zapisu (`created_at`), klient nigdy nie jest usuwany.
- [K12] `functions/api/audit/_retencja.ts:30` — plik PDF usuwany po 30 dniach.
- [K13] `functions/api/audit/capture-lead.ts:29` — wiadomości e-mail z raportem i powiadomienie zespołu.
- [K14] `lib/audit/zgodaMarketingowa.ts:6` i `functions/api/audit/capture-lead.ts:277` — treść zgody,
  zapis czasu i skrótu treści.
- [K15] `functions/api/audit/capture-lead.ts:299` i `functions/api/audit/capture-lead.ts:300` — nazwa firmy
  z formularza zapisana w zgłoszeniu (pola `name` i `company`).

Specyfikacja `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md`:

- [S1] wiersz „Adres strony”: `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:160` (decyzja P2).
- [S2] wiersz „Adres IP”: `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:161`.
- [S3] wiersz „Firma, miasto, hasła”: `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:162` (decyzja P7).
- [S4] wiersze „E-mail, telefon”, „Zgoda marketingowa”, „Zdarzenia GA4”:
  `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:163-165`.
- [S5] ekran E4 (pola i treść zgody): `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:147`.
- [S6] decyzja P4: `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:172`.
- [S7] pomiar PageSpeed Insights (PSI API) z adresem strony: `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:41`.
- [S8] decyzja P5 (odbiorcy w dopisku): `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:173`.
- [S9] decyzja P5 = A (tekst piszemy my, właściciel akceptuje): `~/kod/karta-bieg-p7/SPEC-MIX-1315-audyt-na-zywo.md:173`.

Różnice tekstu od specyfikacji (do decyzji lidera, specyfikacja nie jest zmieniana):

1. Termin zgłoszenia: specyfikacja (wiersz 163 i podpis E4 w wierszu 147) mówi „12 miesięcy od ostatniego
   kontaktu”; kod usuwa zgłoszenie 12 miesięcy od audytu [K11]. Szkic opisuje stan kodu.
2. Skrót IP: specyfikacja (wiersz 161) mówi „SHA-256 z dzienną solą”; kod używa HMAC-SHA-256 ze stałą
   solą z ustawień, a licznik żyje 1 h [K5] [K6].
3. Google Places: specyfikacja (wiersz 162) wymienia miasto i hasła; kod wysyła tylko nazwę firmy [K9].
