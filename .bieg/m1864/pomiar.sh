#!/usr/bin/env bash
# MIX-1864 r3: zrzuty /wycena/ krok po kroku, 1366 i 390 px: produkcja (bez wysyłki, prod-safe)
# i Preview dev (Access z plików konfiguracji, bez wypisywania; wysyłka testowa jak MIX-2554).
# Uruchamiać z katalogu repo: bash .bieg/m1864/pomiar.sh
set -u
set +x
OUT=.bieg/m1864
KONF="${LSYS_KONF:-$HOME/.config/lsys}"
wczytaj() { [ -r "$1" ] && tr -d '\r\n' < "$1" || true; }
rc=0
echo "== produkcja $(date +%H:%M:%S)"
env -u CF_ACCESS_CLIENT_ID -u CF_ACCESS_CLIENT_SECRET node "$OUT/e2e-zrzuty.mjs" https://mixturemarketing.pl \
  --only=funnels --funnels='^wycena$' --concurrency=1 --out="$OUT/prod" || rc=$?
echo "rc_prod=$rc"
CF_ACCESS_CLIENT_ID="$(wczytaj "$KONF/cf-access-preview-id")"
CF_ACCESS_CLIENT_SECRET="$(wczytaj "$KONF/cf-access-preview-secret")"
export CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET
if [ -z "$CF_ACCESS_CLIENT_ID" ] || [ -z "$CF_ACCESS_CLIENT_SECRET" ]; then echo "ODMOWA: brak danych Access"; exit 2; fi
echo "== preview $(date +%H:%M:%S)"
rc2=0
node "$OUT/e2e-zrzuty.mjs" https://dev.mixturemarketing-stona.pages.dev \
  --only=funnels --funnels='^wycena$' --concurrency=1 --wyslij-testowo --out="$OUT/preview" || rc2=$?
unset CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET
echo "rc_preview=$rc2"
# ślady wydajności poza repo (duże, nie są dowodem tej karty)
mkdir -p /dane/mixture/karta-tmp/p7/m1864-slady
mv "$OUT"/preview/trace-*.json /dane/mixture/karta-tmp/p7/m1864-slady/ 2>/dev/null || true
echo "== skan danych Access w wynikach"
if grep -r -l -i -E 'CF_Authorization|cf-access-|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}' "$OUT/prod" "$OUT/preview" --include='*.json' --include='*.md'; then
  echo "SKAN: TRAFIENIE"; exit 4
fi
echo "SKAN: 0 trafien"
exit $(( rc | rc2 ))
