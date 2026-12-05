#!/usr/bin/env bash
# MIX-2843: pomiar paska ceny na Preview (alias dev), 1366 i 390 px, dwa tempa przejścia:
# szybko (tempo automatu z MIX-1864, --tempo=0) i wolno (3 s namysłu w każdym kroku).
# Prawdziwy Turnstile i wysyłka testowa jak MIX-1864 (--wyslij-testowo, X-MM-Turnstile-Test: 1).
# Zapis: .bieg/m2843/preview-{szybko,wolno}/pasek-<vp>.json (czasy i statusy zapytań
# public-preview/public-quote, próbki stanu paska co 100 ms, najdłuższe „Liczę…”). Bez treści odpowiedzi.
# Uruchamia lider (dane Access tylko na serwerze), z katalogu repo: bash .bieg/m2843/pomiar.sh
set -u
set +x
OUT=.bieg/m2843
KONF="${LSYS_KONF:-$HOME/.config/lsys}"
wczytaj() { [ -r "$1" ] && tr -d '\r\n' < "$1" || true; }
CF_ACCESS_CLIENT_ID="$(wczytaj "$KONF/cf-access-preview-id")"
CF_ACCESS_CLIENT_SECRET="$(wczytaj "$KONF/cf-access-preview-secret")"
export CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET
if [ -z "$CF_ACCESS_CLIENT_ID" ] || [ -z "$CF_ACCESS_CLIENT_SECRET" ]; then echo "ODMOWA: brak danych Access"; exit 2; fi
rc=0
for tryb in szybko:0 wolno:3000; do
  nazwa=${tryb%%:*}; ms=${tryb##*:}
  echo "== preview $nazwa (tempo $ms ms) $(date +%H:%M:%S)"
  node "$OUT/e2e-pasek.mjs" https://dev.mixturemarketing-stona.pages.dev \
    --only=funnels --funnels='^wycena$' --concurrency=1 --wyslij-testowo --tempo="$ms" \
    --out="$OUT/preview-$nazwa" || rc=$?
done
unset CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET
mkdir -p /dane/mixture/karta-tmp/p7/m2843-slady
mv "$OUT"/preview-*/trace-*.json /dane/mixture/karta-tmp/p7/m2843-slady/ 2>/dev/null || true
echo "== skan danych Access w wynikach"
if grep -r -l -i -E 'CF_Authorization|cf-access-|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}' "$OUT"/preview-* --include='*.json' --include='*.md'; then
  echo "SKAN: TRAFIENIE"; exit 4
fi
echo "SKAN: 0 trafien"
echo "== najdłuższe Liczę… (ms): pasek | kolumna; limit po poprawce 10000 (+100 próbka)"
for f in "$OUT"/preview-*/pasek-*.json; do
  node -e 'const j=require(process.argv[1]);const n=j.api.filter(a=>a.zd==="start"&&/public-preview/.test(a.sc)).length;const s=j.api.filter(a=>a.zd==="odp"&&/public-preview/.test(a.sc)).map(a=>a.t+"ms:"+a.status).join(" ");console.log(process.argv[1], j.licze.pasek.maxMs, "|", j.licze.kolumna.maxMs, "| preview start", n, "| odp", s||"-")' "$PWD/$f"
done
exit $rc
