# MIX-2843: pasek ceny „Liczę…” na Preview

- `bieg.sh celowane|full`: testy paska na puli (`bieg_testow.py`), pełna kontrola (prettier zmienionych, eslint, tsc root i functions, cały vitest, build).
- `mutanty.sh`: mutanty hooka `useLivePriceRange.ts` (każdy: podmiana, testy celowane, przywrócenie).
- `e2e-pasek.mjs`: kopia `.bieg/m1864/e2e-zrzuty.mjs` z łatą MIX-2843: czasy i statusy zapytań `public-preview`/`public-quote` (bez treści), próbki stanu paska (390 px) i kolumny „Twój projekt” (1366 px) co 100 ms, `--tempo=<ms>` (pauza po odpowiedziach w kroku), zapis `pasek-<vp>.json` z najdłuższym ciągłym „Liczę…”.
- `pomiar.sh`: Preview dev, 1366 i 390 px, tempo szybko (0 ms) i wolno (3000 ms), prawdziwy Turnstile i wysyłka testowa jak MIX-1864 (4 wysyłki testowe), skan danych Access, podsumowanie. Uruchamia lider (dane Access tylko na serwerze): `bash .bieg/m2843/pomiar.sh`.
- Oczekiwanie: przed poprawką (Preview a1886bb) przy tempie szybkim pierwsza odpowiedź `public-preview` dopiero przy wysyłce i „Liczę…” do wysyłki; po wgraniu gałęzi `mix2843-pasek-licze` najdłuższe „Liczę…” ≤ 10 100 ms (limit 10 000 ms + krok próbki), przy tempie wolnym cena przed wysyłką.
