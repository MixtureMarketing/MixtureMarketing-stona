#!/usr/bin/env bash
# MIX-2554 r2: mutanty przyrządu (wybór Chrome R2-1, ocena wysyłki leada R2-2).
# Każdy mutant zmienia JEDEN plik, puszcza testy celowane i przywraca dokładnie ten plik.
#   bash scripts/mutants-m2554-r2.sh <katalog-wynikow>
# Wynik: <katalog>/mutanty.tsv. rc 0 = każdy mutant zabity. Bez sieci (testy CLI z CHROME_RESOLVE_ZRODLA).
set -u
OUT="${1:?katalog wynikow}"
mkdir -p "$OUT"
if [ -n "$(git status --porcelain -- scripts tests)" ]; then
  echo "ODMOWA: niezatwierdzone zmiany w scripts/ lub tests/" >&2
  exit 2
fi
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
TESTS=(tests/scripts/chromeResolver.test.ts tests/scripts/wycenaSubmission.test.ts tests/scripts/wycenaSubmitGuard.test.ts)
echo "== testy celowane (bez mutacji)"
npx vitest run "${TESTS[@]}" --maxWorkers=2 2>&1 | tail -6
: > "$OUT/mutanty.tsv"
survivors=0
R=scripts/lib/chromeResolver.mjs
C=scripts/resolve-chrome.mjs
G=scripts/lib/wycenaSubmitGuard.mjs
E=scripts/e2e-cta-prod.mjs
M=scripts/measure-mix1817.sh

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
R1-env-bez-pliku~$R~else if (ok(p)) return { path: p, source: 'CHROME_PATH', tried };~else return { path: p, source: 'CHROME_PATH', tried };
R2-puppeteer-bez-pliku~$R~if (ok(p)) return { path: p, source: 'puppeteer', tried };~if (p) return { path: p, source: 'puppeteer', tried };
R3-install-bez-pliku~$R~if (ok(p)) return { path: p, source: '@puppeteer/browsers', tried };~if (p) return { path: p, source: '@puppeteer/browsers', tried };
R4-kolejnosc~$R~Object.freeze(['env', 'puppeteer', 'install', 'system'])~Object.freeze(['env', 'install', 'puppeteer', 'system'])
R5-path-wzgledne~$R~.filter((d) => d.startsWith('/'));~.filter(Boolean);
R6-zrodla-nieznane~$R~    .filter((x) => ZRODLA.includes(x));~;
R7-stos-w-powodzie~$R~return String(e?.message ?? e)~return String(e?.stack ?? e)
C1-rc-1~$C~    process.exit(3);\n  }~    process.exit(1);\n  }
C2-bez-x-ok~$C~fs.accessSync(p, fs.constants.X_OK);~fs.accessSync(p, fs.constants.R_OK);
G1-kalendarz-http~$G~u.protocol === 'https:' && CALENDAR_HOSTS.includes(u.hostname)~CALENDAR_HOSTS.includes(u.hostname)
G2-kalendarz-sufiks~$G~CALENDAR_HOSTS.includes(u.hostname);~CALENDAR_HOSTS.some((h) => u.hostname.endsWith(h));
G3-wysylka-bez-bazy~$G~if (isTestBase(base) && u.origin === TEST_SUBMIT_ORIGIN && !u.search) {~if (u.origin === TEST_SUBMIT_ORIGIN && !u.search) {
G4-wysylka-z-zapytaniem~$G~u.origin === TEST_SUBMIT_ORIGIN && !u.search) {~u.origin === TEST_SUBMIT_ORIGIN) {
G5-preview-jako-wysylka~$G~public-preview') return 'preview';~public-preview') return 'submission';
G6-bez-naglowka~$G~p.status === 200 && p.testHeader === '1'~p.status === 200
G7-bez-statusu~$G~p.status === 200 && p.testHeader === '1'~p.testHeader === '1'
G8-kalendarz-jako-wysylka~$G~if (k === 'submission') subs.push(p);~if (k === 'submission' || k === 'calendar') subs.push(p);
G9-dowolna-metoda~$G~    if (String(p?.method).toUpperCase() !== 'POST') continue;\n~
G10-pierwsza-proba~$G~subs[subs.length - 1]~subs[0]
E1-ostrzezenie-z-kalendarzem~$E~if (own.length && !opts.expectAborts)~if (s.abortedNonGet.length && !opts.expectAborts)
E2-krok-zawsze-zielony~$E~if (!r.ok) throw new StepFail(r.reason);~
E3-filtr-odwrocony~$E~return s.abortedNonGet.filter((e) => !isCalendarRpc(~return s.abortedNonGet.filter((e) => isCalendarRpc(
M1-bez-przerwania~$M~CHROME_PATH="\$(node scripts/resolve-chrome.mjs)" || {~CHROME_PATH="\$(node scripts/resolve-chrome.mjs)" || true || {
EOF

echo "PRZEZYLO=$survivors" | tee -a "$OUT/mutanty.tsv"
[ "$survivors" -eq 0 ]
