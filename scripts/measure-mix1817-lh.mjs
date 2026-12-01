#!/usr/bin/env node
/**
 * MIX-2554 (K2): zestawienie Lighthouse (JSON) — wynik, TBT, LCP na bieg + mediana, hosty żądań.
 *   node scripts/measure-mix1817-lh.mjs lighthouse-1.json lighthouse-2.json lighthouse-3.json
 * Wypisuje TSV; kod 1, gdy któryś plik nie ma wyniku wydajności (błąd biegu Lighthouse).
 */
import fs from 'node:fs';
import path from 'node:path';

const files = process.argv.slice(2);
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const rows = [];
let bad = 0;
console.log(['plik', 'wynik', 'tbt_ms', 'lcp_ms', 'fcp_ms', 'cls', 'js_kb', 'hosty', 'blad'].join('\t'));
for (const f of files) {
  let lhr;
  try {
    lhr = JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    bad++;
    console.log([path.basename(f), '', '', '', '', '', '', '', `brak/niepoprawny JSON: ${e.message}`].join('\t'));
    continue;
  }
  const a = lhr.audits || {};
  const score = lhr.categories?.performance?.score;
  const reqs = a['network-requests']?.details?.items || [];
  const hosts = [...new Set(reqs.map((r) => { try { return new URL(r.url).host; } catch { return '?'; } }))];
  const jsKb = reqs
    .filter((r) => r.resourceType === 'Script')
    .reduce((s, r) => s + (r.transferSize || 0), 0) / 1024;
  const row = {
    f: path.basename(f),
    score: score == null ? null : Math.round(score * 100),
    tbt: Math.round(a['total-blocking-time']?.numericValue ?? NaN),
    lcp: Math.round(a['largest-contentful-paint']?.numericValue ?? NaN),
    fcp: Math.round(a['first-contentful-paint']?.numericValue ?? NaN),
    cls: Number((a['cumulative-layout-shift']?.numericValue ?? NaN).toFixed(3)),
    js: Math.round(jsKb),
    hosts: hosts.join(','),
    err: lhr.runtimeError?.code || '',
    final: lhr.finalDisplayedUrl || lhr.finalUrl || '',
  };
  if (row.score == null) bad++;
  rows.push(row);
  console.log([row.f, row.score, row.tbt, row.lcp, row.fcp, row.cls, row.js, row.hosts, row.err || row.final].join('\t'));
}
const ok = rows.filter((r) => r.score != null);
if (ok.length)
  console.log(
    ['MEDIANA', median(ok.map((r) => r.score)), median(ok.map((r) => r.tbt)), median(ok.map((r) => r.lcp)), median(ok.map((r) => r.fcp)), median(ok.map((r) => r.cls)), median(ok.map((r) => r.js)), '', `n=${ok.length}`].join('\t'),
  );
process.exit(bad ? 1 : 0);
