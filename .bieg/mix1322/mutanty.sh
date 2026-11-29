# MIX-1322 r4: mutanty K4 (bramka zgody, projekcja GROQ, zrzut listy, suwak, ramka telefonu, logo).
# Uruchomienie z korzenia repo przez bieg_testow.py: bash .bieg/mix1322/mutanty.sh
set -u
PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error || exit 3
run() { # nazwa plik sed-wyrazenie testy...
  local n="$1" f="$2" e="$3"; shift 3
  cp "$f" "${TMPDIR:-/tmp}/mut.bak.$$"
  sed -i "$e" "$f"
  if cmp -s "$f" "${TMPDIR:-/tmp}/mut.bak.$$"; then echo "MUTANT $n: BRAK ZMIANY"; return; fi
  if npx vitest run "$@" > "${TMPDIR:-/tmp}/mut.$n.log" 2>&1; then r=przezyl; else r=zabity; fi
  echo "MUTANT $n: $r ($(grep -E 'Tests +[0-9]' "${TMPDIR:-/tmp}/mut.$n.log" | tail -1 | tr -s ' '))"
  grep -E '^ +(×|FAIL)' "${TMPDIR:-/tmp}/mut.$n.log" | head -3
  cp "${TMPDIR:-/tmp}/mut.bak.$$" "$f"
}
S=services/cms/caseStudyService.ts
T1=tests/services/cmsServices.test.ts
run M1 $S '0,/select(clientConsent == true => client, null)/s//select(clientConsent != false => client, null)/' $T1
run M2 $S '0,/"client": select(clientConsent == true => client, null),/s//client,/' $T1
run M3 $S '0,/"clientLogo": select(clientConsent == true => clientLogo, null),/s//clientLogo,/' $T1
run M4 $S '/\.\.\.,/,$ s/"client": select(clientConsent == true => client, null),//' $T1
run M5 hooks/cmsSnapshotSchema.ts 's/    client: optN(anyText), \/\/ podpis/    client: opt(anyText), \/\/ podpis/' tests/hooks/cmsSnapshotShape.test.tsx
run M6 components/templates/case-study/BeforeAfterSlider.tsx 's/${size.width} \/ ${size.height}/${size.height} \/ ${size.width}/' tests/components/BeforeAfterSlider.test.tsx
run M7 components/templates/case-study/PhoneFrame.tsx 's#/^https?:\\/\\//i#/^/#' tests/components/PhoneFrame.test.tsx
run M8 components/features/portfolio/PortfolioGrid.tsx 's/{project.client \&\& project.clientLogo \&\& (/{project.clientLogo \&\& (/' tests/components/PortfolioGrid.test.tsx
echo KONIEC
