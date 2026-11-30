#!/usr/bin/env bash
# MIX-2455: przedPsiZ4 przed (kopia z bazy e06fca7) i po poprawce, pod obciążeniem.
# Użycie: PIN_CPUS=0-3 z4.sh <N_przed> <N_po>  (N=0 pomija fazę)
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 2
NP="${1:-10}"; NO="${2:-30}"
F=functions/api/audit/przedPsiZ4.test.ts
SET="$F functions/api/audit/a10OdpowiedzStrony.test.ts functions/api/audit/run_audit.test.ts tests/scripts/wranglerWiazania.test.ts"
if [ "$NP" -gt 0 ]; then
  cp .bieg/m2455/przedPsiZ4.przed.ts.txt "$F"
  bash .bieg/m2455/petla.sh przed-z4p "$NP" $SET
fi
if [ "$NO" -gt 0 ]; then
  cp .bieg/m2455/przedPsiZ4.po.ts.txt "$F"
  bash .bieg/m2455/petla.sh po-z4p "$NO" $SET
fi
