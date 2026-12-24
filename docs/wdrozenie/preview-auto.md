# Preview (dev): wgranie po scaleniu, test dymny, automatyczne wycofanie (MIX-2726, zasada 6b MIX-2724)

## Jak to działa (bez ręcznych kroków po pushu)

1. Lider scala zadanie po `TAK` weryfikatora narzędziem `scal-po-tak` do gałęzi `integracja`
   (narzędzie nigdy nie pushuje).
2. Lider wypycha `integracja` na `dev` **jednym poleceniem** (z klonu repo strony):

   ```bash
   git fetch origin && git push origin integracja:dev
   ```

   Push zwykły (fast-forward); odrzucony push = `dev` ma commity spoza `integracja`, wtedy NIE używać
   `--force`, tylko wyjaśnić rozbieżność. Na `main` nic nie idzie tą drogą (produkcja tylko po `TAK <SHA>`
   człowieka, job `deploy-prod`).

3. Push na `dev` uruchamia workflow CI (`.github/workflows/ci.yml`): `ci` (jakość + build) →
   `deploy-preview` (wgranie na gałąź `dev` projektu Pages, alias `dev.mixturemarketing-stona.pages.dev`) →
   `smoke-preview` (test dymny + wycofanie). Push zmieniający wyłącznie `docs/**` albo `*.md` nie
   uruchamia CI (`paths-ignore`); wtedy, gdy trzeba, ręczne uruchomienie: `gh workflow run ci.yml --ref dev`.

## Test dymny (`scripts/preview-smoke.mjs`)

Sprawdza adres TEGO wgrania (`<hash>.mixturemarketing-stona.pages.dev`, wyjście `deployment-url`
akcji wrangler), z limitem całości 100 s (< 2 min):

| Kontrola                                                                    | Warunek zielony                                                                                                                   |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `/`, `/wycena/`, `/audyt-360/`, `/privacy-policy/`                          | HTTP 200 bez przekierowania, `<link rel="canonical" href="https://mixturemarketing.pl<trasa>">` i „Mixture Marketing” w `<title>` |
| `/api/contact-submit` (Pages Functions żyją; osobnego `/api/health` nie ma) | HTTP 400, JSON `{"message":"Nieobsługiwana akcja"}`                                                                               |

Każdy inny wynik (5xx, 403 Access, przekierowanie do logowania Access, brak znacznika, limit czasu,
błąd sieci, zły adres, brak danych Access) = CZERWONY. Ten sam skrypt lokalnie:

```bash
CF_ACCESS_CLIENT_ID=… CF_ACCESS_CLIENT_SECRET=… \
  node scripts/preview-smoke.mjs --url https://dev.mixturemarketing-stona.pages.dev [--limit-s 100] [--raport plik.json]
```

Adres musi być aliasem `dev.mixturemarketing-stona.pages.dev` albo adresem jednego wgrania
`<8 znaków hex>.mixturemarketing-stona.pages.dev` (dane Access nie wychodzą nigdzie indziej). Alias
produkcji `mixturemarketing-stona.pages.dev`, aliasy innych gałęzi i domena `mixturemarketing.pl` = odmowa.
Dane Access: sekrety środowiska GitHub `preview` o nazwach `CF_ACCESS_CLIENT_ID` i
`CF_ACCESS_CLIENT_SECRET` (te same nazwy zmiennych co w `scripts/e2e-linear-lead.sh`; wartości z service
tokenu Access dla Preview). Tylko przez env, nigdy nie są wypisywane.

## Wycofanie i alarm (job `smoke-preview`, tylko po czerwonym teście)

1. `scripts/preview-rollback.mjs wybierz`: ostatnia zielona wersja = najnowszy bieg CI na `dev`
   (push albo ręczne uruchomienie) z wynikiem `success`, innym SHA niż bieżące i żywym artefaktem
   `dist-preview` (artefakt żyje 7 dni). Bieg z czerwonym testem dymnym jest czerwony, więc nigdy nie
   jest kandydatem. Brak kandydata albo błąd API = brak wycofania, tylko alarm.
2. Checkout tego SHA (Pages Functions z jego `functions/`), pobranie jego `dist-preview`, potem:
   - `instalacja_wyc`: instalacja zależności wersji, do której wracamy, skryptem `scripts/ci-npm-ci.sh`
     z bieżącego drzewa, w katalogu `wycofanie`. Potrzebuje sekretu `ASYSTENT_RDZEN_DEPLOY_KEY` (prywatny
     pakiet `asystent-rdzen`); skrypty instalacyjne pakietów nie biegną (`--ignore-scripts`).
   - `wrangler_wyc`: instalacja wranglera poza drzewem strony (`npm install --global --ignore-scripts`).

   Następnie sprawdzenie tokenu, commit message, strażnik Turnstile na tym `dist` i `wrangler pages deploy`
   na gałąź `dev` (alias wraca do starej wersji). Wgranie biegnie tylko, gdy każdy z tych kroków (checkout,
   pobranie, `instalacja_wyc`, `wrangler_wyc`, token, commit message, strażnik) ma wynik `success`; czerwony
   albo pominięty którykolwiek = brak wgrania, bieg czerwony, alarm. Artefakt pobierany jest z biegu wybranej
   wersji (`run-id` + `github-token`), nigdy z bieżącego. Sekrety Access są tylko w krokach testu dymnego
   (nie w env joba, nie w kroku wgrania).

   Test `tests/scripts/ciWorkflow.test.ts` pilnuje też, że klucza nie używa żaden inny workflow niż `ci.yml`,
   że kroki i klucze jobów `ci`, `deploy-preview` i `deploy-prod` są dokładnie z listy i że skrypty
   `package.json` nie sięgają do `node_modules` ani pakietu `asystent-rdzen`. Zmiana któregoś z nich wymaga
   zmiany listy w teście. Czerwony jest też, gdy pakiet `asystent-rdzen` wymienia plik budowy (katalog
   główny i `scripts/`, pliki `js`/`ts`).

3. Test dymny wycofanej wersji (jej adres wgrania).
4. Alarm: GitHub Issues tego repo, jedno otwarte zgłoszenie o tytule
   „Alarm: Preview dev — czerwony test dymny po wgraniu” (kolejne alarmy = komentarze), z SHA, linkiem do
   biegu, czerwonymi kontrolami i wynikiem wycofania. Token biegu (`issues: write`), bez nowego sekretu.
5. Bieg kończy się CZERWONO zawsze, także po udanym wycofaniu.

Produkcja: bez zmian (job `deploy-prod` nie ma testu dymnego ani wycofania z tej karty).

## Warunki wstępne (kroki właściciela)

- MIX-2562: `CLOUDFLARE_API_TOKEN_PREVIEW` i `CLOUDFLARE_ACCOUNT_ID` w środowisku `preview` (bez nich job
  `deploy-preview` jest czerwony na kroku „Token check” i test dymny się nie uruchamia).
- Sekrety `CF_ACCESS_CLIENT_ID` i `CF_ACCESS_CLIENT_SECRET` w środowisku `preview` (service token Access
  Preview; krok właściciela MIX-2731). Bez nich test dymny jest czerwony z powodem
  „brak CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET”, więc po pierwszym udanym wgraniu nastąpi
  wycofanie i alarm (fail-closed).
- Pierwsza zielona wersja: dopóki nie ma żadnego biegu `success` na `dev` z artefaktem, wycofanie nie
  ma dokąd wrócić (alarm z „brak poprzedniej zielonej wersji”).

## Próba generalna (K5, po MIX-2731 i zgodzie lidera; tokeny MIX-2562 są od 3.12 14:02)

Tymczasowa gałąź z celowo zepsutym commitem (np. usunięty canonical na `/wycena/`), push na `dev` tylko
po zgodzie lidera; pomiar: push → koniec `deploy-preview`, czas testu dymnego, koniec wycofania (czasy
kroków z `gh run view <id> --json jobs`). Potem push poprawnej wersji na `dev`.

## Wycofanie tej zmiany

`git revert <SHA scalenia MIX-2726>` na `integracja`, potem `git push origin integracja:dev`. Job
`deploy-preview` działa wtedy jak przed MIX-2726 (bez testu dymnego).
