#!/usr/bin/env bash
# MIX-1821: pelna kontrola + mutanty + teksty w prerenderowanym dist (flaga RODO wl./wyl.). Z korzenia repo, sciezki wzgledne.
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 2
OUT=.bieg/m1821/out; mkdir -p "$OUT"
export VITE_SANITY_PROJECT_ID=azuef2ua VITE_SANITY_DATASET=production   # publiczne (package.json)
echo "HEAD=$(git rev-parse HEAD 2>/dev/null) node=$(node -v)"
rc=0
step() { local n=$1; shift; "$@" > "$OUT/$n.log" 2>&1; local r=$?; echo "STEP $n rc=$r"; [ $r -eq 0 ] || rc=1; return 0; }
clean() { sed 's/\x1b\[[0-9;]*m//g' "$OUT/$1.log"; }
tl() { clean "$1" | grep -aE '^ *(Test Files|Tests) ' | sed "s/^/  $1: /"; clean "$1" | grep -aE '^ *(FAIL|×) ' | head -10 | sed "s/^/  $1 fail: /"; }
restore() { git checkout -- public/sitemap.xml package-lock.json 2>/dev/null; }
CHANGED="data/content/common.ts tests/components/RodoKlauzula.test.tsx tests/components/RodoZgoda.test.tsx"
T="tests/components/RodoKlauzula.test.tsx tests/components/RodoZgoda.test.tsx"

step npm-ci npm ci --legacy-peer-deps --no-audit --no-fund; restore
step related npx vitest related $CHANGED --run --maxWorkers=2; tl related
step prettier npx prettier --check $CHANGED; clean prettier | tail -2 | sed 's/^/  prettier: /'
step eslint npx eslint . --report-unused-disable-directives --max-warnings 0; echo "  eslint lines=$(wc -l < "$OUT/eslint.log")"; head -10 "$OUT/eslint.log"
step tsc-root npx tsc --noEmit -p tsconfig.json; echo "  tsc-root errors=$(grep -c 'error TS' "$OUT/tsc-root.log")"
step tsc-functions npx tsc --noEmit -p functions/tsconfig.json; echo "  tsc-functions errors=$(grep -c 'error TS' "$OUT/tsc-functions.log")"
step vitest npx vitest run --maxWorkers=2; tl vitest

# Mutanty (zielona baza wyzej): kazdy psuje jedna rzecz z decyzji, testy celowane musza byc czerwone.
zab=0; prz=0
mutant() { # id plik sed opis
  cp "$2" "$OUT/kopia"; sed -i "$3" "$2"
  if cmp -s "$2" "$OUT/kopia"; then echo "MUTANT $1 NIE_ZMIENIL_PLIKU ($4)"; prz=$((prz+1)); rc=1; cp "$OUT/kopia" "$2"; return; fi
  npx vitest run $T > "$OUT/m-$1.log" 2>&1; local r=$?
  if [ $r -ne 0 ]; then echo "MUTANT $1 zabity ($4)"; zab=$((zab+1)); else echo "MUTANT $1 PRZEZYL ($4)"; prz=$((prz+1)); rc=1; fi
  cp "$OUT/kopia" "$2"
}
F=data/content/common.ts
mutant m1 $F "s#przechowujemy 30 dni od jego#przechowujemy 90 dni od jego#" "PDF znow 90 dni"
mutant m2 $F "s#przechowujemy 30 dni od jego przygotowania#przechowujemy 60 dni od jego przygotowania#" "PDF inny okres 60 dni"
mutant m3 $F "s#zostawione po audycie strony przechowujemy 12 miesięcy#zostawione po audycie strony przechowujemy 24 miesiące#" "kontakty z audytu 24 mies. (wariant B)"
mutant m4 $F "s#, jeśli nie zostaniesz naszym klientem##" "bez warunku klienta"
mutant m5 $F "s#textRodo: \`\${RODO_RETENCJA_LEADY} \${RODO_RETENCJA_AUDYT}\`#textRodo: \`\${RODO_RETENCJA_LEADY}\`#" "pkt 3 polityki bez okresow audytu"
mutant m6 $F "s#text: \`\${RODO_RETENCJA_LEADY} \${RODO_RETENCJA_AUDYT} Techniczne#text: \`\${RODO_RETENCJA_LEADY} Raport PDF z audytu strony przechowujemy 90 dni. Techniczne#" "pkt 6 klauzuli rozjechany ze starym 90 dni"
mutant m7 $F "s#12 miesięcy od ostatniego kontaktu, a potem usuwamy lub anonimizujemy#24 miesiące od ostatniego kontaktu, a potem usuwamy lub anonimizujemy#" "ruszony okres leadow MIX-627"
mutant m8 $F "s#^      text: 'Dane kontaktowe przechowujemy przez okres trwania korespondencji#      text: 'Raport PDF z audytu strony przechowujemy 30 dni. Dane kontaktowe przechowujemy przez okres trwania korespondencji#" "tekst audytu wycieka do wersji bez flagi"
echo "STEP mutanty zabite=$zab przezyly=$prz tracked_changes=$(git status --porcelain --untracked-files=no 2>/dev/null | wc -l)"

# Build domyslny (flaga wyl.) i z flaga RODO: teksty w prerenderowanym HTML /privacy-policy/
step build npm run build; clean build | grep -aE 'Size|error' | head -4 | sed 's/^/  build: /'
P=dist/privacy-policy/index.html
echo "DIST-OFF plik=$( [ -f $P ] && echo jest || echo brak ) pdf30=$(grep -o 'przechowujemy 30 dni od jego przygotowania' $P 2>/dev/null | wc -l) dni90=$(grep -o '90 dni' $P 2>/dev/null | wc -l) audyt=$(grep -o 'Raport PDF z audytu' $P 2>/dev/null | wc -l)"
restore
step build-on env VITE_RODO_KLAUZULA=1 npm run build; restore
echo "DIST-ON plik=$( [ -f $P ] && echo jest || echo brak ) pdf30=$(grep -o 'przechowujemy 30 dni od jego przygotowania' $P 2>/dev/null | wc -l) kontakty12=$(grep -o 'zostawione po audycie strony przechowujemy 12 miesięcy, jeśli nie zostaniesz naszym klientem' $P 2>/dev/null | wc -l) dni90=$(grep -o '90 dni' $P 2>/dev/null | wc -l) leady12=$(grep -o '12 miesięcy od ostatniego kontaktu' $P 2>/dev/null | wc -l)"
echo "koniec tracked_changes=$(git status --porcelain --untracked-files=no 2>/dev/null | wc -l) rc=$rc"
exit $rc
