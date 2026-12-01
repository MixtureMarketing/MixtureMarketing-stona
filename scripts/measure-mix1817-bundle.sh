#!/usr/bin/env bash
# MIX-2554 (K2): JS konfiguratora /wycena/ dla BIEŻĄCEJ głowy, w dwóch wariantach przełączników.
# Uruchamiać z katalogu repo przez bieg testów (chmura). Buduje samo `vite build --manifest`
# (bez prerendera i bramek):
#   <prefiks>-off   przełączniki VITE_MM_* niezdefiniowane (jak produkcja: wyłączone)
#   <prefiks>-on    przełączniki konfiguratora Z12 = 1 (jak Preview)
# Porównanie main (b932d92) vs integracja: ten sam skrypt na obu głowach (chmura ma płytką
# historię, więc każda baza ma własny bieg), np. `bash scripts/measure-mix1817-bundle.sh main`.
# Wynik: linie JSON na stdout (i w logu biegu).
set -euo pipefail
PREFIX="${1:-int}"
WORK=".bieg/mix2554-bundle"
FLAGI=(VITE_MM_LIVE_PRICE_BAR VITE_MM_CALC_NEW_UI VITE_MM_LEAD_CONFIG VITE_MM_CONFIG_LINK
  VITE_MM_NEW_CLIENT_TIMELINE VITE_MM_RESULT_CONTACT VITE_MM_CONFIG_PREVIEW VITE_MM_BOOKING_EMBED)
mkdir -p "$WORK"
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
for f in "${FLAGI[@]}"; do unset "$f"; done

build() { # etykieta on|off
  local label="$1" mode="$2" envs=(NODE_ENV=production)
  if [ "$mode" = on ]; then for f in "${FLAGI[@]}"; do envs+=("$f=1"); done; fi
  local dist="$PWD/$WORK/dist-$label"
  env "${envs[@]}" npx vite build --manifest --logLevel error --outDir "$dist" --emptyOutDir
  node scripts/measure-mix1817-bundle.mjs "$dist" "$label"
}

echo "głowa: $(git rev-parse --short HEAD 2>/dev/null || echo '?')"
build "$PREFIX-off" off
build "$PREFIX-on" on
