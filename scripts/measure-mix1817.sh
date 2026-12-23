#!/usr/bin/env bash
# MIX-2554 (przygotowanie odbioru MIX-1817): lejek e2e `wycena` z końcową wysyłką (K1, K3) i
# Lighthouse 3× mobile na /wycena/ (K2) na aliasie Preview dev. Uruchamiać z katalogu repo przez
# bieg testów (`ciezki-bieg`, bo token Access jest tylko na serwerze; nigdy wprost w powłoce).
# Dane Access czytane z plików konfiguracji w tym skrypcie (bez wypisywania; jak e2e-linear-lead.sh).
# Wyniki: tests/__pomiary__/mix1817/ (e2e/, lighthouse-{1,2,3}.json, lighthouse.tsv).
# MIX-2554 r3: surowy JSON Lighthouse (z ciasteczkiem Access w configSettings) tylko w $SUROWE poza
# repo (chmod 700); do repo trafiają kopie oczyszczone (scripts/measure-mix1817-clean.mjs), a na
# końcu skan całego $OUT; trafienie = rc 4.
# MIX-2761: $SUROWE sprawdzany na samym początku, przed utworzeniem czegokolwiek (lista dozwolonych,
# fail-closed: ścieżka bezwzględna, po rozwinięciu dowiązań i `..` poza katalogiem głównym repo).
# Każda odmowa = jedna linia `measure-mix1817: ODMOWA: ...`, rc 2. Formy: docs/security/formy-ataku-pomiary.md.
set -u
set +x
export PATH="$HOME/bin:$PATH"
BASE="https://dev.mixturemarketing-stona.pages.dev"
URL="$BASE/wycena/"
OUT="tests/__pomiary__/mix1817"
LH_VER="${LH_VER:-13.6.0}"
SUROWE="${MIX1817_SUROWE:-/dane/mixture/karta-tmp/p7/mix1817-surowe}"
KONF="${LSYS_KONF:-$HOME/.config/lsys}"

odmow() { echo "measure-mix1817: ODMOWA: $1" >&2; exit 2; }
w_repo() { case "$1/" in "${repo%/}/"*) odmow "katalog surowy Lighthouse w repo" ;; esac; }
# zmienne, które przestawiają odkrywanie repo albo `cd`
unset CDPATH GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_NAMESPACE GIT_DISCOVERY_ACROSS_FILESYSTEM GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT
case "$SUROWE" in
  /*) ;;
  *) odmow "katalog surowy musi być ścieżką bezwzględną" ;;
esac
repo="$(git rev-parse --show-toplevel 2>/dev/null)" || repo=''
[ -z "$repo" ] || repo="$(cd -- "$repo" 2>/dev/null && pwd -P)"
[ -n "$repo" ] || odmow "nie można ustalić katalogu głównego repo (git rev-parse)"
kat="$(realpath -m -- "$SUROWE" 2>/dev/null)" || kat=''
[ -n "$kat" ] || odmow "nie można rozwinąć ścieżki katalogu surowego"
[ "$kat" != / ] || odmow "katalog surowy nie może być katalogiem /"
w_repo "$kat"
if ! mkdir -p -- "$kat" 2>/dev/null || ! chmod 700 -- "$kat" 2>/dev/null; then
  odmow "nie można utworzyć katalogu surowego z prawami 700 (MIX1817_SUROWE)"
fi
SUROWE="$(cd -- "$kat" 2>/dev/null && pwd -P)" || odmow "nie można wejść do katalogu surowego"
w_repo "$SUROWE"

wczytaj() { [ -r "$1" ] && tr -d '\r\n' < "$1" || true; }
CF_ACCESS_CLIENT_ID="$(wczytaj "$KONF/cf-access-preview-id")"
CF_ACCESS_CLIENT_SECRET="$(wczytaj "$KONF/cf-access-preview-secret")"
export CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET
if [ -z "$CF_ACCESS_CLIENT_ID" ] || [ -z "$CF_ACCESS_CLIENT_SECRET" ]; then
  echo "measure-mix1817: ODMOWA: brak danych Access (pliki konfiguracji)" >&2
  exit 2
fi
mkdir -p "$OUT/e2e"
rc_all=0

echo "== 0. Access na Preview aktywny (bez logowania brak dostępu)"
bash scripts/preview-access-check.sh "$BASE/" || exit 2

[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null || exit 2
# MIX-2554 r2 (R2-1): Chrome dla Lighthouse: $CHROME_PATH → puppeteer → @puppeteer/browsers
# (chrome@stable do .cache/chrome/) → systemowy; brak = jedna linia z listą prób (rc 3), bez stosu.
CHROME_PATH="$(node scripts/resolve-chrome.mjs)" || { echo "measure-mix1817: Lighthouse bez Chrome — przerwane" >&2; exit 2; }
export CHROME_PATH

if [ "${POMIN_E2E:-0}" != 1 ]; then
  echo "== 1. lejek wycena (desktop + mobile) z --wyslij-testowo"
  node scripts/e2e-cta-prod.mjs "$BASE" --only=funnels --funnels='^wycena$' --wyslij-testowo \
    --concurrency=1 --out="$OUT/e2e"
  rc=$?
  echo "e2e rc=$rc"
  [ "$rc" = 0 ] || rc_all=1
fi

if [ "${POMIN_LH:-0}" != 1 ]; then
  echo "== 2. Lighthouse $LH_VER ×3 mobile: $URL"
  # Ciasteczko sesji Access (JWT tylko tej aplikacji) zamiast tokenu usługi: Lighthouse wysyła
  # nagłówki do KAŻDEGO hosta, więc sekret usługi nie może być w --extra-headers.
  jwt="$(curl -sS --max-time 20 -o /dev/null -D - -A 'Mozilla/5.0 (compatible; MixtureE2E/1)' \
    -H @<(printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$CF_ACCESS_CLIENT_ID" "$CF_ACCESS_CLIENT_SECRET") \
    "$URL" | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: CF_Authorization=\([^;]*\).*/\1/p' | head -1)"
  if [ -z "$jwt" ]; then
    echo "measure-mix1817: brak ciasteczka CF_Authorization po tokenie usługi — Lighthouse pominięty" >&2
    exit 3
  fi
  BLOK='*/cdn-cgi/zaraz/*,*/cdn-cgi/rum*,*google-analytics.com*,*googletagmanager.com*,*cloudflareinsights.com*,*doubleclick.net*,*facebook.*,*clarity.ms*,*hotjar.*'
  for i in 1 2 3; do
    npx --yes "lighthouse@$LH_VER" "$URL" --quiet --only-categories=performance \
      --form-factor=mobile --output=json --output-path="$SUROWE/lighthouse-$i.json" \
      --chrome-flags="--headless=new --no-sandbox --disable-dev-shm-usage" \
      --blocked-url-patterns="$BLOK" \
      --emulated-user-agent="Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36 MixtureE2E/1" \
      --extra-headers=<(printf '{"Cookie":"CF_Authorization=%s"}' "$jwt")
    echo "lighthouse $i rc=$?"
    sleep 3
  done
  jwt=''
  node scripts/measure-mix1817-lh.mjs "$SUROWE"/lighthouse-{1,2,3}.json | tee "$OUT/lighthouse.tsv"
  [ "${PIPESTATUS[0]}" = 0 ] || rc_all=1
  node scripts/measure-mix1817-clean.mjs "$SUROWE" "$OUT" lighthouse-1.json lighthouse-2.json lighthouse-3.json || rc_all=4
fi
# Skan końcowy całego katalogu wyników (także e2e/ i śladów), niezależnie od kroków wyżej.
node scripts/measure-mix1817-clean.mjs "$SUROWE" "$OUT" || exit 4
exit $rc_all
