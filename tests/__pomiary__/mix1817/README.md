# MIX-2554 — pomiary przygotowania odbioru MIX-1817 (konfigurator wyceny Z12)

Pomiar na Preview: `https://dev.mixturemarketing-stona.pages.dev`, 3.12 16:12 (kod Preview 5244f78, przyrząd b3b6d19),
bieg L-SYS `bash scripts/measure-mix1817.sh` przez `ciezki-bieg` (etykieta mix-2554-pomiar-r2, rc 0).

- `bundle.jsonl` — K2, rozmiar JS (gzip -9, bajty) z manifestu Vite (`scripts/measure-mix1817-bundle.sh`):
  `main-*` = b932d92, `int-*` = integracja + zmiany tej karty (bez zmian w kodzie strony). `-off` = przełączniki
  VITE_MM_* niezdefiniowane, `-on` = 8 przełączników konfiguratora = 1. `page_load_gzip` = wejście + statyczne
  domknięcie `components/pages/WycenaCalculator.tsx`; `total_gzip` = z importami dynamicznymi.
  Para porównania K2 (konfigurator włączony wobec `main` bez niego): **int-on vs main-off**:
  `total_gzip` 1284997 − 1277735 = +7262 B; `page_load_gzip` 172811 − 172654 = +157 B (próg ≤ 10 kB).
  Najgorsza para dla `total_gzip`: int-on vs main-on: `total_gzip` 1284997 − 1277475 = +7522 B.
  Najgorsza para dla `page_load_gzip`: int-off vs main-off: `page_load_gzip` 172815 − 172654 = +161 B.
  Liczby z 3.12: `git show 780d947:tests/__pomiary__/mix1817/bundle.jsonl` (obecny `bundle.jsonl` ma dane z 14.12).
- `lighthouse.tsv` — K2, Lighthouse 13.6.0 ×3 mobile na `/wycena/`: wynik, TBT, LCP, FCP, CLS, JS na bieg + mediana.
- `e2e/` — K1 i K3, lejek `wycena` (komputer + telefon) z `--wyslij-testowo`:
  `report.md` i `results.json` (18 sprawdzeń), `wycena-wysylka-{desktop,mobile}.json` (status POST public-quote,
  nagłówek testowy Turnstile, nagłówek wyniku, `frameMs` i długie zadania po kliknięciu „Wyślij i umów rozmowę”),
  `wycena-posty-{desktop,mobile}.json`, `shots/` (zrzut ostrzeżenia telefonu, krok 03).
- Poza repo (rozmiar albo dane logowania): ślady wydajności `trace-wycena-*.json` (25 MB) i surowe raporty
  Lighthouse z 16:12 — `/dane/mixture/karta-tmp/p7/mix2554-pomiar-1203-r2/` na serwerze. Surowe raporty Lighthouse
  zawierały ciasteczko sesji Access, dlatego od r3 skrypt zapisuje je tylko poza repo (`$MIX1817_SUROWE`), a do
  tego katalogu trafiają kopie oczyszczone `lighthouse-{1,2,3}.json` (`scripts/measure-mix1817-clean.mjs`).
- Strażnik: `tests/scripts/pomiarySekrety.test.ts` — każdy plik w `tests/__pomiary__/` bez ciasteczka i nagłówków
  Access oraz bez napisu w kształcie JWT.

## MIX-1817 — odbiór całości (14.12 r2, nadpisuje liczby z 3.12)

Pomiar na Preview `https://dev.mixturemarketing-stona.pages.dev` 14.12 ok. 01:47 (kod Preview = `origin/dev` bdd4b41, wgrany 01:21:15;
dowód: Lighthouse i ślady e2e ładują `index-CU7j3gza.js` i `WycenaCalculator-CEl1k54e.js`, te same nazwy co w logu CI tego wgrania),
bieg `bash scripts/measure-mix1817.sh` przez `bieg_testow.py` (etykieta mix1817-pomiar-r2, serwer: dane Access tylko tam), rc 0.

- `e2e/` — lejek `wycena` (komputer + telefon): 18 sprawdzeń OK, 0 błędów, 0 ostrzeżeń; POST public-quote 200,
  `testHeader` 1; `frameMs` 2084 / 2052 ms, `longTasksMs` 0 / 0.
- `lighthouse.tsv` + oczyszczone `lighthouse-{1,2,3}.json` — wynik 100/100/100, TBT 91/77/19 ms, LCP 959/949/1045 ms.
- `bundle.jsonl` — `base-*` = 4183c52, `int-*` = bdd4b41 (`scripts/measure-mix1817-bundle.sh`, chmura). Para
  int-on vs base-on: `total_gzip` 1294366 − 1290616 = +3750 B; `page_load_gzip` 173376 − 173252 = +124 B; najgorsza para int-off vs base-on: `total_gzip` +3758 B,
  `page_load_gzip` +141 B (próg ≤ 10 kB).
- Poza repo: ślady `trace-wycena-*.json` i surowe raporty Lighthouse w `/dane/mixture/karta-tmp/p7/` (mix1817/e2e-slady-r2,
  mix1817-surowe).
