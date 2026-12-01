# MIX-2554 — pomiary przygotowania odbioru MIX-1817 (konfigurator wyceny Z12)

- `bundle.jsonl` — K2, rozmiar JS (gzip -9, bajty) z manifestu Vite (`scripts/measure-mix1817-bundle.sh`):
  `main-*` = b932d92 (gałąź pomocnicza p7-mix-2554-main = b932d92 + sam skrypt pomiaru), `int-*` = integracja c4f0c38 + zmiany tej karty
  (bez zmian w kodzie strony). `-off` = przełączniki VITE_MM_* niezdefiniowane, `-on` = 8 przełączników konfiguratora = 1.
  `page_load_gzip` = wejście + statyczne domknięcie `components/pages/WycenaCalculator.tsx`; `total_gzip` = z importami dynamicznymi.
- `bundle-main2.log`, `bundle-int2.log` — surowe logi biegów chmury.
- `mut.log` — test celowany strażnika (55/55) i mutanty M1–M20 (20/20 zabite).
- NIE MA jeszcze: `e2e/` (K1, K3) i `lighthouse-{1,2,3}.json` + `lighthouse.tsv` (K2) — wymagają tokenu Cloudflare Access
  Preview, który jest tylko na serwerze; uruchamia L-SYS: `bash scripts/measure-mix1817.sh` przez `ciezki-bieg` (patrz RAPORT-MIX-2554.md).
