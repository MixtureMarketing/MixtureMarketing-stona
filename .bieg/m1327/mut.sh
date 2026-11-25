#!/usr/bin/env bash
# MIX-1327 mutanty (wzór .bieg/m1269/mut.sh): każdy mutant zmienia jedno miejsce kodu/danych/ci.yml,
# uruchamia testy karty (tests/seo/heroPrice.test.tsx, tests/scripts/ciWorkflow.test.ts) i ma dać czerwień.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
OUT=.bieg/m1327/mut
mkdir -p "$OUT"
T="tests/seo/heroPrice.test.tsx tests/scripts/ciWorkflow.test.ts"
rep() { FROM="$2" TO="$3" node -e '
const fs=require("fs");const f=process.argv[1];let s=fs.readFileSync(f,"utf8");
const from=process.env.FROM; const i=s.indexOf(from);
if(i<0||s.indexOf(from,i+1)>=0)process.exit(3);
s=s.slice(0,i)+process.env.TO+s.slice(i+from.length);fs.writeFileSync(f,s)' "$1"; }
clean() { sed 's/\x1b\[[0-9;]*m//g' "$1"; }
# shellcheck disable=SC2086
npx vitest run $T > "$OUT/base.log" 2>&1; brc=$?
echo "BASELINE rc=$brc $(clean "$OUT/base.log" | grep -aE '^ *Tests ')"
[ "$brc" -ne 0 ] && { echo "MUT ABORT: baseline red"; exit 1; }
K=0; S=0; N=0
mut() { local id=$1 f=$2 from=$3 to=$4 opis=$5
  rep "$f" "$from" "$to" || { echo "MUT $id NOMATCH ($opis)"; N=$((N+1)); git checkout -- "$f"; return; }
  local ns; ns=$(git diff --numstat -- "$f" | awk '{print $1"+/"$2"-"}')
  # shellcheck disable=SC2086
  npx vitest run $T > "$OUT/$id.log" 2>&1; local rc=$?
  local fl; fl=$(clean "$OUT/$id.log" | grep -aE '^ *Tests ' | head -1)
  git checkout -- "$f"
  if [ $rc -ne 0 ]; then K=$((K+1)); echo "MUT $id KILLED rc=$rc diff=$ns $fl ($opis)"; else S=$((S+1)); echo "MUT $id SURVIVED rc=$rc diff=$ns $fl ($opis)"; fi
}
FL=config/flags.ts; HE=components/sections/Hero.tsx; HP=config/heroPrice.ts
LIB=scripts/lib/heroPriceSanity.mjs; CI=.github/workflows/ci.yml
mut M1 $FL "import.meta.env.VITE_MM_HERO_PRICE === '1'" "import.meta.env.VITE_MM_HERO_PRICE !== undefined" "przełącznik: każda zdefiniowana wartość"
mut M2 $HE "{isHeroPriceEnabled() && (" "{true && (" "linia zawsze (wyłączony ≠ bajt w bajt)"
mut M3 $HP "from: 9500" "from: 9000" "kwota sklepu niezgodna z Sanity"
mut M4 $HP "suffix: 'netto.'" "suffix: 'brutto.'" "brzmienie: brutto zamiast netto"
mut M5 $HP "href: '/wycena/'" "href: '/kontakt/'" "link nie do /wycena/"
mut M6 $HE "{i > 0 && ' · '}" "{i > 0 && ', '}" "separator zmieniony"
mut M7 $HE '<span aria-hidden="true"> →</span>' ' →' "strzałka w nazwie linku"
mut M13 $HE '{HERO_PRICE_COPY.linkText}' "{HERO_PRICE_COPY.linkText}{' '}" "spacja na końcu nazwy linku (r4 Chrome)"
mut M8 $CI "VITE_MM_HERO_PRICE: \${{ steps.target.outputs.target == 'preview' && '1' || '' }}" "VITE_MM_HERO_PRICE: '1'" "produkcja włączona"
mut M9 $HP "/g, '\\u00a0')}" "/g, ' ')}" "kwota bez twardej spacji (łamie się)"
mut M10 $LIB ".filter((n) => n !== null);" ";" "„Wycena” liczona jako 0"
mut M11 $LIB "min[it.category] !== it.from" "min[it.category] > it.from" "niższa cena w Sanity niezgłaszana"
mut M12 $HP "{ category: 'corporate-website', label: 'strona firmowa', from: 5500 }," "" "brak strony firmowej"
echo "MUT SUMA killed=$K survived=$S nomatch=$N"
echo "dirty=$(git status --porcelain | grep -v '^??' | wc -l)"
