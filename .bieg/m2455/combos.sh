#!/usr/bin/env bash
# MIX-2455: ResultContact.combos pod obciążeniem — przed (wersja bez czekania na fokus z MIX-2435,
# tak jak w 0207cee, na którym padł bieg 261130095308-mixt-75da68) i po (plik z bazy, waitFor).
# Tylko pula/chmura (bieg_testow.py). Użycie: combos.sh <N_przed> <N_po>
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 2
H="$(uname -n)"; case "${H,,}" in mixture-sesje*) echo "ODMOWA: serwer"; exit 65;; esac
NP="${1:-20}"; NO="${2:-30}"
OUT=.bieg/m2455/out; mkdir -p "$OUT"
F=components/features/calculator/ResultContact.combos.test.tsx
D=components/features/calculator
cp "$F" "$OUT/combos-po.tsx"
node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8");const re=/        \/\/ MIX-2435:[^\n]*\n[^\n]*\n        await waitFor\(\(\) => expect\(document\.activeElement\)\.toBe\(h\), \{ timeout: 5000 \}\);\n/;if(!re.test(s))process.exit(3);fs.writeFileSync(process.argv[2],s.replace(re,"        expect(document.activeElement).toBe(h);\n"))' "$OUT/combos-po.tsx" "$OUT/combos-przed.tsx" || { echo "PRZED NOMATCH"; exit 3; }
echo "przed: wersja 0207cee (bez waitFor na fokus)"
cp "$OUT/combos-przed.tsx" "$F"
bash .bieg/m2455/petla.sh przed-combos "$NP" "$D"
cp "$OUT/combos-po.tsx" "$F"
echo "po: plik z bazy (waitFor na fokus, MIX-2435)"
bash .bieg/m2455/petla.sh po-combos "$NO" "$D"
