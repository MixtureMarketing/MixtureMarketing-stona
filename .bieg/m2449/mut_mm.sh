#!/bin/bash
# MIX-2449 r2: test mm w linii końcowej strumienia + mutant M1 (bez mm w cialoWyniku).
( [ -d node_modules ] || PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error ) >/dev/null 2>&1 || exit 70
T=functions/api/audit/strumienZ7.test.ts
F=functions/api/audit/run_audit.ts
npx eslint --max-warnings 0 $T; echo ESLINT_RC=$?
npx prettier --check $T; echo PRETTIER_RC=$?
npx tsc --noEmit -p functions/tsconfig.json; echo TSC_FN_RC=$?
npx vitest run --maxWorkers=2 $T 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "Tests +[0-9]|×"; echo BAZA_RC=${PIPESTATUS[0]}
cp $F /tmp/ra.bak
sed -i "s/data: mm ? { ...ogolny, mm } : ogolny }/data: ogolny }/" $F
grep -c "data: ogolny }" $F
npx vitest run --maxWorkers=2 $T 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "Tests +[0-9]|×"; echo M1_RC=${PIPESTATUS[0]}
cp /tmp/ra.bak $F
