#!/usr/bin/env bash
# MIX-2554: mutanty strażnika trybu --wyslij-testowo (scripts/lib/wycenaSubmitGuard.mjs, e2e-cta-prod.mjs).
# Każdy mutant zmienia JEDEN plik, puszcza test celowany i przywraca dokładnie ten plik.
#   bash scripts/mutants-m2554.sh <katalog-wynikow>
# Wynik: <katalog>/mutanty.tsv (mutant, plik, rc testów, wynik). rc 0 = każdy mutant zabity.
set -u
OUT="${1:?katalog wynikow}"
mkdir -p "$OUT"
if [ -n "$(git status --porcelain -- scripts tests)" ]; then
  echo "ODMOWA: niezatwierdzone zmiany w scripts/ lub tests/" >&2
  exit 2
fi
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
TESTS=(tests/scripts/wycenaSubmitGuard.test.ts)
echo "== test celowany (bez mutacji)"
npx vitest run "${TESTS[@]}" --maxWorkers=2 2>&1 | tail -6
: > "$OUT/mutanty.tsv"
survivors=0
G=scripts/lib/wycenaSubmitGuard.mjs
E=scripts/e2e-cta-prod.mjs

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
M1-origin-jako-hostname~$G~return !!u && u.origin === TEST_SUBMIT_ORIGIN && !u.username~return !!u && u.hostname === TEST_SUBMIT_HOST && !u.username
M2-bez-sprawdzenia-loginu~$G~ && !u.username && !u.password;~;
M3-sufiks-hosta~$G~return !!u && u.origin === TEST_SUBMIT_ORIGIN && !u.username~return !!u && u.hostname.endsWith('mixturemarketing-stona.pages.dev') && !u.username
M4-post-bez-bazy~$G~  if (!isTestBase(base)) return false;\n  const u = parse(url);\n  if (!u || u.origin~  const u = parse(url);\n  if (!u || u.origin
M5-post-dowolny-origin~$G~if (!u || u.origin !== TEST_SUBMIT_ORIGIN || u.search) return false;~if (!u || u.search) return false;
M6-post-z-zapytaniem~$G~ || u.search) return false;~) return false;
M7-post-prefiks~$G~return SUBMIT_POST_PATHS.includes(u.pathname);~return SUBMIT_POST_PATHS.some((p) => u.pathname.startsWith(p));
M8-turnstile-truthy~$G~if (realSubmit !== true || !isTestBase(base)) return false;~if (!realSubmit || !isTestBase(base)) return false;
M9-turnstile-bez-bazy~$G~if (realSubmit !== true || !isTestBase(base)) return false;~if (realSubmit !== true) return false;
M10-turnstile-sufiks~$G~u.hostname === TURNSTILE_HOST;~u.hostname.endsWith(TURNSTILE_HOST);
M11-turnstile-http~$G~return !!u && u.protocol === 'https:' && u.hostname~return !!u && u.hostname
M12-access-bez-bazy~$G~  if (!isTestBase(base)) return null;\n  const id~  const id
M13-access-jedno-pole~$G~  if (!id || !secret) return null;~  if (!id && !secret) return null;
M14-access-bez-trim~$G~String(env?.CF_ACCESS_CLIENT_ID ?? '').trim()~String(env?.CF_ACCESS_CLIENT_ID ?? '')
M15-naglowki-kazdy-host~$G~  if (!u || u.origin !== TEST_SUBMIT_ORIGIN) return null;\n  return { ...reqHeaders~  if (!u) return null;\n  return { ...reqHeaders
M16-naglowki-bez-wlasnych~$G~return { ...reqHeaders, ...access };~return { ...access };
M17-lista-bez-zamrozenia~$G~export const SUBMIT_POST_PATHS = Object.freeze([~export const SUBMIT_POST_PATHS = ([
M18-skrypt-bez-odmowy~$E~if (SUBMIT_TEST && !ON_TEST_HOST) {~if (false) {
M19-skrypt-odmowa-rc1~$E~  process.exit(2);\n}\nconst ACCESS_HEADERS~  process.exit(1);\n}\nconst ACCESS_HEADERS
M20-skrypt-flaga-zawsze-host~$E~const ON_TEST_HOST = isTestBase(BASE);~const ON_TEST_HOST = true;
EOF

echo "PRZEZYLO=$survivors" | tee -a "$OUT/mutanty.tsv"
[ "$survivors" -eq 0 ]
