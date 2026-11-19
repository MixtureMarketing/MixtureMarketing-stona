# Środowisko GitHub `production` (MIX-1976)

Wdrożenie produkcji (job `deploy-prod` w `.github/workflows/ci.yml`) idzie tylko po akceptacji
w środowisku GitHub `production`. Build i testy biegną od razu w jobie `ci`; samo wgranie czeka.

## Krok ręczny (Jakub, raz, przed scaleniem ci.yml na main)

Bez tego kroku GitHub przy pierwszym biegu utworzy środowisko `production` **bez reguł**;
strażnik środowiska (`scripts/ci-env-guard.mjs`) wtedy odmówi wgrania (rc 1), więc produkcja
nie dostanie nowego kodu, dopóki środowisko nie ma reguł. Kolejność: najpierw środowisko, potem
ci.yml na main.

### Wariant A: strona GitHub

1. Repo → Settings → Environments → New environment → nazwa `production` → Configure.
2. Deployment protection rules:
   - zaznacz **Required reviewers**, dodaj konto `MixtureMarketing`;
   - **Prevent self-review**: NIE zaznaczaj (powód niżej);
   - **Allow administrators to bypass configured protection rules**: ODZNACZ.
3. Deployment branches and tags → **Selected branches and tags** → Add → `main` (typ Branch).
4. Save protection rules. Sekretów ani zmiennych środowiska nie dodajesz.

### Wariant B: terminal (gh z prawem admin do repo)

```bash
R=repos/MixtureMarketing/MixtureMarketing-stona
printf '%s' '{"wait_timer":0,"prevent_self_review":false,"reviewers":[{"type":"User","id":189046137}],"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true},"can_admins_bypass":false}' \
  | gh api -X PUT $R/environments/production --input -
gh api -X POST $R/environments/production/deployment-branch-policies -f name=main -f type=branch
```

(`189046137` to id konta GitHub `MixtureMarketing`.)

### Pomiar (musi dać dokładnie to)

```bash
R=repos/MixtureMarketing/MixtureMarketing-stona
gh api $R/environments/production --jq '{can_admins_bypass, branch: .deployment_branch_policy, rules: [.protection_rules[] | {type, prevent_self_review, reviewers: [.reviewers[]?.reviewer.login]}]}'
gh api $R/environments/production/deployment-branch-policies --jq '[.branch_policies[] | {name, type}]'
```

Oczekiwane: `can_admins_bypass: false`; `branch: {protected_branches: false, custom_branch_policies: true}`;
reguła `required_reviewers` z `reviewers: ["MixtureMarketing"]` i `prevent_self_review: false`
oraz reguła `branch_policy` (bez recenzentów: `reviewers: []`);
polityki gałęzi: dokładnie `[{name: "main", type: "branch"}]`.

## Akceptacja (lider)

Po pushu na main bieg CI czeka w jobie `deploy-prod` (status `waiting`). Lider akceptuje wyłącznie:

```bash
LINEAR_API_KEY=… node scripts/akceptacja-produkcji.mjs --bieg <run_id> --zadanie MIX-nnn            # na sucho
LINEAR_API_KEY=… node scripts/akceptacja-produkcji.mjs --bieg <run_id> --zadanie MIX-nnn --wykonaj   # akceptacja
```

Skrypt odmawia (rc 1, linia powodu), gdy brakuje któregokolwiek warunku: push na `main` workflow CI
w tym repo, bieg czeka, czekające wdrożenia tylko w `production`, zadanie Linear o tytule
„Wdrożenie: …” w projekcie strony, komentarz o treści dokładnie `TAK <pełne 40-znakowe SHA biegu>`
od Jakuba albo Karola (sprawdzane po id użytkownika Linear, nie po nazwie), brak `NIE <to SHA>`
od nich.

## Dlaczego `prevent_self_review` = false

Push na main i akceptację przez API robi to samo konto zespołu (`MixtureMarketing`). Przy
`prevent_self_review` = true GitHub odrzuciłby każdą akceptację tego konta (to ono uruchomiło
bieg), więc wdrożenie nie przeszłoby nigdy. Zgodę człowieka daje komentarz `TAK <SHA>` Jakuba albo
Karola, sprawdzany skryptem; reguła GitHub wymusza, że bez kliknięcia akceptacji nic nie wejdzie.
Ryzyko szczątkowe: osoba z tokenem konta zespołu może zaakceptować z pominięciem skryptu
(forma „samoakceptacja”). Zamknięcie tego wymaga drugiego konta recenzenta albo przeniesienia
tokenu Cloudflare do sekretów środowiska (decyzja właściciela).

## Re-run starego biegu

Dotyczy biegów na NOWYM ci.yml: ponowne uruchomienie znowu czeka na akceptację w `production`,
a po akceptacji strażnik powtórek (`scripts/ci-deploy-guard.sh main-tip`) i tak odmawia, gdy SHA
biegu nie jest bieżącym końcem main.

**Luka, której ci.yml nie zamyka (pomiar weryfikatora 19.11):** ponowne uruchomienie używa pliku
workflow z SHA starego biegu. Biegi main sprzed tej zmiany (35 z 41 od 20.10, starsze niż 03f2e67
także bez strażnika powtórek) nie mają joba z `environment`, a token Cloudflare jest sekretem repo,
więc ich re-run (GitHub pozwala do 30 dni, czyli do około 13.12) wgra stary kod bez akceptacji.
Ten sam token widzi też każdy workflow z gałęzi tego repo ze zmienionym ci.yml. Zamknięcie: token
`CLOUDFLARE_API_TOKEN` przenieść do sekretów środowiska `production` (Preview potrzebuje wtedy
osobnego środowiska z kopią tokenu albo osobnego tokenu) i usunąć sekret repo, albo zmienić nazwę
sekretu (stare biegi nie dostaną tokenu). To decyzja właściciela; bez niej okno do około 13.12
zostaje jawnie zaakceptowane.

## Wycofanie

Przywrócić kroki wdrożenia produkcji w jobie `ci` (usunąć job `deploy-prod` i krok
„Upload dist (production)”) i usunąć środowisko: Settings → Environments → `production` → Delete
(albo `gh api -X DELETE repos/MixtureMarketing/MixtureMarketing-stona/environments/production`).
