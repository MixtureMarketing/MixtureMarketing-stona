#!/bin/bash
# MIX-2449: kontrola celowana (tsc, eslint, prettier, vitest related ≤ 2 wątki).
( [ -d node_modules ] || PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error ) >/dev/null 2>&1 || exit 70
ZM="components/features/audit/AuditWizard.tsx components/features/audit/steps/AuditPostep.tsx services/auditService.ts functions/api/audit/run_audit.ts services/auditStrumien.ts"
TS="functions/api/audit/strumienZ7.test.ts tests/components/auditPostepZ7.test.tsx functions/api/audit/run_audit.test.ts tests/components/auditWizardZ2.test.tsx functions/api/audit/wynikMm.test.ts tests/components/auditWynikMm.test.tsx tests/components/auditWizardZ12.test.tsx functions/api/audit/captureLeadZ2.test.ts"

npx tsc --noEmit -p tsconfig.json; echo TSC_ROOT_RC=$?
npx tsc --noEmit -p functions/tsconfig.json; echo TSC_FN_RC=$?
npx eslint --max-warnings 0 $ZM $TS; echo ESLINT_RC=$?
npx prettier --check $ZM $TS; echo PRETTIER_RC=$?
npx vitest related --run --maxWorkers=2 $ZM $TS > vt.log 2>&1; echo VITEST_RC=$?
sed 's/\x1b\[[0-9;]*m//g' vt.log | grep -E "^ +×|FAIL |Test Files|Tests +[0-9]|AssertionError|Error:|Expected|Received|^ +[-+] " | head -80

