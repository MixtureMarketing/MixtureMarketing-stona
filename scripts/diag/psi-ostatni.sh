#!/usr/bin/env bash
# MIX-2198: ślad ostatniego błędu (i ostatniego sukcesu) Google PageSpeed Insights z KV CACHE.
# Wpisy zapisuje functions/api/audit/run_audit.ts:
#   diag:psi:ostatni     {czas, czas_ms, status, reason, doba, bledy_doby}  (TTL 7 dni)
#   diag:psi:ostatni_ok  {czas, czas_ms}                                    (TTL 7 dni)
# czas_ms = czas pomiaru PSI w ms (MIX-2386); wpis sprzed MIX-2386 go nie ma → „brak” (MIX-2396).
# Tylko odczyt (GET przez API KV). Wypisuje WYŁĄCZNIE te pola, nic więcej z odpowiedzi API.
#
#   psi-ostatni.sh
#
# Token API Cloudflare (uprawnienie Workers KV Storage: Read) i ID konta czytane tylko z plików:
#   CF_TOKEN_FILE   (domyślnie ~/.config/mixture/cf-kv-read.token)
#   CF_ACCOUNT_FILE (domyślnie ~/.config/mixture/cf-account-id)
# Token nie trafia do argumentów procesu (nagłówek idzie z deskryptora), skrypt go nie wypisuje.
# Kody wyjścia: 0 = odczyt udany (także „brak wpisu”), 1 = odmowa / błąd.
set -u
set -o pipefail

fail() {
  echo "psi-ostatni: ODMOWA: $*" >&2
  exit 1
}

here="$(cd "$(dirname "$0")" && pwd)"
toml="$here/../../wrangler.toml"
token_file="${CF_TOKEN_FILE:-$HOME/.config/mixture/cf-kv-read.token}"
account_file="${CF_ACCOUNT_FILE:-$HOME/.config/mixture/cf-account-id}"

command -v curl >/dev/null || fail "brak curl"
command -v jq >/dev/null || fail "brak jq"
[ -s "$token_file" ] || fail "brak pliku tokenu albo pusty: $token_file"
[ -s "$account_file" ] || fail "brak pliku ID konta albo pusty: $account_file"

account="$(tr -d '[:space:]' <"$account_file")"
[[ "$account" =~ ^[0-9a-f]{32}$ ]] || fail "ID konta w $account_file ma zły format (oczekiwano 32 znaków hex)"

# namespace_id bindingu CACHE z wrangler.toml (jedyne źródło prawdy w repo).
ns="$(awk '/^\[\[kv_namespaces\]\]/{b=0} /binding *= *"CACHE"/{b=1} b && /^id *=/{gsub(/[" ]/,"");sub(/^id=/,"");print;exit}' "$toml")"
[[ "$ns" =~ ^[0-9a-f]{32}$ ]] || fail "nie znalazłem namespace_id bindingu CACHE w wrangler.toml"

api="https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${ns}/values"

# GET jednego klucza. Wynik: treść wpisu na stdout; rc 0 = jest, rc 2 = brak (404), rc 1 = błąd.
kv_get() {
  local key="$1" out code
  out="$(mktemp)" || return 1
  # Nagłówek z tokenem z deskryptora (printf to builtin — token nie pojawia się w argv procesów).
  code="$(curl -sS --max-time 30 -o "$out" -w '%{http_code}' \
    -H @<(printf 'Authorization: Bearer %s\n' "$(tr -d '[:space:]' <"$token_file")") \
    "$api/$key" 2>/dev/null)" || {
    rm -f "$out"
    return 1
  }
  case "$code" in
    200) cat "$out"; rm -f "$out"; return 0 ;;
    404) rm -f "$out"; return 2 ;;
    *) rm -f "$out"; echo "HTTP $code" >&2; return 1 ;;
  esac
}

# Tylko pola z białej listy; typy sprawdzone (tekst ≤ 40 znaków z bezpiecznego alfabetu albo liczba).
safe='def s: if type=="number" then tostring elif type=="string" and test("^[A-Za-z0-9_:.+-]{1,40}$") then . else "?" end; def m: if . == null then "brak" else s end;'

show_err() {
  local body
  body="$(kv_get 'diag:psi:ostatni')"
  case $? in
    0)
      printf '%s' "$body" | jq -r "$safe"'
        "ostatni błąd PSI:",
        "  czas:       \(.czas | s)",
        "  czas_ms:    \(.czas_ms | m)",
        "  status:     \(.status | s)",
        "  reason:     \(.reason | s)",
        "  doba:       \(.doba | s)",
        "  błędy doby: \(.bledy_doby | s)"' 2>/dev/null || echo "ostatni błąd PSI: wpis nieczytelny"
      ;;
    2) echo "ostatni błąd PSI: brak wpisu (brak błędu w ostatnich 7 dniach albo przed wdrożeniem MIX-2198)" ;;
    *) fail "odczyt diag:psi:ostatni nieudany" ;;
  esac
}

show_ok() {
  local body
  body="$(kv_get 'diag:psi:ostatni_ok')"
  case $? in
    0) printf '%s' "$body" | jq -r "$safe"'"ostatni sukces PSI: \(.czas | s) (czas_ms: \(.czas_ms | m))"' 2>/dev/null \
      || echo "ostatni sukces PSI: wpis nieczytelny" ;;
    2) echo "ostatni sukces PSI: brak wpisu" ;;
    *) fail "odczyt diag:psi:ostatni_ok nieudany" ;;
  esac
}

show_err
show_ok
