#!/usr/bin/env bash
# MIX-2554 r3: mutanty strażnika danych Access w pomiarach (pomiarySekrety, measure-mix1817-clean,
# kontrakt measure-mix1817.sh). Każdy mutant zmienia JEDEN plik, puszcza test celowany i przywraca plik.
# MIX-2761: P1-P3, P11, S3, K6 odświeżone do obecnego kodu; X* = mutanty nowej logiki. `unset CDPATH`
# nie ma osobnego mutanta: przy regule ścieżki bezwzględnej `cd` nie korzysta z CDPATH (równoważny).
#   bash scripts/mutants-m2554-r3.sh <katalog-wynikow>
# Wynik: <katalog>/mutanty.tsv. rc 0 = każdy mutant zabity. Bez sieci.
set -u
OUT="${1:?katalog wynikow}"
mkdir -p "$OUT"
if [ -n "$(git status --porcelain -- scripts tests)" ]; then
  echo "ODMOWA: niezatwierdzone zmiany w scripts/ lub tests/" >&2
  exit 2
fi
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
TESTS=(
  tests/scripts/pomiarySekrety.test.ts
  tests/scripts/pomiarySekrety.odbior-mix2761.test.ts
  tests/scripts/pomiarySekrety.mix2761.test.ts
)
echo "== test celowany (bez mutacji)"
npx vitest run "${TESTS[@]}" --maxWorkers=2 2>&1 | tail -6
: > "$OUT/mutanty.tsv"
survivors=0
P=scripts/lib/pomiarySekrety.mjs
K=scripts/measure-mix1817-clean.mjs
S=scripts/measure-mix1817.sh

while IFS='~' read -r id file from to; do
  [ -z "$id" ] && continue
  from="${from//\\n/$'\n'}"
  to="${to//\\n/$'\n'}"
  FROM="$from" TO="$to" perl -0pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/' "$file"
  if git diff --quiet -- "$file"; then
    echo -e "$id\t$file\t-\tBRAK_MUTACJI" | tee -a "$OUT/mutanty.tsv"
    survivors=$((survivors + 1))
    continue
  fi
  npx vitest run "${TESTS[@]}" --maxWorkers=2 > "$OUT/mut-$id.log" 2>&1
  rc=$?
  git checkout -- "$file"
  if [ "$rc" -ne 0 ]; then res=zabity; else res=przezyl; survivors=$((survivors + 1)); fi
  echo -e "$id\t$file\t$rc\t$res" | tee -a "$OUT/mutanty.tsv"
done << EOF
P1-bez-ciasteczka~$P~re: /CF[-_]?Authorization/i }~re: /^\$NIGDY/ }
P2-ciasteczko-wielkosc-liter~$P~re: /CF[-_]?Authorization/i }~re: /CF[-_]?Authorization/ }
P3-naglowek-wielkosc-liter~$P~re: /cf[-_]access[-_]/i }~re: /cf[-_]access[-_]/ }
P4-jwt-za-waski~$P~{8,}\.[A-Za-z0-9_-]{8,}/ },~{8,}\.[A-Za-z0-9_-]{80,}/ },
P5-jwt-za-szeroki~$P~{8,}\.[A-Za-z0-9_-]{8,}/ },~{8,}/ },
P6-skan-bez-podkatalogow~$P~if (e.isDirectory()) idz(p);~if (e.isDirectory()) {}
P7-skan-od-dwoch~$P~if (wzorce.length) wynik.push~if (wzorce.length > 1) wynik.push
P8-zostaja-klucze-naglowkow~$P~if (KLUCZE_NAGLOWKOW.test(k) || znajdzSekrety(k).length) continue;~if (znajdzSekrety(k).length) continue;
P9-napisy-bez-czyszczenia~$P~return znajdzSekrety(v).length ? ZASTAPIENIE : v;~return v;
P10-klucz-sekret-zostaje~$P~KLUCZE_NAGLOWKOW.test(k) || znajdzSekrety(k).length) continue;~KLUCZE_NAGLOWKOW.test(k)) continue;
P11-tablice-bez-czyszczenia~$P~return v.map(czysc).filter((x) => x !== USUN);~return v;
K1-bez-skanu-koncowego~$K~for (const t of skanujKatalog(repo)) {~for (const t of []) {
K2-zawsze-rc-0~$K~process.exit(zle ? 1 : 0);~process.exit(0);
K3-nazwa-ze-sciezka~$K~if (path.basename(f) !== f || !f.endsWith('.json')) {~if (!f.endsWith('.json')) {
K4-nie-json~$K~if (path.basename(f) !== f || !f.endsWith('.json')) {~if (path.basename(f) !== f) {
K5-jeden-argument~$K~if (!surowy || !repo) {~if (!surowy) {
K6-brak-pliku-rc-0~$K~blad(f, \`nie można odczytać~console.log(f, \`nie można odczytać
S1-surowy-do-repo~$S~--output-path="\$SUROWE/lighthouse-\$i.json"~--output-path="\$OUT/lighthouse-\$i.json"
S2-bez-skanu-koncowego~$S~node scripts/measure-mix1817-clean.mjs "\$SUROWE" "\$OUT" || exit 4~true
S3-odmowa-bez-wyjscia~$S~ODMOWA: \$1" >&2; exit 2; }~ODMOWA: \$1" >&2; }
S4-bez-czyszczenia~$S~node scripts/measure-mix1817-clean.mjs "\$SUROWE" "\$OUT" lighthouse-1.json lighthouse-2.json lighthouse-3.json || rc_all=4~true
X10-odmowa-martwa~$S~"\${repo%/}/"*)~"\${repo%/}/NIGDY/"*)
X-sciezka-wzgledna~$S~*) odmow "katalog surowy musi być ścieżką bezwzględną" ;;~*) ;;
X-pwd-zamiast-toplevel~$S~repo="\$(git rev-parse --show-toplevel 2>/dev/null)"~repo="\$(pwd -P)"
X-bez-unset-git~$S~unset CDPATH GIT_DIR~: CDPATH GIT_DIR
X-bez-kontroli-przed-mkdir~$S~w_repo "\$kat"\nif !~if !
X-blad-repo-nieodrzucony~$S~[ -n "\$repo" ] || odmow~true || odmow
X-korzen-systemu~$S~[ "\$kat" != / ] || odmow~true || odmow
X-bez-obiektu-nazwa~$P~POLA_NAZWY.test(k) && nazwaTrafiona(w))) return USUN;~POLA_NAZWY.test(k) && nazwaTrafiona(w))) {}
X-bez-pary~$P~if (v.length === 2 && nazwaTrafiona(v[0])) return USUN;~
X-bez-nazwy-cookie~$P~NAZWY_CIASTECZEK.test(t.trim())~false
X-bez-rawHeaders~$P~|rawHeaders|~|
X-bez-responseHeadersText~$P~|responseHeadersText|~|
X-korzen-zapisany~$K~if (czysty === undefined) {~if (czysty === null) {
X-bez-NOFOLLOW~$K~O_CREAT | O_NOFOLLOW | O_NONBLOCK~O_CREAT | O_NONBLOCK
X-bez-NONBLOCK~$K~O_CREAT | O_NOFOLLOW | O_NONBLOCK~O_CREAT | O_NOFOLLOW
X-dowiazanie-twarde~$K~!st.isFile() || st.nlink > 1~!st.isFile()
X-bez-obciecia~$K~fs.ftruncateSync(fd, 0);~
X-nie-obiekt-przyjety~$K~if (!lhr || typeof lhr !== 'object' || Array.isArray(lhr)) {~if (false) {
X-bez-linii-bledu-zapisu~$K~blad(f, \`nie zapisano (\${e.code})\`);~zle++;
X-bez-linii-bledu-mkdir~$K~blad(repo, \`nie można utworzyć katalogu (\${e.code})\`);~zle++;
EOF

echo "PRZEZYLO=$survivors" | tee -a "$OUT/mutanty.tsv"
[ "$survivors" -eq 0 ]
