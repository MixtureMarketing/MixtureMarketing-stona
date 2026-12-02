-- MIX-2531 (SPEC-MIX-1315 Z11): pomiar zdrowia audytu na żywo.
-- audyt_zdrowie: jedno zdarzenie na przebieg audytu (po Turnstile), BEZ danych osobowych:
--   tylko czas, wynik z zamkniętej listy, czas trwania i liczby wywołań PSI/Places.
--   Bez adresu strony, IP, e-maila. Retencja: 30 dni (cron workers/wynik-mm).
-- audyt_zdrowie_dzien: zwinięcie dobowe (doba UTC). Retencja: 12 miesięcy (365 dni).
CREATE TABLE IF NOT EXISTS audyt_zdrowie (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  wynik TEXT NOT NULL CHECK (wynik IN ('ok', 'psi_error', 'timeout', 'refused')),
  czas_ms INTEGER NOT NULL,
  psi_wywolania INTEGER NOT NULL,
  places_wywolania INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audyt_zdrowie_ts ON audyt_zdrowie(ts);

CREATE TABLE IF NOT EXISTS audyt_zdrowie_dzien (
  dzien TEXT PRIMARY KEY,
  przebiegi INTEGER NOT NULL,
  z_psi INTEGER NOT NULL,
  bledy_psi INTEGER NOT NULL,
  bledy_psi_proc REAL,
  p95_ms INTEGER,
  psi_wywolania INTEGER NOT NULL,
  places_wywolania INTEGER NOT NULL,
  koszt_usd REAL NOT NULL,
  policzono TEXT NOT NULL
);
