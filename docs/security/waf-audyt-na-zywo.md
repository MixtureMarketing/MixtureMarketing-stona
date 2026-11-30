# Reguła WAF dla `/api/audit/*` (A9, MIX-2411) — do ustawienia przez L-SYS

Stan: **opisana, nie ustawiona**. Kod nic tu nie zmienia; regułę wpisuje L-SYS w panelu
Cloudflare (strefa `mixturemarketing.pl`) albo przez API, po decyzji o wgraniu audytu na żywo.

## Po co

Forma ataku A9 (SPEC-MIX-1315, sekcja 4): obejście limitu na IP rotacją adresów (botnet).
Liczniki w KV (`functions/api/_shared/publicGate.ts`: 10/h na IP, 3/h na host celu, 100/doba)
są „miękkie”: KV nie jest spójny od razu, więc równoległa seria z wielu lokalizacji może
minimalnie przekroczyć próg. Twarda zapora przed kodem to reguła na krawędzi Cloudflare:
odcina zalew żądań, zanim w ogóle uruchomi się funkcja (koszt wywołań, KV, Turnstile).

Trasy pod `/api/audit/` (stan `integracja` dd1bcf9):

| trasa                         | kto woła                                   | normalny ruch               |
| ----------------------------- | ------------------------------------------ | --------------------------- |
| `POST /api/audit/run_audit`   | kreator audytu (`services/auditService.ts`) | 1 żądanie na audyt          |
| `POST /api/audit/capture-lead` | kreator audytu (e-mail, PDF)               | 1–2 żądania na audyt        |
| `POST /api/audit/retencja`    | timer na serwerze firmy (HMAC), raz na dobę | 1 żądanie na dobę           |

## Reguła 1: limit szybkości (Rate limiting rule) — główna

Gdzie: panel Cloudflare → strefa `mixturemarketing.pl` → Security → WAF → zakładka
**Rate limiting rules** → Create rule. (API: faza `http_ratelimit` strefy,
`PUT /zones/{zone_id}/rulesets/phases/http_ratelimit/entrypoint`.)

- Nazwa: `audyt-na-zywo-limit-ip (MIX-2411 A9)`
- Wyrażenie (Edit expression):

  ```
  (http.request.uri.path wildcard r"/api/audit/*" and http.request.method eq "POST")
  ```

  Gdy edytor nie przyjmie `wildcard`, równoważnie:
  `(starts_with(http.request.uri.path, "/api/audit/") and http.request.method eq "POST")`.
  Gdy plan (np. Free) nie pozwala na pole `http.request.method` w regule limitu szybkości,
  zostaw samą ścieżkę: `(http.request.uri.path wildcard r"/api/audit/*")` — inne metody i tak
  blokuje reguła 2, a próg 5/10 s liczy wtedy wszystkie żądania na tę ścieżkę.
- With the same characteristics: **IP** (na planie Free jedyna dostępna cecha).
- When rate exceeds: **5 żądań na 10 sekund** (okno 10 s jest dostępne na każdym planie).
  Normalny użytkownik robi 1–3 żądania na audyt, a sam audyt trwa dziesiątki sekund, więc
  5/10 s nie dotyka ludzi; zalew z jednego IP zostaje ucięty na krawędzi.
- Then take action: **Block**; czas blokady: najdłuższy, jaki daje plan (Free: 10 s; wyższy
  plan: 1 h). Gdy plan pozwala na własną odpowiedź: kod 429, typ `application/json`, treść
  `{"status":"error","reason":"waf","message":"Zbyt wiele żądań. Spróbuj za chwilę."}`
  (ten sam kształt co odmowy bramki, kreator pokaże komunikat).

## Reguła 2: tylko POST na `/api/audit/*` (Custom rule) — dodatkowa, tania

Gdzie: Security → WAF → **Custom rules** → Create rule.

- Nazwa: `audyt-tylko-post (MIX-2411 A9)`
- Wyrażenie:

  ```
  (http.request.uri.path wildcard r"/api/audit/*" and not http.request.method in {"POST" "OPTIONS"})
  ```

- Akcja: **Block**. Funkcje audytu mają tylko `onRequestPost`, więc GET/PUT itp. i tak dają
  405; reguła zdejmuje ten ruch z wywołań funkcji. Nie dodawać tu wyzwania (Managed
  Challenge): kreator woła API przez `fetch` i nie umie przejść wyzwania przeglądarkowego.

## Czego reguła NIE obejmuje

- Adresów `*.pages.dev` (np. `mixturemarketing-stona.pages.dev` i podglądy gałęzi). Reguły WAF
  strefy działają tylko na domenie we własnej strefie. Tam zostają liczniki w kodzie
  (IP, host celu, doba) i Turnstile. Gdy audyt ma być wystawiony publicznie, warto zamknąć
  `*.pages.dev` (Cloudflare Access albo przekierowanie na domenę) — osobna decyzja L-SYS.
- Botnetu z tysięcy IP, z których każdy robi ≤ 5 żądań na 10 s. Na to są Turnstile (każde
  żądanie potrzebuje ważnego tokenu), limit na host celu (A12, 3/h) i budżet dzienny (100).

## Sprawdzenie po ustawieniu (robi L-SYS, tylko odczyt i żądania bez kosztu)

1. Odczyt reguły: `GET /zones/{zone_id}/rulesets/phases/http_ratelimit/entrypoint` — reguła
   z wyrażeniem jak wyżej, `enabled: true`, `characteristics` zawiera `ip.src`,
   `requests_per_period: 5`, `period: 10`, akcja `block`.
2. Próba bez kosztu: 7 żądań `POST https://mixturemarketing.pl/api/audit/run_audit` z treścią
   `{}` w ciągu 10 s z jednego IP. Pusty adres kończy się 400 `URL is required` przed
   Turnstile, KV i Google, więc nic nie kosztuje. Oczekiwane: pierwsze 5 → 400 z funkcji,
   kolejne → odpowiedź WAF (429 albo strona blokady Cloudflare), nie 400.
3. Bliźniak: po upływie czasu blokady jedno żądanie → znowu 400 z funkcji.
4. `GET https://mixturemarketing.pl/api/audit/run_audit` → blokada reguły 2 (nie 405 z funkcji).

Wynik sprawdzenia (godzina, kody odpowiedzi) wpisać w komentarzu karty wgrania.
