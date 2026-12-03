#!/usr/bin/env node
/**
 * MIX-2554 r3: kopie raportów Lighthouse do repo bez danych Access.
 *   node scripts/measure-mix1817-clean.mjs <katalog-surowy> <katalog-repo> [lighthouse-1.json ...]
 * Czyta <katalog-surowy>/<plik> (poza repo), zapisuje oczyszczony <katalog-repo>/<plik>.
 * Bez listy plików: sam skan <katalog-repo>.
 * Na końcu skanuje cały <katalog-repo>; kod 1 (bez zapisu brakującego pliku), gdy coś zostało
 * albo plik surowy jest nieczytelny. Wypisuje tylko nazwy plików i wzorców, nigdy treść.
 */
import fs from 'node:fs';
import path from 'node:path';
import { oczyscLighthouse, skanujKatalog, znajdzSekrety } from './lib/pomiarySekrety.mjs';

const [surowy, repo, ...pliki] = process.argv.slice(2);
if (!surowy || !repo) {
  console.error('użycie: measure-mix1817-clean.mjs <katalog-surowy> <katalog-repo> [plik.json...]');
  process.exit(2);
}
let zle = 0;
fs.mkdirSync(repo, { recursive: true });
for (const f of pliki) {
  let lhr;
  if (path.basename(f) !== f || !f.endsWith('.json')) {
    zle++;
    console.error(`measure-mix1817-clean: ${f}: nazwa pliku spoza katalogu albo nie .json — pominięty`);
    continue;
  }
  try {
    lhr = JSON.parse(fs.readFileSync(path.join(surowy, f), 'utf8'));
  } catch {
    zle++;
    console.error(`measure-mix1817-clean: ${f}: brak/niepoprawny JSON — pominięty`);
    continue;
  }
  const tekst = JSON.stringify(oczyscLighthouse(lhr), null, 1);
  const reszta = znajdzSekrety(tekst);
  if (reszta.length) {
    zle++;
    console.error(`measure-mix1817-clean: ${f}: po czyszczeniu nadal ${reszta.join(',')} — nie zapisano`);
    continue;
  }
  fs.writeFileSync(path.join(repo, f), tekst + '\n');
  console.log(`measure-mix1817-clean: ${f}: zapisano oczyszczony`);
}
for (const t of skanujKatalog(repo)) {
  zle++;
  console.error(`measure-mix1817-clean: SKAN: ${t.plik}: ${t.wzorce.join(',')}`);
}
process.exit(zle ? 1 : 0);
