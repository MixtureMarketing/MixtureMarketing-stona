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

const pages = pary(czytaj('wrangler.toml'));
const polePages = (klucz: string) =>
  pages.find((p) => p.startsWith(`${klucz}=`))?.slice(klucz.length + 1);

describe('workers/wynik-mm/wrangler.toml: D1 i R2 dla retencji (MIX-2498 Z14)', () => {
  it('Worker główny: DB = mixture-db (8a11…), FILES = mixture-files, te same co Pages', () => {
    expect(pole('d1_databases:binding')).toBe('"DB"');
    expect(pole('d1_databases:database_id')).toBe('"8a11290b-b947-431a-996d-4bedd08ee988"');
    expect(pole('d1_databases:database_name')).toBe('"mixture-db"');
    expect(pole('r2_buckets:binding')).toBe('"FILES"');
    expect(pole('r2_buckets:bucket_name')).toBe('"mixture-files"');
    for (const k of [
      'd1_databases:binding',
      'd1_databases:database_id',
      'd1_databases:database_name',
      'r2_buckets:binding',
      'r2_buckets:bucket_name',
    ]) {
      expect(pole(k), k).toBe(polePages(k));
    }
  });

  it('(−) Preview nie ma D1 ani R2 (Worker Preview nie może kasować z produkcji)', () => {
    const preview = worker.filter((p) => p.startsWith('env.preview'));
    expect(preview.filter((p) => /d1|r2|database|bucket/i.test(p))).toEqual([]);
  });

  it('(−) AUDIT_RETENCJA_KASUJ tylko w komentarzu (wartość ustawia człowiek), bez [vars]', () => {
    const toml = czytaj('workers/wynik-mm/wrangler.toml');
    expect(toml).toContain('AUDIT_RETENCJA_KASUJ');
    expect(worker.join('\n')).not.toMatch(/AUDIT_RETENCJA_KASUJ|vars|"tak"/);
  });
});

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
        // MIX-2498 (Z14): retencja w cronie Workera głównego, D1 i R2 jak w Pages.
        'd1_databases:binding="DB"',
        'd1_databases:database_name="mixture-db"',
        'd1_databases:database_id="8a11290b-b947-431a-996d-4bedd08ee988"',
        'r2_buckets:binding="FILES"',
        'r2_buckets:bucket_name="mixture-files"',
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
