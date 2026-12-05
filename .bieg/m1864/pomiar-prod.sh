#!/usr/bin/env bash
# MIX-1864 r3: zrzuty /wycena/ na produkcji, 1366 i 390 px, bez wysyłki (prod-safe), bez danych Access.
set -u
OUT=.bieg/m1864
env -u CF_ACCESS_CLIENT_ID -u CF_ACCESS_CLIENT_SECRET node "$OUT/e2e-zrzuty.mjs" https://mixturemarketing.pl \
  --only=funnels --funnels='^wycena$' --concurrency=1 --out="$OUT/prod"
