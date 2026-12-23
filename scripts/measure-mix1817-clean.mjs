#!/usr/bin/env node
/**
 * MIX-2554 r3: kopie raportów Lighthouse do repo bez danych Access.
 *   node scripts/measure-mix1817-clean.mjs <katalog-surowy> <katalog-repo> [lighthouse-1.json ...]
 * Czyta <katalog-surowy>/<plik> (poza repo), zapisuje oczyszczony <katalog-repo>/<plik>.
 * Bez listy plików: sam skan <katalog-repo>.
 * Na końcu skanuje cały <katalog-repo>; kod 1 (bez zapisu brakującego pliku), gdy coś zostało
 * albo plik surowy jest nieczytelny. Wypisuje tylko nazwy plików i wzorców, nigdy treść.
 * MIX-2761: każdy błąd = jedna linia `measure-mix1817-clean: <co>: <powód>` (kod błędu systemu, bez
 * stosu i bez komunikatu parsera); zapis nie idzie przez dowiązanie, a po błędzie jednego pliku
 * pozostałe są obsłużone i skan końcowy biegnie.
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
function blad(co, powod) {
  zle++;
  console.error(`measure-mix1817-clean: ${co}: ${powod}`.replace(/\p{Cc}/gu, '?'));
}

// Zapis tylko do zwykłego pliku o jednej nazwie: bez dowiązań (symbolicznych i twardych), bez
// blokowania na FIFO. Obcinanie dopiero po sprawdzeniu; nieudany zapis nie zostawia urwanego pliku.
function zapiszBezDowiazan(cel, tekst) {
  const { O_WRONLY, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(cel, O_WRONLY | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o666);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink > 1) {
      throw Object.assign(new Error('cel'), { code: 'NIE_ZWYKLY_PLIK' });
    }
    fs.ftruncateSync(fd, 0);
    try {
      fs.writeFileSync(fd, tekst);
    } catch (e) {
      fs.rmSync(cel, { force: true });
      throw e;
    }
  } finally {
    fs.closeSync(fd);
  }
}

try {
  fs.mkdirSync(repo, { recursive: true });
} catch (e) {
  blad(repo, `nie można utworzyć katalogu (${e.code})`);
  process.exit(1);
}
for (const f of pliki) {
  if (path.basename(f) !== f || !f.endsWith('.json')) {
    blad(f, 'nazwa pliku spoza katalogu albo nie .json — pominięty');
    continue;
  }
  let surowyTekst;
  try {
    surowyTekst = fs.readFileSync(path.join(surowy, f), 'utf8');
  } catch (e) {
    blad(f, `nie można odczytać pliku surowego (${e.code}) — pominięty`);
    continue;
  }
  let lhr;
  try {
    lhr = JSON.parse(surowyTekst);
  } catch {
    blad(f, 'brak/niepoprawny JSON — pominięty');
    continue;
  }
  if (!lhr || typeof lhr !== 'object' || Array.isArray(lhr)) {
    blad(f, 'JSON nie jest obiektem raportu — pominięty');
    continue;
  }
  const czysty = oczyscLighthouse(lhr);
  if (czysty === undefined) {
    blad(f, 'cały raport to wpis z danymi Access — nie zapisano');
    continue;
  }
  const tekst = JSON.stringify(czysty, null, 1);
  const reszta = znajdzSekrety(tekst);
  if (reszta.length) {
    blad(f, `po czyszczeniu nadal ${reszta.join(',')} — nie zapisano`);
    continue;
  }
  try {
    zapiszBezDowiazan(path.join(repo, f), tekst + '\n');
  } catch (e) {
    blad(f, `nie zapisano (${e.code})`);
    continue;
  }
  console.log(`measure-mix1817-clean: ${f}: zapisano oczyszczony`);
}
for (const t of skanujKatalog(repo)) {
  blad(`SKAN: ${t.plik}`, t.wzorce.join(','));
}
process.exit(zle ? 1 : 0);
