#!/usr/bin/env bash
# MIX-1821 runda 3 (po scaleniu f7cb4f4): pelna kontrola + mutanty + teksty w prerenderowanym dist (flaga RODO wl./wyl.). Z korzenia repo, sciezki wzgledne.
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 2
OUT=.bieg/m1821r3/out; mkdir -p "$OUT"
export VITE_SANITY_PROJECT_ID=azuef2ua VITE_SANITY_DATASET=production   # publiczne (package.json)
echo "HEAD=$(git rev-parse HEAD 2>/dev/null) node=$(node -v)"
rc=0
step() { local n=$1; shift; "$@" > "$OUT/$n.log" 2>&1; local r=$?; echo "STEP $n rc=$r"; [ $r -eq 0 ] || rc=1; return 0; }
clean() { sed 's/\x1b\[[0-9;]*m//g' "$OUT/$1.log"; }
tl() { clean "$1" | grep -aE '^ *(Test Files|Tests) ' | sed "s/^/  $1: /"; clean "$1" | grep -aE '^ *(FAIL|×) ' | head -10 | sed "s/^/  $1 fail: /"; }
restore() { git checkout -- public/sitemap.xml package-lock.json 2>/dev/null; }
CHANGED="data/content/common.ts tests/components/RodoKlauzula.test.tsx tests/components/RodoZgoda.test.tsx functions/api/audit/_retencja.ts"
T="tests/components/RodoKlauzula.test.tsx tests/components/RodoZgoda.test.tsx"

step npm-ci npm ci --legacy-peer-deps --no-audit --no-fund; restore
step related npx vitest related $CHANGED --run --maxWorkers=2; tl related
step prettier npx prettier --check $CHANGED; clean prettier | tail -2 | sed 's/^/  prettier: /'
step eslint npx eslint . --report-unused-disable-directives --max-warnings 0; echo "  eslint lines=$(wc -l < "$OUT/eslint.log")"; head -10 "$OUT/eslint.log"
step tsc-root npx tsc --noEmit -p tsconfig.json; echo "  tsc-root errors=$(grep -c 'error TS' "$OUT/tsc-root.log")"
step tsc-functions npx tsc --noEmit -p functions/tsconfig.json; echo "  tsc-functions errors=$(grep -c 'error TS' "$OUT/tsc-functions.log")"
step vitest npx vitest run --maxWorkers=2; tl vitest

# Mutanty (zielona baza wyzej): kazdy psuje jedna rzecz z decyzji MIX-1371 A / MIX-1842, testy celowane musza byc czerwone.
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
mutant m2 $F "s#przechowujemy 12 miesięcy od audytu#przechowujemy 12 miesięcy od ostatniego kontaktu#" "12 mies. od ostatniego kontaktu zamiast od audytu"
mutant m3 $F "s#przechowujemy 12 miesięcy od audytu#przechowujemy 12 miesięcy#" "brak poczatku liczenia 12 mies."
mutant m4 $F "s# Jeśli w tym czasie zostaniesz naszym klientem[^']*##" "brak zdania o klientach (decyzja 3)"
mutant m5 $F "s#Twoich danych po 12 miesiącach nie usuwamy#Twoje dane po 12 miesiącach usuwamy#" "klient kasowany (odwrocony wyjatek)"
mutant m6 $F "s#textRodo: \`\${RODO_RETENCJA_LEADY} \${RODO_RETENCJA_AUDYT}\`#textRodo: \`\${RODO_RETENCJA_LEADY}\`#" "pkt 3 polityki bez okresow audytu"
mutant m7 $F "s#text: \`\${RODO_RETENCJA_LEADY} \${RODO_RETENCJA_AUDYT} Techniczne#text: \`\${RODO_RETENCJA_LEADY} Raport PDF z audytu strony przechowujemy 30 dni od jego przygotowania, a potem go usuwamy. Dane kontaktowe zostawione po audycie strony przechowujemy 12 miesięcy, jeśli nie zostaniesz naszym klientem, a potem je usuwamy. Techniczne#" "pkt 6 klauzuli rozjechany (tekst rundy 1)"
mutant m8 $F "s#12 miesięcy od ostatniego kontaktu, a potem usuwamy lub anonimizujemy#24 miesiące od ostatniego kontaktu, a potem usuwamy lub anonimizujemy#" "ruszony okres leadow MIX-627"
mutant m9 $F "s#^      text: 'Dane kontaktowe przechowujemy przez okres trwania korespondencji#      text: 'Raport PDF z audytu strony przechowujemy 30 dni. Dane kontaktowe przechowujemy przez okres trwania korespondencji#" "tekst audytu wycieka do wersji bez flagi"
mutant m10 $F "s#lub do przedawnienia roszczeń.'#lub do wycofania zgody.'#" "inny koniec zdania o klientach"
# Po scaleniu z MIX-1820: terminy kasowania musza zgadzac sie z polityka (30 dni PDF, 12 mies. kontakty).
T2="functions/api/audit/retencja.test.ts"
mutant2() { # id plik sed opis; testy kasowania MIX-1820
  cp "$2" "$OUT/kopia"; sed -i "$3" "$2"
  if cmp -s "$2" "$OUT/kopia"; then echo "MUTANT $1 NIE_ZMIENIL_PLIKU ($4)"; prz=$((prz+1)); rc=1; cp "$OUT/kopia" "$2"; return; fi
  npx vitest run $T2 > "$OUT/m-$1.log" 2>&1; local r=$?
  if [ $r -ne 0 ]; then echo "MUTANT $1 zabity ($4)"; zab=$((zab+1)); else echo "MUTANT $1 PRZEZYL ($4)"; prz=$((prz+1)); rc=1; fi
  cp "$OUT/kopia" "$2"
}
mutant m13 $F "s#^    intro: 'Przetwarzamy dane dobrowolnie podane w formularzach:'#    intro: 'Przetwarzamy dane dobrowolnie podane w formularzach (PDF z audytu strony przechowujemy 30 dni):'#" "wyciek zdania PDF MIX-1820 bez flagi (w8 weryfikatora)"
R=functions/api/audit/_retencja.ts
step retencja npx vitest run $T2; tl retencja
mutant2 m11 $R "s#^export const DNI_PDF = 30;#export const DNI_PDF = 90;#" "kasowanie PDF po 90 dniach (rozjazd z polityka)"
mutant2 m12 $R "s#^export const MIESIACE_LEAD = 12;#export const MIESIACE_LEAD = 24;#" "kasowanie kontaktow po 24 mies. (rozjazd z polityka)"
echo "STEP mutanty zabite=$zab przezyly=$prz tracked_changes=$(git status --porcelain --untracked-files=no 2>/dev/null | wc -l)"

# Build domyslny (flaga wyl.) i z flaga RODO: teksty w prerenderowanym HTML /privacy-policy/
step build npm run build; clean build | grep -aE 'Size|error' | head -4 | sed 's/^/  build: /'
P=dist/privacy-policy/index.html
echo "DIST-OFF plik=$( [ -f $P ] && echo jest || echo brak ) pdf30=$(grep -o 'przechowujemy 30 dni od jego przygotowania' $P 2>/dev/null | wc -l) dni90=$(grep -o '90 dni' $P 2>/dev/null | wc -l) audyt=$(grep -o 'Raport PDF z audytu' $P 2>/dev/null | wc -l) klienci=$(grep -o 'zostaniesz naszym klientem' $P 2>/dev/null | wc -l)"
restore
step build-on env VITE_RODO_KLAUZULA=1 npm run build; restore
echo "DIST-ON plik=$( [ -f $P ] && echo jest || echo brak ) pdf30=$(grep -o 'przechowujemy 30 dni od jego przygotowania' $P 2>/dev/null | wc -l) kontakty12=$(grep -o 'zostawione przy audycie strony przechowujemy 12 miesięcy od audytu' $P 2>/dev/null | wc -l) klienci=$(grep -o 'Jeśli w tym czasie zostaniesz naszym klientem' $P 2>/dev/null | wc -l) runda1=$(grep -o 'jeśli nie zostaniesz naszym klientem' $P 2>/dev/null | wc -l) dni90=$(grep -o '90 dni' $P 2>/dev/null | wc -l) leady12=$(grep -o '12 miesięcy od ostatniego kontaktu' $P 2>/dev/null | wc -l)"
echo "koniec tracked_changes=$(git status --porcelain --untracked-files=no 2>/dev/null | wc -l) rc=$rc"
exit $rc
