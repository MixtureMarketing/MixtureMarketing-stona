#!/usr/bin/env bash
# MIX-2455: pętla pod obciążeniem dla niestabilnych testów. Tylko pula/chmura (bieg_testow.py).
# Użycie: petla.sh <faza> <N> <pliki testów...>
#   vitest --maxWorkers=4 + obciążenie CPU: najwyżej 4 procesy `yes` pod nice 19 (limit MIX-2439).
#   Wypisuje rc, sumy i treść błędów (asercja, linia testu) każdego czerwonego biegu.
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 2
H="$(uname -n)"; case "${H,,}" in mixture-sesje*) echo "ODMOWA: serwer"; exit 65;; esac
FAZA="$1"; N="$2"; shift 2
OUT=.bieg/m2455/out; mkdir -p "$OUT"
NLOAD=4
# PIN_CPUS (np. 0-3): vitest i obciążenie przypięte do tych rdzeni (taskset), jak mała maszyna stacji.
PIN=(); [ -n "${PIN_CPUS:-}" ] && PIN=(taskset -c "$PIN_CPUS")
[ -d node_modules/vitest ] || { PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error > "$OUT/npm.log" 2>&1; echo "npm-ci rc=$?"; }
echo "HEAD=$(git rev-parse --short HEAD 2>/dev/null) host=$H nproc=$(nproc) faza=$FAZA N=$N pin=${PIN_CPUS:-brak} pliki=$*"
for f in "$@"; do echo "  sha256 $(sha256sum "$f" | cut -c1-12) $f"; done
clean() { sed 's/\x1b\[[0-9;]*m//g' "$1"; }
summ() { clean "$1" | grep -aE '^ +Tests ' | head -1 | tr -s ' '; }
fails() { clean "$1" | grep -aE '^ +× |FAIL |AssertionError|Error: |❯ [^ ]*\.test\.tsx?:[0-9]+' | head -16 | cut -c1-220; }
PIDY=()
load_on() { for _ in $(seq "$NLOAD"); do "${PIN[@]}" nice -n 19 yes > /dev/null & PIDY+=($!); done; sleep 2; }
load_off() { if [ ${#PIDY[@]} -gt 0 ]; then kill "${PIDY[@]}" 2>/dev/null; wait "${PIDY[@]}" 2>/dev/null; fi; PIDY=(); }
trap load_off EXIT
load_on
OK=0
for i in $(seq "$N"); do
  "${PIN[@]}" npx vitest run --maxWorkers=4 "$@" > "$OUT/$FAZA-$i.log" 2>&1; rc=$?
  [ $rc -eq 0 ] && OK=$((OK+1))
  echo "$FAZA $i rc=$rc load=$(cut -d' ' -f1 /proc/loadavg) $(summ "$OUT/$FAZA-$i.log")"
  [ $rc -ne 0 ] && fails "$OUT/$FAZA-$i.log" | sed 's/^/    /'
done
load_off
echo "$FAZA ZIELONE $OK/$N"
