#!/usr/bin/env bash
# MIX-2554 (K2): różnica JS konfiguratora /wycena/ — main (b932d92) vs integracja (bieżąca głowa).
# Uruchamiać z katalogu repo przez bieg testów (chmura). Buduje samo `vite build --manifest`
# (bez prerendera i bramek) dla wariantów:
#   main-off   b932d92, przełączniki VITE_MM_* z budowy (jak produkcja: wyłączone)
#   main-on    b932d92, przełączniki konfiguratora Z12 = 1
#   int-off    HEAD,    przełączniki wyłączone
#   int-on     HEAD,    przełączniki konfiguratora Z12 = 1 (jak Preview)
# Wynik: tests/__pomiary__/mix1817/bundle.jsonl (jedna linia JSON na wariant).
set -euo pipefail
BAZA="${BAZA_MAIN:-b932d92}"
OUT="tests/__pomiary__/mix1817"
WORK=".bieg/mix2554-bundle"
FLAGI=(VITE_MM_LIVE_PRICE_BAR VITE_MM_CALC_NEW_UI VITE_MM_LEAD_CONFIG VITE_MM_CONFIG_LINK
  VITE_MM_NEW_CLIENT_TIMELINE VITE_MM_RESULT_CONTACT VITE_MM_CONFIG_PREVIEW VITE_MM_BOOKING_EMBED)
mkdir -p "$OUT" "$WORK"
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
: > "$OUT/bundle.jsonl"

src_main="$WORK/src-main"
if [ ! -d "$src_main" ]; then
  mkdir -p "$src_main"
  git archive "$BAZA" | tar -x -C "$src_main"
fi
ln -sfn "$PWD/node_modules" "$src_main/node_modules"

build() { # katalog_zrodel etykieta on|off
  local dir="$1" label="$2" mode="$3" envs=()
  if [ "$mode" = on ]; then for f in "${FLAGI[@]}"; do envs+=("$f=1"); done; fi
  local dist="$PWD/$WORK/dist-$label"
  ( cd "$dir" && env "${envs[@]}" npx vite build --manifest --logLevel error --outDir "$dist" --emptyOutDir )
  node scripts/measure-mix1817-bundle.mjs "$dist" "$label" | tee -a "$OUT/bundle.jsonl"
}

echo "baza main: $(git rev-parse --short "$BAZA")  głowa: $(git rev-parse --short HEAD)"
build "$src_main" main-off off
build "$src_main" main-on on
build "$PWD" int-off off
build "$PWD" int-on on
