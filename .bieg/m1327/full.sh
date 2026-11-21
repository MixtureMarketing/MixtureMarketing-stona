#!/usr/bin/env bash
# MIX-1327 full check (wzór .bieg/m1269/full.sh): npm ci; vitest related; eslint; prettier (pliki zmiany);
# tsc root + functions; vitest run; build bez przełącznika i z VITE_MM_HERO_PRICE=1; build bazy (integracja
# bc51ab2 = to drzewo z cofniętą łatką produktu) i porównanie HTML baza/off; próba w przeglądarce off/on
# (390 i 1366: przewijanie poziome, CLS, axe, nazwa linku); Lighthouse mobile baza vs on (3 przebiegi,
# mediana); informacyjnie żywe Sanity; mutanty.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
OUT=.bieg/m1327/full
D=.bieg/m1327/dist-$(date +%s)
mkdir -p "$OUT" "$D"
export VITE_SANITY_PROJECT_ID=azuef2ua VITE_SANITY_DATASET=production
echo "HEAD=$(git rev-parse HEAD) dirty=$(git status --porcelain | grep -v '^??' | wc -l)"
RC=0
step() { local n=$1; shift; "$@" > "$OUT/$n.log" 2>&1; local rc=$?; echo "STEP $n rc=$rc"; [ $rc -ne 0 ] && RC=1; return 0; }
clean() { sed 's/\x1b\[[0-9;]*m//g' "$OUT/$1.log"; }
tests_line() { clean "$1" | grep -aE '^ *(Test Files|Tests) ' | sed "s/^/  $1: /"; }
fails() { clean "$1" | grep -aE '^ *(FAIL|×) ' | head -20 | sed "s/^/  $1 fail: /"; }
restore_generated() { git checkout -- public/sitemap.xml 2>/dev/null; git status --porcelain | grep -v '^?? ' | sed 's/^/  dirty: /'; }
step npm-ci npm ci --legacy-peer-deps --no-audit --no-fund
restore_generated
T="tests/seo/heroPrice.test.tsx tests/seo/homeSeo.test.tsx tests/scripts/ciWorkflow.test.ts"
CHANGED="config/flags.ts config/heroPrice.ts components/sections/Hero.tsx scripts/check-hero-price.mjs scripts/lib/heroPriceSanity.mjs scripts/lib/heroPriceSanity.d.mts tests/seo/heroPrice.test.tsx tests/scripts/ciWorkflow.test.ts tests/fixtures/mix1327/sanity-pricing.json .github/workflows/ci.yml"
# shellcheck disable=SC2086
step related npx vitest related config/flags.ts config/heroPrice.ts components/sections/Hero.tsx scripts/lib/heroPriceSanity.mjs $T --run --maxWorkers=2
tests_line related; fails related
step eslint npx eslint . --report-unused-disable-directives --max-warnings 0
clean eslint | grep -aE 'error|warning|problem|^/' | head -20 | sed 's/^/  eslint: /'
# shellcheck disable=SC2086
step prettier npx prettier --check $CHANGED
clean prettier | tail -3 | sed 's/^/  prettier: /'
step tsc-root npx tsc --noEmit -p tsconfig.json
echo "  tsc-root errors: $(grep -c 'error TS' "$OUT/tsc-root.log")"
grep -a 'error TS' "$OUT/tsc-root.log" | head -10 | sed 's/^/  tsc-root: /'
step tsc-functions npx tsc --noEmit -p functions/tsconfig.json
echo "  tsc-functions errors: $(grep -c 'error TS' "$OUT/tsc-functions.log")"
step vitest npx vitest run --maxWorkers=2
tests_line vitest; fails vitest
step build-off env VITE_MM_HERO_PRICE= npm run build
clean build-off | grep -aE 'Size|error|Error' | head -4 | sed 's/^/  build-off: /'
cp -r dist "$D/off"; restore_generated
step build-on env VITE_MM_HERO_PRICE=1 npm run build
clean build-on | grep -aE 'Size|error|Error' | head -4 | sed 's/^/  build-on: /'
cp -r dist "$D/on"; restore_generated
B=$D/base-src
mkdir -p "$B"
# Stacja nie ma historii (migawka): baza = to drzewo z cofniętą łatką produktu
# (.bieg/m1327/baza-odwrotnie.patch = git diff bc51ab2..<commit produktu> -- components config .github).
tar --exclude=./node_modules --exclude=./.bieg --exclude=./dist --exclude=./.git --exclude=./tests -cf - . | tar -x -C "$B"
git apply -R --directory="$B" .bieg/m1327/baza-odwrotnie.patch > "$OUT/baza-patch.log" 2>&1; echo "STEP baza-patch rc=$?"
echo "  baza: wystąpienia VITE_MM_HERO_PRICE w flags/ci/Hero: $(cat "$B/config/flags.ts" "$B/.github/workflows/ci.yml" "$B/components/sections/Hero.tsx" | grep -c VITE_MM_HERO_PRICE); heroPrice.ts: $([ -e "$B/config/heroPrice.ts" ] && echo jest || echo brak)"
ln -s "$PWD/node_modules" "$B/node_modules"
( cd "$B" && env VITE_MM_HERO_PRICE= npm run build ) > "$OUT/build-base.log" 2>&1; echo "STEP build-base rc=$?"
echo "--- porównanie HTML: baza (bc51ab2) vs off (HEAD bez przełącznika)"
node .bieg/m1269/porownaj.mjs "$B/dist" "$D/off" > "$OUT/porownaj.log" 2>&1; prc=$?
head -20 "$OUT/porownaj.log"; echo "STEP porownaj rc=$prc"; [ $prc -ne 0 ] && RC=1
echo "--- informacyjnie: off vs on"
node .bieg/m1269/porownaj.mjs "$D/off" "$D/on" 2>&1 | head -6
echo "--- próba off/on"
step probe-off node .bieg/m1327/probe.mjs "$D/off" "$OUT" off
head -1 "$OUT/probe-off.log"; tail -1 "$OUT/probe-off.log" | cut -c1-3000
step probe-on node .bieg/m1327/probe.mjs "$D/on" "$OUT" on
head -1 "$OUT/probe-on.log"; tail -1 "$OUT/probe-on.log" | cut -c1-5000
echo "--- Lighthouse mobile: baza vs on (3 przebiegi, mediana)"
LH_VERSION=13.6.0
CHROME_PATH=$(node -e "import('puppeteer').then(async (p) => console.log(await p.default.executablePath()))")
export CHROME_PATH
npx --yes "lighthouse@$LH_VERSION" --version > "$OUT/lh-version.txt" 2>&1; echo "  lighthouse $(cat "$OUT/lh-version.txt")"
for v in base on; do
  dir="$D/$v"; [ "$v" = base ] && dir="$B/dist"
  mkdir -p "$OUT/lh-$v"
  PORT=$((4400 + RANDOM % 500))
  node node_modules/vite/bin/vite.js preview --outDir "$dir" --port "$PORT" --strictPort --host 127.0.0.1 > "$OUT/preview-$v.log" 2>&1 &
  PID=$!
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
  for i in 1 2 3; do
    npx --yes "lighthouse@$LH_VERSION" "http://127.0.0.1:$PORT/" --output=json --output-path="$OUT/lh-$v/home-m-$i.json" --quiet \
      --chrome-flags="--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage" \
      --only-categories=performance --max-wait-for-load=60000 2> "$OUT/lh-$v/home-m-$i.err"
    echo "  lighthouse $v $i rc $?"
  done
  kill "$PID" 2>/dev/null
done
node .bieg/m1327/lh-sum.mjs "$OUT/lh-base" "$OUT/lh-on" > "$OUT/lh-sum.log" 2>&1; lrc=$?
cat "$OUT/lh-sum.log"; echo "STEP lh rc=$lrc"; [ $lrc -ne 0 ] && RC=1
echo "--- informacyjnie: żywe Sanity (scripts/check-hero-price.mjs)"
node scripts/check-hero-price.mjs > "$OUT/check-hero-price.log" 2>&1; echo "  check-hero-price rc=$?"; head -6 "$OUT/check-hero-price.log"
echo "--- mutanty"
bash .bieg/m1327/mut.sh
restore_generated
echo "FULL RC=$RC"
exit $RC
