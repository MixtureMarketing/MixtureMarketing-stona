#!/usr/bin/env bash
# MIX-2512: pomiar HAR na Preview (integracja). Token usługi Cloudflare Access jest tylko na serwerze L-SYS;
# na maszynie bez tokenu kod 78 (bieg-na-stacji: „brak narzędzia na maszynie”), żeby bieg_testow.py przeszedł
# do następnej drogi. Wartości tokenu nie są nigdzie wypisywane; czyta je dopiero probe (nagłówki tylko do Preview).
set -u
KONF="${HOME}/.config/lsys"
ID="$KONF/cf-access-preview-id"; SEC="$KONF/cf-access-preview-secret"
if ! [ -s "$ID" ] || ! [ -s "$SEC" ]; then
  echo "measure-mix2512: brak tokenu Access na tej maszynie ($(hostname -s)) -> rc 78" >&2
  exit 78
fi
BASE="${1:-https://integracja.mixturemarketing-stona.pages.dev}"
OUT="${2:-tests/__pomiary__/mix2512}"
bash scripts/preview-access-check.sh "$BASE/" || exit 1
if ! [ -d node_modules/puppeteer ]; then
  npm ci --no-audit --no-fund >/dev/null 2>&1 || { echo "measure-mix2512: npm ci nieudane" >&2; exit 1; }
fi
PROBE_ACCESS_ID_FILE="$ID" PROBE_ACCESS_SECRET_FILE="$SEC" node scripts/probe-mix2512-har.mjs "$BASE" "$OUT"
