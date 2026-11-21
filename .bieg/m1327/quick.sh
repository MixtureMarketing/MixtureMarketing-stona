#!/usr/bin/env bash
# MIX-1327: szybki bieg testów karty (przed pełną kontrolą).
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
echo "HEAD=$(git rev-parse --short HEAD 2>/dev/null)"
npm ci --legacy-peer-deps --no-audit --no-fund > /dev/null 2>&1; echo "npm-ci rc=$?"
npx vitest run tests/seo/heroPrice.test.tsx tests/seo/homeSeo.test.tsx tests/scripts/ciWorkflow.test.ts 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -aE "Test Files|Tests |FAIL|×|Expected|Received|AssertionError|Error:|^\s+[-+] " | cut -c1-600 | head -60
npx tsc --noEmit -p tsconfig.json 2>&1 | grep 'error TS' | head; echo "tsc done"
npx eslint config components/sections/Hero.tsx scripts/check-hero-price.mjs scripts/lib/heroPriceSanity.mjs tests/seo/heroPrice.test.tsx tests/scripts/ciWorkflow.test.ts; echo "eslint rc=$?"
