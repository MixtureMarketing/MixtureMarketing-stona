#!/usr/bin/env bash
# MIX-2449: mutanty strumienia postępu (serwer + kreator). Tylko pula/chmura.
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 2
H="$(uname -n)"; case "${H,,}" in mixture-sesje*) echo "ODMOWA: serwer"; exit 65;; esac
OUT=.bieg/m2449/out; mkdir -p "$OUT"
[ -d node_modules/vitest ] || { PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error > "$OUT/npm.log" 2>&1; echo "npm-ci rc=$?"; }
TS=functions/api/audit/strumienZ7.test.ts
TC=tests/components/auditPostepZ7.test.tsx
clean() { sed 's/\x1b\[[0-9;]*m//g' "$1"; }
summ() { clean "$1" | grep -aE '^ +Tests ' | head -1 | tr -s ' '; }
mut() { # nazwa plik_produktu test z na [z2 na2]
  local name="$1" f="$2" t="$3"
  FROM="$4" TO="$5" FROM2="${6:-}" TO2="${7:-}" node -e 'const fs=require("fs");const f=process.argv[1];let s=fs.readFileSync(f,"utf8");const e=process.env;if(!s.includes(e.FROM))process.exit(3);s=s.replace(e.FROM,e.TO);if(e.FROM2){if(!s.includes(e.FROM2))process.exit(4);s=s.replace(e.FROM2,e.TO2);}fs.writeFileSync(f,s)' "$f" || { echo "$name NOMATCH"; return; }
  echo "$name linia=$(git diff -U0 -- "$f" | grep -m1 -oE '^@@ -[0-9]+' | tr -d '@ -') diff=$(git diff --numstat -- "$f" | awk '{print $1"+/"$2"-"}')"
  npx vitest run --maxWorkers=2 "$t" > "$OUT/mut-$name.log" 2>&1; local rc=$?
  local nf; nf=$(summ "$OUT/mut-$name.log" | grep -oE '[0-9]+ failed' | grep -oE '[0-9]+' || echo 0)
  if [ $rc -ne 0 ] && [ "${nf:-0}" -gt 0 ]; then echo "$name rc=$rc ZABITY ($(summ "$OUT/mut-$name.log"))"; else echo "$name rc=$rc PRZEZYL ($(summ "$OUT/mut-$name.log"))"; fi
  clean "$OUT/mut-$name.log" | grep -aE '^ +× ' | head -3 | sed 's/^/    /'
  git checkout -- "$f"; git diff --quiet -- "$f" || echo "WARN $f brudny po $name"
}
echo "HEAD=$(git rev-parse --short HEAD) host=$H"
npx vitest run --maxWorkers=2 "$TS" "$TC" > "$OUT/mut-baza.log" 2>&1; echo "BAZA rc=$? $(summ "$OUT/mut-baza.log")"
R=functions/api/audit/run_audit.ts
P=components/features/audit/steps/AuditPostep.tsx
W=components/features/audit/AuditWizard.tsx
S=services/auditStrumien.ts
# S1: linie kroków buforowane i wysłane w STAŁEJ kolejności (html, psi, maps) po zakończeniu wszystkich źródeł.
mut S1-stala-kolejnosc "$R" "$TS" "  const [scrapeRes, psiRes, placesRes] = await Promise.allSettled([" "  const odl: Array<{ id: KrokId; f: () => void }> = [];
  const krok0 = krok;
  if (krok0) krok = (id, s, ms) => void odl.push({ id, f: () => krok0(id, s, ms) });
  const [scrapeRes, psiRes, placesRes] = await Promise.allSettled([" "  const unavailable: Source[] = [];
  let pageContent" "  for (const id of ['html', 'psi', 'maps'] as KrokId[]) odl.find((o) => o.id === id)?.f();
  const unavailable: Source[] = [];
  let pageContent"
mut S2-szczegoly-w-linii-koncowej "$R" "$TS" "audit_id: auditId, data: wynikOgolny(pelny) };" "audit_id: auditId, data: pelny };"
mut S3-brak-linii-koncowej "$R" "$TS" "      linia(
        k.ok" "      ((_o: unknown) => undefined)(
        k.ok"
mut S4-psi-pada-zmyslony-wynik "$R" "$TS" "  if (!psiData?.lighthouseResult) {" "  if (false) {"
mut S5-wyjatek-jako-sukces "$R" "$TS" "return { ok: false, status: r.status, body: (await r.json()) as Record<string, unknown> };" "return { ok: true, cialo: { status: 'success' } };"
mut S6-strumien-bez-flagi "$R" "$TS" "if (!audytNaZywoWlaczony(env) || !chceStrumienia(request))" "if (!chceStrumienia(request))"
mut S7-psi-zawsze-ok "$R" "$TS" "(v) => (v?.lighthouseResult ? 'ok' : 'error')," "() => 'ok',"
mut C1-ekran-stala-kolejnosc "$P" "$TC" "  const gotowe = new Set(ukonczone.map((k) => k.step));" "  ukonczone.sort((a, b) => KOLEJNOSC.indexOf(a.step) - KOLEJNOSC.indexOf(b.step));
  const gotowe = new Set(ukonczone.map((k) => k.step));"
mut C2-urwany-strumien-jako-wynik "$S" "$TC" "        throw new AuditError(0, '');" "        return { client: { total_score: null } };"
mut C3-kreator-bez-krokow "$W" "$TC" "setKroki((prev) => [...prev, k])" "void k"
mut C4-animacja-na-czas-przy-fladze "$W" "$TC" "{step === 'SCANNING' && !naZywo && (" "{step === 'SCANNING' && ("
echo "dirty po: $(git status --porcelain -- functions components services | grep -v '^??' | wc -l)"
echo KONIEC
