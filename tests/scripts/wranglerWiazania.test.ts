// MIX-2441 (scalenie Z4 MIX-2410 z Z5 MIX-2411 / Z1 MIX-2424): wrangler.toml po scaleniu ma
// każde wiązanie z obu stron (D1 DB, R2 FILES, KV CACHE) i opis obu zmiennych audytu
// (AUDYT_HOSTY_WLASNE_DOD z MIX-2424, AUDIT_TURNSTILE_EXTRA_HOSTS z MIX-2410). Brak [vars]
// pilnuje osobno tests/audit/hostyWlasneDod.test.ts (MIX-2424 K4).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KORZEN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const toml = readFileSync(path.join(KORZEN, 'wrangler.toml'), 'utf8');

/** Pary sekcja:klucz=wartość z linii niebędących komentarzem (płaski parser, bez zależności). */
function pary(tekst: string): string[] {
  const out: string[] = [];
  let sekcja = '';
  for (const linia of tekst.split('\n')) {
    const w = linia.trim();
    if (w === '' || w.startsWith('#')) continue;
    const s = /^\[+\s*([^\]]+?)\s*\]+$/.exec(w);
    if (s) {
      sekcja = s[1];
      continue;
    }
    const kv = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(w);
    if (kv) out.push(`${sekcja}:${kv[1]}=${kv[2].trim()}`);
  }
  return out;
}

describe('wrangler.toml po scaleniu Z4 + Z5 (MIX-2441 K3)', () => {
  it('ma dokładnie wiązania obu stron: D1 DB, R2 FILES, KV CACHE (nazwy i identyfikatory)', () => {
    expect(pary(toml).sort()).toEqual(
      [
        ':name="mixturemarketing-stona"',
        ':compatibility_date="2026-02-05"',
        // MIX-2437 (Z3, A10) — flaga z drzewa integracji; MIX-2444: oba strażniki naraz
        ':compatibility_flags=["global_fetch_strictly_public"]',
        'd1_databases:binding="DB"',
        'd1_databases:database_name="mixture-db"',
        'd1_databases:database_id="8a11290b-b947-431a-996d-4bedd08ee988"',
        'r2_buckets:binding="FILES"',
        'r2_buckets:bucket_name="mixture-files"',
        'kv_namespaces:binding="CACHE"',
        'kv_namespaces:id="538d11bc6e2c4f31b43a8e16db8577d9"',
      ].sort(),
    );
  });

  it('opisuje obie zmienne audytu z panelu (A7 MIX-2424, A17 MIX-2410)', () => {
    expect(toml).toMatch(/^# - AUDYT_HOSTY_WLASNE_DOD \(MIX-2409, MIX-2424, A7\)/m);
    expect(toml).toMatch(/^# - AUDIT_TURNSTILE_EXTRA_HOSTS \(MIX-2410, A17\)/m);
  });
});
