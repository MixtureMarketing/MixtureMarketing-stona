#!/usr/bin/env bash
# MIX-2512: pomiar HAR (adres strony gościa w żądaniach Zaraz/GA4).
#   bash scripts/measure-mix2512.sh <https://host> [katalog]
# Preview (*.pages.dev): wymaga tokenu usługi Cloudflare Access (tylko na serwerze L-SYS); bez tokenu rc 78
# (bieg-na-stacji: „brak narzędzia na maszynie”). Wartości tokenu nie są wypisywane; czyta je dopiero probe.
# Inne hosty (produkcja z Zaraz): bez tokenu, bez nagłówków Access; probe przerywa analitykę i każde żądanie
# inne niż GET/HEAD (tylko odczyt).
set -u
BASE="${1:-}"
OUT="${2:-tests/__pomiary__/mix2512}"
case "$BASE" in
  https://*) ;;
  *) echo "użycie: measure-mix2512.sh <https://host> [katalog]" >&2; exit 2 ;;
esac
HOST="${BASE#https://}"; HOST="${HOST%%/*}"
if ! [ -d node_modules/puppeteer ]; then
  npm ci --no-audit --no-fund >/dev/null 2>&1 || { echo "measure-mix2512: npm ci nieudane" >&2; exit 1; }
fi
case "$HOST" in
  *.pages.dev)
    KONF="${HOME}/.config/lsys"
    ID="$KONF/cf-access-preview-id"; SEC="$KONF/cf-access-preview-secret"
    if ! [ -s "$ID" ] || ! [ -s "$SEC" ]; then
      echo "measure-mix2512: brak tokenu Access na tej maszynie ($(hostname -s)) -> rc 78" >&2
      exit 78
    fi
    bash scripts/preview-access-check.sh "$BASE/" || exit 1
    PROBE_ACCESS_ID_FILE="$ID" PROBE_ACCESS_SECRET_FILE="$SEC" node scripts/probe-mix2512-har.mjs "$BASE" "$OUT"
    ;;
  *)
    env -u PROBE_ACCESS_ID_FILE -u PROBE_ACCESS_SECRET_FILE node scripts/probe-mix2512-har.mjs "$BASE" "$OUT"
    ;;
esac
