// MIX-2437 K3 (SPEC-MIX-1315 Z3, A10): wrangler.toml ma flagę global_fetch_strictly_public.
// Usunięcie flagi (albo zmiana na global_fetch_private_origin) = test czerwony.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const KORZEN = path.resolve(__dirname, '../..');

/** Wartości `compatibility_flags = [...]` z wierszy niekomentowanych (poziom główny pliku). */
function flagi(toml: string): string[] {
  const out: string[] = [];
  for (const raw of toml.split('\n')) {
    const w = raw.trim();
    if (w.startsWith('[')) break; // dalej sekcje bindingów, flagi są tylko na poziomie głównym
    const m = /^compatibility_flags\s*=\s*\[([^\]]*)\]/.exec(w);
    if (m) for (const f of m[1].matchAll(/"([^"]+)"/g)) out.push(f[1]);
  }
  return out;
}

describe('wrangler.toml: global_fetch_strictly_public (MIX-2437 K3)', () => {
  const toml = readFileSync(path.join(KORZEN, 'wrangler.toml'), 'utf8');

  it('flaga jest włączona, bez flagi odwrotnej', () => {
    const f = flagi(toml);
    expect(f).toContain('global_fetch_strictly_public');
    expect(f).not.toContain('global_fetch_private_origin');
  });

  it('negatyw parsera: flaga w komentarzu albo w sekcji bindingu nie liczy się', () => {
    expect(flagi('# compatibility_flags = ["global_fetch_strictly_public"]\n')).toEqual([]);
    expect(
      flagi('[[kv_namespaces]]\ncompatibility_flags = ["global_fetch_strictly_public"]\n'),
    ).toEqual([]);
    expect(flagi('compatibility_flags = ["nodejs_compat"]\n')).toEqual(['nodejs_compat']);
  });
});
