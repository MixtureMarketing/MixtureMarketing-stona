#!/usr/bin/env bash
# MIX-2843: biegi na puli (bieg_testow.py). Tryby: celowane | full. Ścieżki względne, z korzenia repo.
# celowane: npm ci + vitest plików paska ceny. full: npm ci, prettier --check zmienionych, eslint,
# tsc (root, functions), cały vitest, build.
set -u
TRYB=${1:-celowane}
echo "HEAD=$(git rev-parse --short HEAD) TRYB=$TRYB"
step() { # nazwa, polecenie...
  local n=$1; shift
  "$@" > "/tmp/m2843-$n.log" 2>&1; local rc=$?
  echo "== $n rc=$rc"
  if [ $rc -ne 0 ]; then tail -60 "/tmp/m2843-$n.log"; fi
  return $rc
}
step npm-ci npm ci --no-audit --no-fund || exit 1
CEL="hooks/useLivePriceRange.stall.test.ts hooks/useLivePriceRange.captcha.test.ts hooks/useLivePriceRange.expiredToken.test.ts components/features/calculator/LivePriceBar.test.tsx components/features/calculator/LivePriceBar.stale.test.tsx components/features/calculator/LivePriceBar.captcha.test.tsx components/features/calculator/livePrice.test.ts"
if [ "$TRYB" = celowane ]; then
  step vitest-cel npx vitest run $CEL; rc=$?
  grep -E "Test Files|Tests |✓|×|FAIL" /tmp/m2843-vitest-cel.log | tail -40
  exit $rc
fi
fail=0
step prettier npx prettier --check hooks/useLivePriceRange.ts hooks/useLivePriceRange.stall.test.ts components/features/calculator/livePrice.ts || fail=1
step eslint npx eslint . --report-unused-disable-directives --max-warnings 0 || fail=1
step tsc-root npx tsc -p tsconfig.json --noEmit || fail=1
step tsc-functions npx tsc -p functions/tsconfig.json --noEmit || fail=1
step vitest npx vitest run --maxWorkers=2 || fail=1
grep -E "Test Files|Tests " /tmp/m2843-vitest.log
step build npm run build || fail=1
echo "FULL fail=$fail"
exit $fail
