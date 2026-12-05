# MIX-1864 r3: pomiar /wycena/ produkcja vs Preview

- `e2e-zrzuty.mjs`: kopia `scripts/e2e-cta-prod.mjs` (a1886bb) z łatą `patch.mjs`: pełny zrzut strony po każdym kroku lejka `wycena`
  i po odpowiedziach na każdy krok, opis kroku (`Krok N z M`, pytania, pasek ceny, podgląd, alerty) i log `/api/…` (status + klucze, bez treści) w `opisy.json`.
  Bezpieczeństwo bez zmian: prod-safe na produkcji (zero POST), wysyłka testowa tylko na aliasie dev (`--wyslij-testowo`, X-MM-Turnstile-Test: 1).
- `pomiar.sh`: produkcja + Preview dev (dane Access z `~/.config/lsys/cf-access-preview-{id,secret}`, bez wypisywania), skan danych Access w wynikach.
- `pomiar-prod.sh`: tylko produkcja.
- Uruchomienie z katalogu repo (potrzebne `node_modules` z puppeteer): `bash .bieg/m1864/pomiar.sh` → `.bieg/m1864/{prod,preview}/{shots/,opisy.json,report.md,results.json}`.
- Stan 5.12: nie uruchomione (strażnik uprawnień sesji pracownika odrzucił bieg z danymi Access i bieg przeglądarki na serwerze; pula nie zabiera `.bieg/` i nie oddaje plików).
