-- MIX-2586 (Z11 + Z13): koszt zapytań „Gdzie jesteś w Google” (endpoint /api/audit/gdzie_w_google)
-- w zdrowiu audytu. Jeden wiersz na sprawdzenie, które wysłało ≥ 1 zapytanie do Google Places:
-- tylko czas i liczba zapytań (trafienia w cache się nie liczą). BEZ firmy, miasta, haseł,
-- audit_id, IP. Zwinięcie dobowe (cron workers/wynik-mm) dodaje sumę do places_wywolania
-- i koszt_usd w audyt_zdrowie_dzien. Retencja jak zdarzenia: 30 dni.
-- Tylko dodaje tabelę (wycofanie kodu nie wymaga cofania migracji). Wgrać przed AUDIT_PLACES=1.
CREATE TABLE IF NOT EXISTS audyt_zdrowie_places (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  zapytania INTEGER NOT NULL CHECK (zapytania >= 1)
);
CREATE INDEX IF NOT EXISTS idx_audyt_zdrowie_places_ts ON audyt_zdrowie_places(ts);
