#!/usr/bin/env bash
# MIX-2435: niestabilny ResultContact.combos.test.tsx. Tylko na maszynie puli/chmurze (bieg_testow.py).
# Faza A: plik z bazy 15b4b41 pod obciążeniem CPU (pętle yes) — które asercje padają (linia, treść).
# Faza B: kopia diagnostyczna (baza + log fokusu tuż po findBy i po waitFor) — czy fokus bywa spóźniony.
# Faza C: plik poprawiony: 15 biegów samodzielnie + 5 biegów razem z katalogiem kalkulatora pod obciążeniem.
# Faza D: mutanty X11, V5 (CalculatorResult.tsx) i X8 (brak fokusu) na poprawionym pliku — mają być czerwone.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
H="$(uname -n)"; case "${H,,}" in mixture-sesje*) echo "ODMOWA: serwer"; exit 65;; esac
N_A="${N_A:-10}"
# MIX-2439: obciążenie najwyżej 4 procesami (limit L-SYS), wszystkie pod nice -n 19. Dozwolone DIAG_LOAD_PROCS: 1..4 (domyślnie 4), reszta = odmowa rc 2.
case "${DIAG_LOAD_PROCS:-4}" in [1-4]) NLOAD="${DIAG_LOAD_PROCS:-4}";; *) echo "ODMOWA: DIAG_LOAD_PROCS='${DIAG_LOAD_PROCS}' poza 1..4 (limit L-SYS)" >&2; exit 2;; esac
OUT=.bieg/m2435/out; mkdir -p "$OUT"
F=components/features/calculator/ResultContact.combos.test.tsx
P=components/features/calculator/CalculatorResult.tsx
D=components/features/calculator/ResultContact.diag2435.test.tsx
cp "$F" "$OUT/fix.tsx"
# Baza = poprawiony plik z cofniętą zmianą MIX-2435 (na maszynie puli nie ma historii git z 15b4b41).
node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8");const re=/        \/\/ MIX-2435:[^\n]*\n[^\n]*\n        await waitFor\(\(\) => expect\(document\.activeElement\)\.toBe\(h\), \{ timeout: 5000 \}\);\n/;if(!re.test(s))process.exit(3);fs.writeFileSync(process.argv[2],s.replace(re,"        expect(document.activeElement).toBe(h);\n"))' "$OUT/fix.tsx" "$OUT/base.tsx" || { echo "BAZA NOMATCH"; exit 3; }
echo "baza: linie $(wc -l < "$OUT/base.tsx"), sha256 $(sha256sum < "$OUT/base.tsx" | cut -c1-12)"
echo "HEAD=$(git rev-parse HEAD) host=$H nproc=$(nproc)"
PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error > "$OUT/npm.log" 2>&1; echo "npm-ci rc=$?"
clean() { sed 's/\x1b\[[0-9;]*m//g' "$1"; }
summ() { clean "$1" | grep -aE '^ +Tests ' | head -1 | tr -s ' '; }
fails() { clean "$1" | grep -aE '^ +(×) |AssertionError|Error: |❯ .*(combos|diag2435)\.test\.tsx:[0-9]+' | grep -v 'Sanity' | head -12 | cut -c1-200; }
PIDY=()
load_on() { for _ in $(seq "$NLOAD"); do nice -n 19 yes > /dev/null & PIDY+=($!); done; sleep 2; echo "  load on: $(cut -d' ' -f1-3 /proc/loadavg)"; }
load_off() { kill "${PIDY[@]}" 2>/dev/null; wait "${PIDY[@]}" 2>/dev/null; PIDY=(); }
trap load_off EXIT

echo "== A: baza pod obciążeniem, $N_A biegów"
cp "$OUT/base.tsx" "$F"
load_on
for i in $(seq "$N_A"); do
  npx vitest run "$F" > "$OUT/a-$i.log" 2>&1; rc=$?
  echo "A $i rc=$rc $(summ "$OUT/a-$i.log")"; [ $rc -ne 0 ] && fails "$OUT/a-$i.log" | sed 's/^/    /'
done
for i in 1 2 3; do
  npx vitest run components/features/calculator --maxWorkers=2 > "$OUT/a-kat-$i.log" 2>&1; rc=$?
  echo "A-kat $i rc=$rc $(summ "$OUT/a-kat-$i.log")"; [ $rc -ne 0 ] && fails "$OUT/a-kat-$i.log" | sed 's/^/    /'
done
load_off

echo "== B: kopia diagnostyczna (fokus tuż po findBy / po waitFor) pod obciążeniem"
FROM="        expect(document.activeElement).toBe(h);" TO="        { const od = document.activeElement === h; const t0 = performance.now(); await waitFor(() => expect(document.activeElement).toBe(h), { timeout: 5000 }); console.log(\`DIAG2435 \${name} fokus_od_razu=\${od ? 1 : 0} aktywny=\${od ? 'H2' : 'inny'} czekanie_ms=\${Math.round(performance.now() - t0)}\`); }" \
  node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8");if(!s.includes(process.env.FROM))process.exit(3);fs.writeFileSync(process.argv[2],s.replace(process.env.FROM,process.env.TO))' "$OUT/base.tsx" "$D" || echo "B NOMATCH"
load_on
for i in 1 2 3 4 5; do
  npx vitest run "$D" components/features/calculator --maxWorkers=2 > "$OUT/b-$i.log" 2>&1; rc=$?
  echo "B $i rc=$rc $(summ "$OUT/b-$i.log")"
done
load_off
mv "$D" "$OUT/diag2435.test.tsx.txt"
clean "$OUT"/b-1.log > /dev/null
cat "$OUT"/b-*.log | sed 's/\x1b\[[0-9;]*m//g' | grep -ao 'DIAG2435 .*' > "$OUT/b-diag.txt"
echo "B linie DIAG=$(wc -l < "$OUT/b-diag.txt") fokus_od_razu=0: $(grep -c 'fokus_od_razu=0' "$OUT/b-diag.txt") fokus_od_razu=1: $(grep -c 'fokus_od_razu=1' "$OUT/b-diag.txt")"
grep 'fokus_od_razu=0' "$OUT/b-diag.txt" | head -8 | sed 's/^/    /'

echo "== C: poprawiony plik, 15 samodzielnie + 5 z katalogiem kalkulatora pod obciążeniem"
cp "$OUT/fix.tsx" "$F"
git diff --quiet -- "$F" && echo "C plik = HEAD" || echo "C UWAGA plik różny od HEAD"
OK=0; ALL=0
for i in $(seq 15); do
  npx vitest run "$F" > "$OUT/c-$i.log" 2>&1; rc=$?; ALL=$((ALL+1)); [ $rc -eq 0 ] && OK=$((OK+1))
  echo "C $i rc=$rc $(summ "$OUT/c-$i.log")"; [ $rc -ne 0 ] && fails "$OUT/c-$i.log" | sed 's/^/    /'
done
load_on
for i in 16 17 18 19 20; do
  npx vitest run components/features/calculator --maxWorkers=2 > "$OUT/c-$i.log" 2>&1; rc=$?; ALL=$((ALL+1)); [ $rc -eq 0 ] && OK=$((OK+1))
  echo "C $i (obciazenie+katalog) rc=$rc $(summ "$OUT/c-$i.log") combos: $(clean "$OUT/c-$i.log" | grep -a 'ResultContact.combos' | head -1 | tr -s ' ')"
  [ $rc -ne 0 ] && fails "$OUT/c-$i.log" | sed 's/^/    /'
done
load_off
echo "C ZIELONE $OK/$ALL"

echo "== D: mutanty na poprawionym pliku"
mut() { # nazwa plik z na
  local name="$1" f="$2"
  FROM="$3" TO="$4" node -e 'const fs=require("fs");const f=process.argv[1];const s=fs.readFileSync(f,"utf8");if(!s.includes(process.env.FROM))process.exit(3);fs.writeFileSync(f,s.replace(process.env.FROM,process.env.TO))' "$f" || { echo "$name NOMATCH"; return; }
  echo "$name diff=$(git diff --numstat -- "$f" | awk '{print $1"+/"$2"-"}')"
  npx vitest run "$F" > "$OUT/d-$name.log" 2>&1; local rc=$?
  local nf; nf=$(summ "$OUT/d-$name.log" | grep -oE '[0-9]+ failed' | grep -oE '[0-9]+' || echo 0)
  if [ $rc -ne 0 ] && [ "${nf:-0}" -gt 0 ]; then echo "$name rc=$rc zabity ($(summ "$OUT/d-$name.log"))"; else echo "$name rc=$rc PRZEZYL ($(summ "$OUT/d-$name.log"))"; fi
  clean "$OUT/d-$name.log" | grep -aE '^ +× ' | head -4 | sed 's/^/    /'
  git checkout -- "$f"; git diff --quiet -- "$f" || echo "WARN $f brudny po $name"
}
mut X11-z11-note-alpha-60 "$P" "newUi ? 'text-white/75' : 'text-gray-400'" "newUi ? 'text-white/60' : 'text-gray-400'"
mut V5-60 "$P" "newUi ? 'text-white/75' : 'text-gray-400'" "newUi ? 'text-white/60' : 'text-gray-400'"
mut V5b-akapit-60 "$P" "'leading-relaxed text-white/75' : 'text-gray-300'" "'leading-relaxed text-white/60' : 'text-gray-300'"
mut X8-z11-no-heading-focus "$P" "    if (newUi) headRef.current?.focus();" "    void headRef;"
echo "dirty po: $(git status --porcelain | grep -v '^??' | wc -l)"
echo KONIEC
