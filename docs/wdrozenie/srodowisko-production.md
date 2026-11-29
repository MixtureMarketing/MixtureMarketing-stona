# Środowiska GitHub `production` i `preview` (MIX-1976)

Wdrożenie produkcji (job `deploy-prod` w `.github/workflows/ci.yml`) idzie tylko po akceptacji
w środowisku GitHub `production`. Wdrożenie Preview (job `deploy-preview`) idzie w środowisku
`preview`, do którego wdrażać wolno tylko z gałęzi `dev`. Build i testy biegną od razu w jobie
`ci`, który biegnie też dla PR i main, więc nie ma środowiska ani żadnego tokenu Cloudflare.

Tokeny Cloudflare są sekretami środowisk, nie sekretem repo:

| sekret                            | gdzie                   | kto go dostaje                                          |
| --------------------------------- | ----------------------- | ------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN_PRODUCTION` | środowisko `production` | job `deploy-prod`, tylko z gałęzi `main`, po akceptacji |
| `CLOUDFLARE_API_TOKEN_PREVIEW`    | środowisko `preview`    | job `deploy-preview`, tylko z gałęzi `dev`              |
| `CLOUDFLARE_ACCOUNT_ID`           | repo (zostaje)          | to identyfikator konta, nie klucz                       |

Każdy job wdrożenia ma przed wgraniem krok „Token check”: pusty sekret środowiska = rc 1 z linią
`ci-token: ODMOWA: brak sekretu środowiska <env> <NAZWA>`. Wartość tokenu idzie tylko przez `env:`
i nigdy nie jest wypisywana. Strażnik Turnstile (MIX-1934, `scripts/ci-turnstile-deploy.sh`) jest
w tym samym jobie co wgranie i bierze ten sam sekret środowiska (czyta projekt Pages przez API
Cloudflare). Reguły pilnują `tests/scripts/ciWorkflow.test.ts` i `tests/scripts/turnstileKeyGuard.test.ts`.

## Stan dziś (pomiar 19.11, 22:18)

- Środowisko `production` istnieje z regułami: `can_admins_bypass: false`, recenzent
  `MixtureMarketing`, wdrożenia tylko z `main`. Sekretów środowiska: brak (`[]`).
- Środowisko `preview`: nie istnieje (HTTP 404). Środowiska w repo: `production` oraz dwa
  środowiska Cloudflare `mixturemarketing-stona (Preview)` i `(Production)` bez reguł.
- Sekret repo `CLOUDFLARE_API_TOKEN` nadal istnieje. Sekrety repo `SSH_PRIVATE_KEY`, `SSH_HOST`,
  `SSH_USER`, `REMOTE_PATH` istnieją, a żaden workflow ich nie używa (`.github/workflows` ma tylko
  `ci.yml`, bez odwołań do nich).

**Luka do czasu kroku (iv):** dopóki sekret repo `CLOUDFLARE_API_TOKEN` istnieje, ponowne
uruchomienie starych biegów main (stary ci.yml bez środowiska; GitHub pozwala do 30 dni, czyli
okno do około 13.12) i gałąź tego repo ze zmienionym ci.yml nadal mogą wgrać produkcję tokenem
repo, bez akceptacji. Nowy ci.yml tego nie zamyka; zamyka to dopiero usunięcie sekretu repo.

## Krok ręczny 1: środowisko `production` (zrobiony, pomiar wyżej)

### Wariant A: strona GitHub

1. Repo → Settings → Environments → New environment → nazwa `production` → Configure.
2. Deployment protection rules:
   - zaznacz **Required reviewers**, dodaj konto `MixtureMarketing`;
   - **Prevent self-review**: NIE zaznaczaj (powód niżej);
   - **Allow administrators to bypass configured protection rules**: ODZNACZ.
3. Deployment branches and tags → **Selected branches and tags** → Add → `main` (typ Branch).
4. Save protection rules.

### Wariant B: terminal (gh z prawem admin do repo)

```bash
R=repos/MixtureMarketing/MixtureMarketing-stona
printf '%s' '{"wait_timer":0,"prevent_self_review":false,"reviewers":[{"type":"User","id":189046137}],"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true},"can_admins_bypass":false}' \
  | gh api -X PUT $R/environments/production --input -
gh api -X POST $R/environments/production/deployment-branch-policies -f name=main -f type=branch
```

(`189046137` to id konta GitHub `MixtureMarketing`.)

## Krok ręczny 2 (Jakub): tokeny w sekretach środowisk

Kolejność jest ważna, żeby Preview nie stanęło: (i) i (ii) PRZED wejściem nowego ci.yml na `dev`
(push na dev uruchamia od razu job `deploy-preview`, a bez sekretu środowiska krok „Token check”
odmówi), (iii) potem, (iv) dopiero na końcu i osobno.

### (i) Środowisko `preview` (tylko gałąź `dev`, bez recenzenta)

Najpierw pomiar. GitHub sam tworzy środowisko (bez reguł), gdy jakiś bieg użyje
`environment: preview`, więc przed (ii) sprawdź, czy już istnieje i jaką ma politykę gałęzi:

```bash
R=repos/MixtureMarketing/MixtureMarketing-stona
gh api $R/environments/preview --jq '{can_admins_bypass, branch: .deployment_branch_policy}'
gh api $R/environments/preview/deployment-branch-policies --jq '[.branch_policies[] | {name, type}]'
```

- HTTP 404: środowiska nie ma, załóż je niżej (strona albo terminal).
- Środowisko jest, ale `branch` to `null` albo polityki gałęzi to nie dokładnie
  `[{"name":"dev","type":"branch"}]`: NIE dodawaj sekretu; ustaw reguły niżej (na stronie:
  Settings → Environments → `preview`, zamiast „New environment”) i powtórz pomiar.
- Sekret (ii) dodajesz dopiero, gdy polityka gałęzi = dokładnie `[{"name":"dev","type":"branch"}]`
  i `custom_branch_policies: true`.

Strona GitHub:

1. Repo → Settings → Environments → New environment → nazwa `preview` → Configure (gdy
   środowisko już jest: kliknij `preview` na liście).
2. **Required reviewers**: NIE zaznaczaj (Preview ma iść od razu).
3. Deployment branches and tags → **Selected branches and tags** → Add → `dev` (typ Branch).
4. **Allow administrators to bypass configured protection rules**: ODZNACZ, jeśli pole jest widoczne.
5. Save protection rules.

Terminal:

```bash
R=repos/MixtureMarketing/MixtureMarketing-stona
printf '%s' '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true},"can_admins_bypass":false}' \
  | gh api -X PUT $R/environments/preview --input -
gh api -X POST $R/environments/preview/deployment-branch-policies -f name=dev -f type=branch
```

### (ii) Sekrety środowisk

Token bierzesz z Cloudflare (GitHub nie pokazuje wartości sekretu repo). Zalecane dwa osobne
tokeny (osobne unieważnienie): Cloudflare → My Profile → API Tokens → Create Token → Custom token,
uprawnienie Account → Cloudflare Pages → Edit, tylko konto strony.

Strona GitHub (dla każdego środowiska osobno):

1. Settings → Environments → `production` → Environment secrets → Add environment secret.
2. Name: `CLOUDFLARE_API_TOKEN_PRODUCTION`, Value: wklej token → Add secret.
3. Settings → Environments → `preview` → Environment secrets → Add environment secret.
4. Name: `CLOUDFLARE_API_TOKEN_PREVIEW`, Value: wklej token → Add secret.

Terminal (gh pyta o wartość; wklejasz ją i Enter; nigdy `--body`, nigdy `echo`):

```bash
gh secret set CLOUDFLARE_API_TOKEN_PRODUCTION --env production --repo MixtureMarketing/MixtureMarketing-stona
gh secret set CLOUDFLARE_API_TOKEN_PREVIEW --env preview --repo MixtureMarketing/MixtureMarketing-stona
```

Wartość tokenu nigdy nie trafia do repo, logów, Linear ani czatu.

### (iii) Nowy ci.yml na dev i main, sprawdzenie

Dopiero po (i) i (ii) lider scala ci.yml z tej karty na `dev`, a potem na `main` z paczką.
Sprawdzenie:

```bash
gh run list --repo MixtureMarketing/MixtureMarketing-stona --workflow ci.yml --branch dev --limit 1
gh run view <run_id> --repo MixtureMarketing/MixtureMarketing-stona --json jobs --jq '[.jobs[] | {name, conclusion}]'
```

Oczekiwane na dev: job „Deploy Preview (dev)” = `success`, w logu kroku „Token check” linia
`ci-token: sekret środowiska preview obecny`, alias dev odpowiada nowym SHA. Na main: job
„Deploy produkcji (po akceptacji)” czeka (`waiting`), po akceptacji (sekcja „Akceptacja”) =
`success` z linią `ci-token: sekret środowiska production obecny`.

### (iv) DOPIERO POTEM, osobno: usunięcie sekretu repo `CLOUDFLARE_API_TOKEN` i nieużywanych `SSH_*`

Gdy (iii) przeszło na dev i main:

- strona: Settings → Secrets and variables → Actions → Repository secrets → `CLOUDFLARE_API_TOKEN`
  → Remove;
- terminal: `gh secret delete CLOUDFLARE_API_TOKEN --repo MixtureMarketing/MixtureMarketing-stona`.

Jeśli w (ii) powstały nowe tokeny, stary token (dotąd w sekrecie repo) unieważnij w Cloudflare
(My Profile → API Tokens → Roll albo Delete). Od tej chwili re-run starego biegu i gałąź ze
zmienionym ci.yml dostają pusty token, więc wgranie się nie uda.

W tym samym kroku usuń cztery sekrety repo, których nie używa żaden workflow (pomiar 19.11), a które
gałąź tego repo ze zmienionym ci.yml mogłaby odczytać: `SSH_PRIVATE_KEY`, `SSH_HOST`, `SSH_USER`,
`REMOTE_PATH`. Najpierw sprawdź, że nadal nikt ich nie używa (wynik ma być pusty):

```bash
git grep -n -E 'SSH_PRIVATE_KEY|SSH_HOST|SSH_USER|REMOTE_PATH' origin/main -- .github origin/dev -- .github
```

- strona: Settings → Secrets and variables → Actions → Repository secrets → przy każdym z czterech
  → Remove;
- terminal:

```bash
for s in SSH_PRIVATE_KEY SSH_HOST SSH_USER REMOTE_PATH; do
  gh secret delete "$s" --repo MixtureMarketing/MixtureMarketing-stona
done
```

Klucz SSH, którego dotyczył sekret, unieważnij też po stronie serwera (usuń jego klucz publiczny
z `authorized_keys`), jeśli nie jest używany gdzie indziej.

## Pomiar (musi dać dokładnie to)

```bash
R=repos/MixtureMarketing/MixtureMarketing-stona
gh api $R/environments/production --jq '{can_admins_bypass, branch: .deployment_branch_policy, rules: [.protection_rules[] | {type, prevent_self_review, reviewers: [.reviewers[]?.reviewer.login]}]}'
gh api $R/environments/production/deployment-branch-policies --jq '[.branch_policies[] | {name, type}]'
gh api $R/environments/preview --jq '{can_admins_bypass, branch: .deployment_branch_policy, rules: [.protection_rules[] | .type]}'
gh api $R/environments/preview/deployment-branch-policies --jq '[.branch_policies[] | {name, type}]'
gh api $R/environments/production/secrets --jq '[.secrets[].name]'
gh api $R/environments/preview/secrets --jq '[.secrets[].name]'
gh api $R/actions/secrets --jq '[.secrets[].name]'
```

Oczekiwane:

- production: `can_admins_bypass: false`; `branch: {protected_branches: false, custom_branch_policies: true}`;
  reguła `required_reviewers` z `reviewers: ["MixtureMarketing"]` i `prevent_self_review: false`
  oraz reguła `branch_policy` (bez recenzentów: `reviewers: []`, `prevent_self_review: null`);
  polityki gałęzi: dokładnie `[{name: "main", type: "branch"}]`;
- preview: `can_admins_bypass: false`; `branch: {protected_branches: false, custom_branch_policies: true}`;
  reguły: `["branch_policy"]` (bez `required_reviewers`); polityki gałęzi: dokładnie
  `[{name: "dev", type: "branch"}]`;
- sekrety production: `["CLOUDFLARE_API_TOKEN_PRODUCTION"]`; sekrety preview:
  `["CLOUDFLARE_API_TOKEN_PREVIEW"]`;
- sekrety repo (po kroku iv): lista BEZ `CLOUDFLARE_API_TOKEN`, `SSH_PRIVATE_KEY`, `SSH_HOST`,
  `SSH_USER`, `REMOTE_PATH` (`CLOUDFLARE_ACCOUNT_ID` zostaje).

## Akceptacja (lider)

Po pushu na main bieg CI czeka w jobie `deploy-prod` (status `waiting`). Lider akceptuje wyłącznie:

```bash
LINEAR_API_KEY=… node scripts/akceptacja-produkcji.mjs --bieg <run_id> --zadanie MIX-nnn            # na sucho
LINEAR_API_KEY=… node scripts/akceptacja-produkcji.mjs --bieg <run_id> --zadanie MIX-nnn --wykonaj   # akceptacja
```

Skrypt odmawia (rc 1, linia powodu), gdy brakuje któregokolwiek warunku: push na `main` workflow CI
w tym repo, bieg czeka, czekające wdrożenia tylko w `production`, zadanie Linear o tytule
„Wdrożenie: …” w projekcie strony i zasada komentarzy niżej.

Zasada komentarzy (allowlista, MIX-1976 r3). Liczą się tylko komentarze Jakuba i Karola
(sprawdzane po id użytkownika Linear, nie po nazwie), ułożone po dacie utworzenia:

- zgoda tylko wtedy, gdy **ostatni** ich komentarz w zadaniu to dokładnie
  `TAK <pełne 40-znakowe SHA biegu>` i nie był edytowany;
- każdy ich późniejszy komentarz, o dowolnej treści („nie”, „stop”, „NIE <skrót SHA>”, pytanie),
  unieważnia TAK: odmowa „po TAK jest nowszy komentarz właściciela; potrzebny nowy TAK <SHA>”.
  Żeby wdrożyć, właściciel pisze nowy `TAK <SHA>` jako ostatni komentarz;
- wcześniejszy ich komentarz, który zawiera co najmniej 7 pierwszych znaków tego SHA i nie jest
  dokładnie `TAK <SHA>` (np. „NIE <sha>” przed TAK), = odmowa (niejednoznaczny); takie SHA wymaga
  nowego commita albo nowego zadania „Wdrożenie: …”;
- komentarze innych osób (także o tej samej nazwie wyświetlanej) nie dają zgody i jej nie odwołują;
- brak daty, data w innym formacie albo dwa ostatnie komentarze właścicieli z tą samą datą = odmowa.

## Dlaczego `prevent_self_review` = false

Push na main i akceptację przez API robi to samo konto zespołu (`MixtureMarketing`). Przy
`prevent_self_review` = true GitHub odrzuciłby każdą akceptację tego konta (to ono uruchomiło
bieg), więc wdrożenie nie przeszłoby nigdy. Zgodę człowieka daje komentarz `TAK <SHA>` Jakuba albo
Karola, sprawdzany skryptem; reguła GitHub wymusza, że bez kliknięcia akceptacji nic nie wejdzie.
Ryzyko szczątkowe: osoba z tokenem konta zespołu może zaakceptować z pominięciem skryptu
(forma „samoakceptacja”). Przeniesienie tokenu Cloudflare do sekretu środowiska `production`
(krok ręczny 2) tego nie zamyka, bo sekret dostaje job po kliknięciu akceptacji; zamyka natomiast
drogę bez akceptacji (re-run starych biegów, gałąź ze zmienionym ci.yml) po kroku (iv).
Samoakceptację zamknie dopiero drugie konto recenzenta (decyzja właściciela).

## Re-run starego biegu

- Bieg na NOWYM ci.yml: ponowne uruchomienie czeka na akceptację w `production`, a po niej
  strażnik powtórek (`scripts/ci-deploy-guard.sh main-tip`) odmawia, gdy SHA biegu nie jest
  bieżącym końcem main.
- Bieg na STARYM ci.yml (pomiar weryfikatora 19.11: 35 z 41 biegów main od 20.10, starsze niż
  03f2e67 także bez strażnika powtórek): re-run używa pliku workflow z SHA starego biegu, bez
  środowiska. Do kroku (iv) dostaje sekret repo i wgrywa bez akceptacji (okno do około 13.12).
  Po kroku (iv) dostaje pusty token i wgranie się nie uda.

## Ryzyko szczątkowe: token Preview a produkcja

Tokenu Cloudflare nie da się zawęzić do gałęzi Pages (`--branch=dev` albo `--branch=main` to tylko
argument polecenia). Token Preview, także osobny, pozwala więc wgrać produkcję komuś, kto wypycha
na `dev` zmieniony ci.yml (np. `pages deploy ... --branch=main` w jobie ze środowiskiem `preview`).
Testy ci.yml tego nie zatrzymają, bo zmieniony plik ma własne testy. Granicą zaufania jest prawo
push na `dev`; dziś ma je jeden współpracownik: konto `MixtureMarketing`. Sekretu `production` taki
plik nie dostanie (środowisko tylko z `main`, z akceptacją).

## Wycofanie

Najpierw sekret, potem plik (inaczej stary ci.yml zostanie bez tokenu):

1. Przywrócić sekret repo (gh pyta o wartość): `gh secret set CLOUDFLARE_API_TOKEN --repo MixtureMarketing/MixtureMarketing-stona`.
2. Przywrócić poprzedni ci.yml na `dev` i `main`: `git revert <SHA scalenia MIX-1976>`, potem
   push. Nie kopiować ci.yml z 8ab0502: ten plik nie ma kroków strażnika Turnstile (MIX-1934).
3. Środowiska mogą zostać; usunięcie: Settings → Environments → `preview` / `production` → Delete
   (albo `gh api -X DELETE repos/MixtureMarketing/MixtureMarketing-stona/environments/preview`).
