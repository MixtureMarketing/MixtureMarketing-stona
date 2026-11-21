#!/usr/bin/env bash
# MIX-1327: powtórki testu kalkulatora MIX-1867 (czerwony raz w r5, plik spoza zmiany).
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
npm ci --legacy-peer-deps --no-audit --no-fund > /dev/null 2>&1; echo "npm-ci rc=$?"
for i in 1 2 3 4 5; do
  npx vitest run components/features/calculator/CalculatorNewUi.test.tsx 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -aE '^ *Tests ' | sed "s/^/run $i: /"
done
echo "--- pełny vitest równolegle (jak w full.sh, maxWorkers=2), sam plik kalkulatora wśród wszystkich"
npx vitest run --maxWorkers=2 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -aE '^ *(Tests|Test Files) |×' | head -8
