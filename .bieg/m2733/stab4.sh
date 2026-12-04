#!/bin/bash
# MIX-2733: N przebiegow katalogu tests/components (77 plikow; tu weryfikator MIX-2585 zlapal oba
# niestabilne testy) na jednej maszynie puli; liczy czerwone ogolem i w dwoch plikach karty.
nr="$1"; ile="$2"
npm ci --no-audit --no-fund > .mut2733/npm.out 2>&1; echo "NPMCI rc=$?"
if [ "$nr" = 1 ]; then
  F="tests/components/auditZ9.test.tsx tests/components/auditWizardDeepLink.test.tsx tests/components/cmsSnapshotCanonical.test.tsx"
  npx prettier --check $F > .mut2733/p.out 2>&1; echo "PRETTIER rc=$?"
  npx eslint --max-warnings 0 $F > .mut2733/e.out 2>&1; echo "ESLINT rc=$?"; cat .mut2733/e.out | head -5
  npx tsc --noEmit -p . > .mut2733/t.out 2>&1; echo "TSC rc=$?"; head -5 .mut2733/t.out
fi
for k in $(seq 1 "$ile"); do
  npx vitest run tests/components > .mut2733/v.out 2>&1; rc=$?
  tr -d '\033' < .mut2733/v.out | grep -aE "Test Files|Tests  | FAIL " | while read -r l; do echo "PRZEBIEG $nr-$k: $l"; done
  echo "PRZEBIEG $nr-$k rc=$rc karta_czerwone=$(tr -d '\033' < .mut2733/v.out | grep -a ' FAIL ' | grep -cE 'auditWizardDeepLink|cmsSnapshotCanonical')"
done
