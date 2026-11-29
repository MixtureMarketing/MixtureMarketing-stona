#!/usr/bin/env bash
# MIX-2198: test skryptu psi-ostatni.sh z atrapą curl (bez sieci, bez prawdziwego tokenu).
#   bash scripts/diag/psi-ostatni.test.sh   → rc 0 = wszystkie przypadki przeszły
set -u
here="$(cd "$(dirname "$0")" && pwd)"
script="$here/psi-ostatni.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pass=0
failc=0
ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { failc=$((failc + 1)); echo "FAIL $1"; }

TOKEN='cfTESTtoken_2198_SEKRET'
printf '%s\n' "$TOKEN" >"$work/token"
printf '%s\n' '0123456789abcdef0123456789abcdef' >"$work/account"
mkdir -p "$work/bin"

# Atrapa curl: odpowiedzi z plików $work/resp/<klucz>.{code,body}; zapisuje argv i nagłówki.
cat >"$work/bin/curl" <<'STUB'
#!/usr/bin/env bash
out=""; url=""; hdr=""
printf '%s\n' "$@" >>"$STUB_DIR/argv"
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w|--max-time) shift 2 ;;
    -H) hdr="$2"; shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
case "$hdr" in @*) cat "${hdr#@}" >>"$STUB_DIR/headers" ;; *) printf '%s\n' "$hdr" >>"$STUB_DIR/headers" ;; esac
printf '%s\n' "$url" >>"$STUB_DIR/urls"
key="${url##*/values/}"
f="$STUB_DIR/resp/$key"
if [ -f "$f.code" ]; then
  cat "$f.body" >"$out" 2>/dev/null || : >"$out"
  cat "$f.code"
else
  printf '{"errors":[]}' >"$out"; printf 404
fi
STUB
chmod +x "$work/bin/curl"
export STUB_DIR="$work"

setresp() { mkdir -p "$work/resp"; printf '%s' "$3" >"$work/resp/$1.body"; printf '%s' "$2" >"$work/resp/$1.code"; }
reset() { rm -rf "$work/resp" "$work/argv" "$work/headers" "$work/urls"; }
runit() {
  PATH="$work/bin:$PATH" CF_TOKEN_FILE="$work/token" CF_ACCOUNT_FILE="$work/account" \
    bash "$script" >"$work/out" 2>"$work/err"
  echo $? >"$work/rc"
}

# 1. Pełny wpis + dodatkowe pola (url, key) → tylko pola z białej listy.
reset
setresp 'diag:psi:ostatni' 200 '{"czas":"2026-11-25T18:00:00.000Z","czas_ms":110000,"status":429,"reason":"RATE_LIMIT_EXCEEDED","doba":"2026-11-25","bledy_doby":3,"url":"https://tajna-strona.pl","key":"AIzaSyZLY"}'
setresp 'diag:psi:ostatni_ok' 200 '{"czas":"2026-11-25T17:00:00.000Z","czas_ms":4321}'
runit
[ "$(cat "$work/rc")" = 0 ] && ok "rc 0 przy pełnym wpisie" || bad "rc $(cat "$work/rc") przy pełnym wpisie"
grep -q 'status:     429' "$work/out" && grep -q 'reason:     RATE_LIMIT_EXCEEDED' "$work/out" \
  && grep -q 'błędy doby: 3' "$work/out" && grep -q 'ostatni sukces PSI: 2026-11-25T17:00:00.000Z' "$work/out" \
  && ok "pola wpisu wypisane" || bad "brak pól wpisu: $(cat "$work/out")"
if grep -q -e 'tajna-strona' -e 'AIza' "$work/out" "$work/err"; then bad "wypisane pole spoza listy"; else ok "pola spoza listy niewypisane"; fi
[ "$(wc -l <"$work/out")" = 8 ] && ok "dokładnie 8 linii wyjścia" || bad "linii: $(wc -l <"$work/out")"
# MIX-2396: czas_ms z obu kluczy.
grep -qx '  czas_ms:    110000' "$work/out" && ok "czas_ms błędu wypisany (diag:psi:ostatni)" || bad "brak czas_ms błędu: $(cat "$work/out")"
grep -qx 'ostatni sukces PSI: 2026-11-25T17:00:00.000Z (czas_ms: 4321)' "$work/out" \
  && ok "czas_ms sukcesu wypisany (diag:psi:ostatni_ok)" || bad "brak czas_ms sukcesu: $(cat "$work/out")"

# 2. Token: w nagłówku Authorization, nigdy w argv curl ani na wyjściu.
grep -qx "Authorization: Bearer $TOKEN" "$work/headers" && ok "token w nagłówku z deskryptora" || bad "brak nagłówka z tokenem"
if grep -q "$TOKEN" "$work/argv" "$work/out" "$work/err"; then bad "token w argv/wyjściu"; else ok "token poza argv i wyjściem"; fi
grep -q '/accounts/0123456789abcdef0123456789abcdef/storage/kv/namespaces/538d11bc6e2c4f31b43a8e16db8577d9/values/diag:psi:ostatni$' "$work/urls" \
  && ok "URL API KV z kontem i namespace CACHE" || bad "zły URL: $(cat "$work/urls")"

# 3. Wartości z sekwencjami sterującymi / długim tekstem → „?”.
reset
setresp 'diag:psi:ostatni' 200 "{\"czas\":\"x\\u001b[31mZLE\",\"status\":\"timeout\",\"reason\":\"$(printf 'A%.0s' $(seq 1 60))\",\"doba\":\"2026-11-25\",\"bledy_doby\":1}"
runit
grep -q 'czas:       ?' "$work/out" && grep -q 'reason:     ?' "$work/out" && grep -q 'status:     timeout' "$work/out" \
  && ok "niebezpieczne wartości → ?" || bad "wartości: $(cat -v "$work/out")"

# 4. Brak wpisów (404) → rc 0 i komunikat „brak wpisu”.
reset
runit
[ "$(cat "$work/rc")" = 0 ] && grep -q 'ostatni błąd PSI: brak wpisu' "$work/out" && grep -q 'ostatni sukces PSI: brak wpisu' "$work/out" \
  && ok "404 → brak wpisu, rc 0" || bad "404: rc $(cat "$work/rc") $(cat "$work/out")"

# 5. Błąd API (403) → rc 1, bez treści odpowiedzi.
reset
setresp 'diag:psi:ostatni' 403 '{"errors":[{"message":"Authentication error SEKRETNA_TRESC"}]}'
runit
[ "$(cat "$work/rc")" = 1 ] && ! grep -q SEKRETNA_TRESC "$work/out" "$work/err" && ok "403 API → rc 1 bez treści" || bad "403: rc $(cat "$work/rc")"

# 6. Brak pliku tokenu / pusty → odmowa przed jakimkolwiek żądaniem.
reset
: >"$work/token-pusty"
PATH="$work/bin:$PATH" CF_TOKEN_FILE="$work/token-pusty" CF_ACCOUNT_FILE="$work/account" bash "$script" >"$work/out" 2>"$work/err"
rc=$?
[ "$rc" = 1 ] && [ ! -f "$work/urls" ] && grep -q 'ODMOWA' "$work/err" && ok "pusty token → rc 1, 0 żądań" || bad "pusty token: rc $rc"

# 7. Zły format ID konta → odmowa.
reset
printf 'nie-hex\n' >"$work/account-zle"
PATH="$work/bin:$PATH" CF_TOKEN_FILE="$work/token" CF_ACCOUNT_FILE="$work/account-zle" bash "$script" >"$work/out" 2>"$work/err"
rc=$?
[ "$rc" = 1 ] && [ ! -f "$work/urls" ] && ok "złe ID konta → rc 1, 0 żądań" || bad "złe ID konta: rc $rc"

# 8. MIX-2396: wpisy sprzed MIX-2386 (bez czas_ms) → „brak”; czas_ms z adresem/kluczem → „?”, nic nie wycieka.
reset
setresp 'diag:psi:ostatni' 200 '{"czas":"2026-11-25T18:00:00.000Z","status":429,"reason":"R","doba":"2026-11-25","bledy_doby":1}'
setresp 'diag:psi:ostatni_ok' 200 '{"czas":"2026-11-25T17:00:00.000Z"}'
runit
[ "$(cat "$work/rc")" = 0 ] && grep -qx '  czas_ms:    brak' "$work/out" \
  && grep -qx 'ostatni sukces PSI: 2026-11-25T17:00:00.000Z (czas_ms: brak)' "$work/out" \
  && ok "brak czas_ms → „brak”, rc 0" || bad "brak czas_ms: rc $(cat "$work/rc") $(cat "$work/out")"
reset
setresp 'diag:psi:ostatni' 200 '{"czas":"2026-11-25T18:00:00.000Z","czas_ms":"https://tajna-strona.pl?key=AIzaSyZLY","status":429,"reason":"R","doba":"2026-11-25","bledy_doby":1}'
setresp 'diag:psi:ostatni_ok' 200 '{"czas":"2026-11-25T17:00:00.000Z","czas_ms":{"url":"https://tajna-strona.pl"}}'
runit
grep -qx '  czas_ms:    ?' "$work/out" && grep -qx 'ostatni sukces PSI: 2026-11-25T17:00:00.000Z (czas_ms: ?)' "$work/out" \
  && ! grep -q -e 'tajna-strona' -e 'AIza' "$work/out" "$work/err" \
  && ok "czas_ms nie-liczba → ?, bez adresu i klucza" || bad "czas_ms nie-liczba: $(cat "$work/out")"

echo "psi-ostatni.test: $pass ok, $failc fail"
[ "$failc" = 0 ]
