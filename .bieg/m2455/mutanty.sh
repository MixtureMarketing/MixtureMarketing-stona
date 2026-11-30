#!/usr/bin/env bash
# MIX-2455: mutanty kodu produktu na poprawionych testach (≥ 2 na plik). Tylko pula/chmura.
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 2
H="$(uname -n)"; case "${H,,}" in mixture-sesje*) echo "ODMOWA: serwer"; exit 65;; esac
OUT=.bieg/m2455/out; mkdir -p "$OUT"
[ -d node_modules/vitest ] || { PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error > "$OUT/npm.log" 2>&1; echo "npm-ci rc=$?"; }
Z4=functions/api/audit/przedPsiZ4.test.ts
CB=components/features/calculator/ResultContact.combos.test.tsx
clean() { sed 's/\x1b\[[0-9;]*m//g' "$1"; }
summ() { clean "$1" | grep -aE '^ +Tests ' | head -1 | tr -s ' '; }
mut() { # nazwa plik_produktu test z na
  local name="$1" f="$2" t="$3"
  FROM="$4" TO="$5" node -e 'const fs=require("fs");const f=process.argv[1];const s=fs.readFileSync(f,"utf8");if(!s.includes(process.env.FROM))process.exit(3);fs.writeFileSync(f,s.replace(process.env.FROM,process.env.TO))' "$f" || { echo "$name NOMATCH"; return; }
  echo "$name linia=$(git diff -U0 -- "$f" | grep -m1 -oE '^@@ -[0-9]+' | tr -d '@ -') diff=$(git diff --numstat -- "$f" | awk '{print $1"+/"$2"-"}')"
  npx vitest run "$t" > "$OUT/mut-$name.log" 2>&1; local rc=$?
  local nf; nf=$(summ "$OUT/mut-$name.log" | grep -oE '[0-9]+ failed' | grep -oE '[0-9]+' || echo 0)
  if [ $rc -ne 0 ] && [ "${nf:-0}" -gt 0 ]; then echo "$name rc=$rc ZABITY ($(summ "$OUT/mut-$name.log"))"; else echo "$name rc=$rc PRZEZYL ($(summ "$OUT/mut-$name.log"))"; fi
  clean "$OUT/mut-$name.log" | grep -aE '^ +× ' | head -3 | sed 's/^/    /'
  git checkout -- "$f"; git diff --quiet -- "$f" || echo "WARN $f brudny po $name"
}
echo "HEAD=$(git rev-parse --short HEAD) host=$H"
npx vitest run "$Z4" "$CB" > "$OUT/mut-baza.log" 2>&1; echo "BAZA rc=$? $(summ "$OUT/mut-baza.log")"
S=functions/api/_shared/security.ts
P=functions/api/audit/_przedPsi.ts
R=functions/api/audit/run_audit.ts
C=components/features/calculator/CalculatorResult.tsx
mut Z1-a17-bez-akcji "$S" "$Z4" "  if (typeof d.action !== 'string' || d.action !== expect.action)" "  if (false)"
mut Z2-limit-o-1ms-pozniej "$P" "$Z4" "    }, ms);" "    }, ms + 1);"
mut Z3-spozniony-wynik-przechodzi "$P" "$Z4" "then((r) => (ctrl.signal.aborted ? onTimeout() : r))" "then((r) => r)"
mut Z4-bez-sprzatania-zegara "$P" "$Z4" "    clearTimeout(timer);" "    void timer;"
mut Z5-dns-po-przerwaniu "$R" "$Z4" "        if (signal.aborted) return null;
        try {" "        try {"
mut C1-brak-fokusu "$C" "$CB" "    if (newUi) headRef.current?.focus();" "    void headRef;"
mut C2-fokus-w-starym-wygladzie-zamiast-nowego "$C" "$CB" "    if (newUi) headRef.current?.focus();" "    if (!newUi) headRef.current?.focus();"
mut C3-alfa-60 "$C" "$CB" "newUi ? 'text-white/75' : 'text-gray-400'" "newUi ? 'text-white/60' : 'text-gray-400'"
echo "dirty po: $(git status --porcelain -- functions components | grep -v '^??' | wc -l)"
echo KONIEC
