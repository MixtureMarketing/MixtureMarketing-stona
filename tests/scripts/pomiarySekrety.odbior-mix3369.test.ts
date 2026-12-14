// MIX-3369: testy odbioru strażnika pomiarySekrety (K1 ciasteczko w kodowaniach, K2 sekret Access, K3 fail-closed).
// Napisy-sekrety składane w biegu testu (gitleaks).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { skanujKatalog, znajdzSekrety } from '../../scripts/lib/pomiarySekrety.mjs';

const root = path.resolve(__dirname, '../..');
const POMIARY = path.join(root, 'tests', '__pomiary__');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mix3369-'));
const CIASTKO = ['CF', 'Authorization'].join('_');
const HEX64 = 'ab12'.repeat(16);
const BS = String.fromCharCode(92);
const KLIENT = ['Cf', 'Access', 'Client', 'Secret'];

describe('K1: ciasteczko CF_Authorization w kodowaniach', () => {
  it('K1 zwykłe i każda wielkość liter: lista niepusta', () => {
    for (const c of [CIASTKO, CIASTKO.toUpperCase(), CIASTKO.toLowerCase()]) {
      expect(znajdzSekrety(`{"Cookie":"${c}=abc"}`).length).toBeGreaterThan(0);
    }
  });
  it('K1 ucieczka JSON (backslash-u005f), także wielkie litery hex i wielkość liter nazwy', () => {
    for (const u of ['u005f', 'u005F']) {
      const t = `{"Cookie":"CF${BS}${u}Authorization=abc"}`;
      expect(t.includes(BS)).toBe(true);
      expect(znajdzSekrety(t).length).toBeGreaterThan(0);
    }
    expect(znajdzSekrety(`{"Cookie":"cf${BS}u005fauthorization=abc"}`).length).toBeGreaterThan(0);
  });
  it('K1 URL i podwójne URL', () => {
    expect(znajdzSekrety('Cookie: CF%5FAuthorization=abc').length).toBeGreaterThan(0);
    expect(znajdzSekrety('Cookie: cf%5fauthorization=abc').length).toBeGreaterThan(0);
    expect(znajdzSekrety('Cookie: CF%255FAuthorization=abc').length).toBeGreaterThan(0);
  });
  it('K1 skanujKatalog: plik .json z zakodowaną formą = trafienie, czysty plik obok = brak', () => {
    const d = tmp();
    const zly = path.join(d, 'a.json');
    const dobry = path.join(d, 'b.json');
    fs.writeFileSync(zly, `{"Cookie":"CF${BS}u005fAuthorization=abc"}`);
    fs.writeFileSync(dobry, '{"Cookie":"sesja=abc","cf-cache-status":"HIT"}');
    const w = skanujKatalog(d);
    expect(w.map((x: { plik: string }) => x.plik)).toEqual([zly]);
    expect(w[0].wzorce.length).toBeGreaterThan(0);
  });
});

describe('K2: sekret Access', () => {
  it('K2 nagłówek client-secret: każda wielkość liter, separator - i _', () => {
    const n = KLIENT.join('-');
    for (const t of [
      n,
      n.toLowerCase(),
      n.toUpperCase(),
      KLIENT.join('_'),
      KLIENT.join('_').toUpperCase(),
    ]) {
      expect(znajdzSekrety(`${t}=${HEX64}`).length).toBeGreaterThan(0);
      expect(znajdzSekrety(`"${t}": "x"`).length).toBeGreaterThan(0);
    }
  });
  it('K2 nagłówek client-secret zakodowany (%2D, %252D, backslash-u002d)', () => {
    expect(znajdzSekrety(KLIENT.join('%2D') + ': x').length).toBeGreaterThan(0);
    expect(znajdzSekrety(KLIENT.join('%252D') + ': x').length).toBeGreaterThan(0);
    expect(znajdzSekrety(KLIENT.join(`${BS}u002d`) + ': x').length).toBeGreaterThan(0);
  });
  it('K2 sam 64-znakowy hex oddzielony znakami spoza alfanumerycznych', () => {
    expect(znajdzSekrety(`{"v":"${HEX64}"}`).length).toBeGreaterThan(0);
    expect(znajdzSekrety(`a\t${HEX64}\tb`).length).toBeGreaterThan(0);
    expect(znajdzSekrety(HEX64).length).toBeGreaterThan(0);
    expect(znajdzSekrety(`x=${HEX64.toUpperCase()};`).length).toBeGreaterThan(0);
  });
  it('K2 skanujKatalog: .jsonl i .tsv z hexem = trafienie, wynik bez trafionej treści', () => {
    const d = tmp();
    const j = path.join(d, 'a.jsonl');
    const t = path.join(d, 'b.tsv');
    fs.writeFileSync(j, `{"v":"${HEX64}"}\n`);
    fs.writeFileSync(t, `k\t${HEX64}\n`);
    const w = skanujKatalog(d);
    expect(w.map((x: { plik: string }) => x.plik)).toEqual([j, t]);
    for (const x of w) expect(x.wzorce.length).toBeGreaterThan(0);
    expect(JSON.stringify(w)).not.toContain(HEX64);
  });
  it('K2 bliźniaki: SHA 40, hex 63, hex w dłuższym tokenie, cf-cache-status = lista pusta', () => {
    expect(znajdzSekrety(`commit ${'ab12'.repeat(10)}`)).toEqual([]);
    expect(znajdzSekrety(`{"v":"${HEX64.slice(1)}"}`)).toEqual([]);
    expect(znajdzSekrety(`{"v":"AAAA${HEX64}Zz"}`)).toEqual([]);
    expect(znajdzSekrety('cf-cache-status: HIT')).toEqual([]);
  });
});

describe('K3: fail-closed w skanujKatalog', () => {
  it('K3 dowiązanie wiszące = trafienie dla tej ścieżki, bez rzucania', () => {
    const d = tmp();
    const l = path.join(d, 'wiszacy.json');
    fs.symlinkSync(path.join(d, 'nie-ma-takiego'), l);
    let w: { plik: string; wzorce: string[] }[] = [];
    expect(() => {
      w = skanujKatalog(d);
    }).not.toThrow();
    expect(w.map((x) => x.plik)).toEqual([l]);
    expect(w[0].wzorce.length).toBeGreaterThan(0);
  });
  it('K3 dowiązanie do zwykłego, czystego pliku w katalogu = trafienie (nie czytamy przez dowiązanie)', () => {
    const d = tmp();
    const cel = path.join(d, 'cel.json');
    const l = path.join(d, 'link.json');
    fs.writeFileSync(cel, '{"ok":1}');
    fs.symlinkSync(cel, l);
    const w = skanujKatalog(d);
    expect(w.map((x: { plik: string }) => x.plik)).toEqual([l]);
    expect(w[0].wzorce.length).toBeGreaterThan(0);
  });
  it('K3 dowiązanie do pliku z sekretem poza katalogiem = trafienie, bez treści w wyniku', () => {
    const d = tmp();
    const poza = tmp();
    const cel = path.join(poza, 'sekret.txt');
    fs.writeFileSync(cel, `${CIASTKO}=${HEX64}`);
    const l = path.join(d, 'link.json');
    fs.symlinkSync(cel, l);
    const w = skanujKatalog(d);
    expect(w.map((x: { plik: string }) => x.plik)).toEqual([l]);
    expect(w[0].wzorce.length).toBeGreaterThan(0);
    expect(JSON.stringify(w)).not.toContain(HEX64);
  });
  it('K3 plik nieczytelny (chmod 000) = trafienie; tylko gdy nie root', () => {
    if (process.getuid?.() === 0) return;
    const d = tmp();
    const p = path.join(d, 'zamkniety.json');
    fs.writeFileSync(p, '{}');
    fs.chmodSync(p, 0);
    let w: { plik: string; wzorce: string[] }[] = [];
    expect(() => {
      w = skanujKatalog(d);
    }).not.toThrow();
    fs.chmodSync(p, 0o600);
    expect(w.map((x) => x.plik)).toEqual([p]);
    expect(w[0].wzorce.length).toBeGreaterThan(0);
  });
  it('K3 skan prawdziwego tests/__pomiary__ nadal 0 trafień', () => {
    expect(skanujKatalog(POMIARY)).toEqual([]);
  });
});
