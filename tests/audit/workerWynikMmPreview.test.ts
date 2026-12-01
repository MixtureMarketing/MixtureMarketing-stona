// MIX-2462: Worker dobowego pomiaru w dwóch wersjach. Produkcja (sekcja główna) pisze do KV
// produkcji Pages (id jak w wrangler.toml w korzeniu), Preview ([env.preview]) do KV, które
// czyta Pages Preview (8b88…, zmierzone z API Pages 30.11). Dokładna lista par jak w
// tests/scripts/wranglerWiazania.test.ts: każde dodane albo zmienione pole = czerwony test.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KORZEN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const czytaj = (rel: string) => readFileSync(path.join(KORZEN, rel), 'utf8');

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

const KV_PREVIEW = '8b8828976145454da481b77fdf035c2c';
const worker = pary(czytaj('workers/wynik-mm/wrangler.toml'));
const pole = (klucz: string) =>
  worker.find((p) => p.startsWith(`${klucz}=`))?.slice(klucz.length + 1);
const idProdukcjiPages = pary(czytaj('wrangler.toml'))
  .find((p) => p.startsWith('kv_namespaces:id='))
  ?.slice('kv_namespaces:id='.length);

describe('workers/wynik-mm/wrangler.toml: produkcja i Preview (MIX-2462 K1)', () => {
  it('ma dokładnie te pola (produkcja bez zmian, Preview jawnie)', () => {
    expect([...worker].sort()).toEqual(
      [
        ':name="mixture-wynik-mm"',
        ':main="index.ts"',
        ':compatibility_date="2026-02-05"',
        ':workers_dev=false',
        'triggers:crons=["17 3 * * *"]',
        'kv_namespaces:binding="CACHE"',
        'kv_namespaces:id="538d11bc6e2c4f31b43a8e16db8577d9"',
        'env.preview:name="mixture-wynik-mm-preview"',
        'env.preview:workers_dev=false',
        'env.preview.triggers:crons=["17 3 * * *"]',
        'env.preview.kv_namespaces:binding="CACHE"',
        `env.preview.kv_namespaces:id="${KV_PREVIEW}"`,
      ].sort(),
    );
  });

  it('KV produkcji Workera = KV produkcji Pages (wrangler.toml w korzeniu)', () => {
    expect(idProdukcjiPages).toMatch(/^"[0-9a-f]{32}"$/);
    expect(pole('kv_namespaces:id')).toBe(idProdukcjiPages);
  });

  it('KV Preview = przestrzeń Pages Preview i różna od produkcji', () => {
    expect(pole('env.preview.kv_namespaces:id')).toBe(`"${KV_PREVIEW}"`);
    expect(pole('env.preview.kv_namespaces:id')).not.toBe(pole('kv_namespaces:id'));
    expect(pole('env.preview.kv_namespaces:binding')).toBe('"CACHE"');
  });

  it('nazwy Workerów różne, cron ten sam, workers_dev wyłączone w obu', () => {
    expect(pole(':name')).not.toBe(pole('env.preview:name'));
    expect(pole('env.preview.triggers:crons')).toBe(pole('triggers:crons'));
    expect(pole(':workers_dev')).toBe('false');
    expect(pole('env.preview:workers_dev')).toBe('false');
  });
});
