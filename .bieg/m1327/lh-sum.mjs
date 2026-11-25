#!/usr/bin/env node
// MIX-1327: mediana wyniku Lighthouse (performance, mobile) strony głównej: baza (integracja) vs gałąź z ceną.
//   node .bieg/m1327/lh-sum.mjs <katalog-bazy> <katalog-on>
// Pliki *.json z Lighthouse. Kod 0 = mediana gałęzi ≥ mediana bazy − 2 pkt, 1 = gorzej, 2 = brak danych.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const load = (d) =>
  readdirSync(d)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(d, f), 'utf8')))
    .map((j) => ({
      score: Math.round((j.categories?.performance?.score ?? NaN) * 100),
      lcp: j.audits?.['largest-contentful-paint']?.numericValue,
      cls: j.audits?.['cumulative-layout-shift']?.numericValue,
      tbt: j.audits?.['total-blocking-time']?.numericValue,
    }))
    .filter((r) => Number.isFinite(r.score));
const [a, b] = process.argv.slice(2);
const A = load(a);
const B = load(b);
if (!A.length || !B.length) {
  console.log(`LH brak danych: baza ${A.length}, on ${B.length}`);
  process.exit(2);
}
const sum = (R) => ({
  n: R.length,
  scores: R.map((r) => r.score),
  score: median(R.map((r) => r.score)),
  lcp: Math.round(median(R.map((r) => r.lcp))),
  cls: +median(R.map((r) => r.cls)).toFixed(4),
  tbt: Math.round(median(R.map((r) => r.tbt))),
});
const sa = sum(A);
const sb = sum(B);
const delta = sb.score - sa.score;
console.log(`LH mobile baza: ${JSON.stringify(sa)}`);
console.log(`LH mobile on:   ${JSON.stringify(sb)}`);
console.log(`LH różnica mediany: ${delta >= 0 ? '+' : ''}${delta} pkt (próg ≥ −2): ${delta >= -2 ? 'OK' : 'GORZEJ'}`);
process.exit(delta >= -2 ? 0 : 1);
