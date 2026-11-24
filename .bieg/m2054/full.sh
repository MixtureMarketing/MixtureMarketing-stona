#!/usr/bin/env bash
# MIX-2054: jeden bieg na puli, z korzenia repo (wzór .bieg/m1975/full.sh): kontrole gałęzi,
# npm ci, prettier zmienionych, testy celowane, pełna kontrola (eslint, tsc root, tsc functions,
# vitest run, npm run build), mutanty na końcu.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
D=.bieg/m2054
OUT=$D/full
mkdir -p "$OUT"
export VITE_SANITY_PROJECT_ID=azuef2ua VITE_SANITY_DATASET=production
echo "HEAD=$(git rev-parse HEAD) dirty=$(git status --porcelain | grep -v '^??' | wc -l)"
git merge-base --is-ancestor 96e91e9 HEAD; echo "ANC 96e91e9 rc=$?"
echo "CIYML numstat od 8c067b9: $(git diff --numstat 8c067b9 HEAD -- .github/workflows/ci.yml)"
step() { local n=$1; shift; "$@" > "$OUT/$n.log" 2>&1; local rc=$?; echo "STEP $n rc=$rc"; return 0; }
clean() { sed 's/\x1b\[[0-9;]*m//g' "$OUT/$1.log"; }
tests_line() { clean "$1" | grep -aE '^ *(Test Files|Tests) ' | sed "s/^/  $1: /"; }
fails() { clean "$1" | grep -aE '^ *(FAIL|×) ' | head -20 | sed "s/^/  $1 fail: /"; }
restore_generated() { git checkout -- public/sitemap.xml public/llms.txt 2>/dev/null; git status --porcelain | grep -v '^?? ' | sed 's/^/  dirty: /'; }
CHANGED="tests/scripts/ciWorkflow.test.ts .github/workflows/ci.yml"

step npm-ci npm ci --legacy-peer-deps --no-audit --no-fund
restore_generated
# shellcheck disable=SC2086
step prettier npx prettier --check $CHANGED
clean prettier | tail -4 | sed 's/^/  prettier: /'
if ! npx prettier --check $CHANGED > /dev/null 2>&1; then
  npx prettier --write $CHANGED > /dev/null 2>&1
  echo "PRETTIER-DIFF-BEGIN"; git diff -- $CHANGED; echo "PRETTIER-DIFF-END"
  git checkout -- $CHANGED
fi
step related npx vitest run tests/scripts/ciWorkflow.test.ts tests/components/customAppProofPsychon.test.tsx
tests_line related; fails related
step eslint npx eslint . --report-unused-disable-directives --max-warnings 0
clean eslint | grep -aE 'error|warning|problem|^/' | head -20 | sed 's/^/  eslint: /'
step tsc-root npx tsc --noEmit -p tsconfig.json
echo "  tsc-root errors: $(grep -c 'error TS' "$OUT/tsc-root.log")"
grep -a 'error TS' "$OUT/tsc-root.log" | head -10 | sed 's/^/  tsc-root: /'
step tsc-functions npx tsc --noEmit -p functions/tsconfig.json
echo "  tsc-functions errors: $(grep -c 'error TS' "$OUT/tsc-functions.log")"
step vitest npx vitest run --maxWorkers=2
tests_line vitest; fails vitest
step build npm run build
clean build | grep -aE 'Size|error|Error' | head -6 | sed 's/^/  build: /'
restore_generated
step mutanty bash $D/mut.sh
clean mutanty
echo "KONIEC"
