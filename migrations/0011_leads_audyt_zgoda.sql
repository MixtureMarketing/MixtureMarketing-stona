-- MIX-2447 (audyt na żywo Z2, decyzje P2 = C 90 dni i P4 = A): lead z audytu zapisuje osobną zgodę
-- marketingową i znacznik retencji adresu strony. Tylko ADD COLUMN (bez DROP, bez zmiany istniejących
-- kolumn); wycofanie kodu nie wymaga cofania migracji. Telefon idzie do istniejącej kolumny `phone`.
--
-- marketing_consent           0 = brak zgody (domyślnie, także dla wszystkich starych wierszy), 1 = zgoda
-- marketing_consent_at        czas ISO 8601 (UTC) udzielenia zgody; NULL przy braku zgody
-- marketing_consent_text_hash SHA-256 (hex) treści zgody pokazanej w E4 (lib/audit/zgodaMarketingowa.ts);
--                             NULL przy braku zgody. Zmiana treści (Z10) = inny skrót przy nowych zgodach.
-- website_retain_until        czas ISO 8601 (UTC), do którego trzymamy adres strony (website, source_url):
--                             zapis + 90 dni (P2). Usuwanie po tym czasie robi codzienne zadanie z Z14.
ALTER TABLE leads ADD COLUMN marketing_consent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN marketing_consent_at TEXT;
ALTER TABLE leads ADD COLUMN marketing_consent_text_hash TEXT;
ALTER TABLE leads ADD COLUMN website_retain_until TEXT;
CREATE INDEX IF NOT EXISTS idx_leads_website_retain ON leads(website_retain_until);
