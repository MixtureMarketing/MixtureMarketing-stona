// MIX-2554 r3: zapisane pomiary (tests/__pomiary__/) bez danych Cloudflare Access.
// Strażnik: skan repo = 0 trafień; kontrola dodatnia: podłożony JWT / ciasteczko / nagłówek = czerwono.
// Napisy-sekrety składane w biegu testu, żeby sam plik testu nie wyglądał jak wyciek (gitleaks).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
import {
  ZASTAPIENIE,
  oczyscLighthouse,
  skanujKatalog,
  znajdzSekrety,
} from '../../scripts/lib/pomiarySekrety.mjs';

const root = path.resolve(__dirname, '../..');
const POMIARY = path.join(root, 'tests', '__pomiary__');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const JWT = [
  b64({ alg: 'RS256', kid: 'x' }),
  b64({ aud: ['a'], email: 'x@example.invalid' }),
  'c2lnbmF0dXJlLXRlc3Rvd2E',
].join('.');
const CIASTKO = ['CF', 'Authorization'].join('_');
const NAGLOWEK = ['Cf', 'Access', 'Jwt', 'Assertion'].join('-');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mix2554-r3-'));

describe('strażnik: pliki w tests/__pomiary__ bez danych Access', () => {
  it('skan katalogu pomiarów: 0 trafień', () => {
    expect(fs.existsSync(POMIARY)).toBe(true);
    expect(skanujKatalog(POMIARY)).toEqual([]);
  });
});

describe('znajdzSekrety', () => {
  it('kontrola dodatnia: JWT, ciasteczko Access, nagłówek cf-access-*', () => {
    expect(znajdzSekrety(`x ${JWT} y`)).toEqual(['JWT']);
    expect(znajdzSekrety(`${CIASTKO.toLowerCase()}=abc`)).toEqual(['CF_Authorization']);
    expect(znajdzSekrety(`"${NAGLOWEK}": "1"`)).toEqual(['cf-access-']);
    expect(znajdzSekrety(`{"Cookie":"${CIASTKO}=${JWT}"}`)).toEqual(['CF_Authorization', 'JWT']);
  });
  it('bliźniaki dozwolone: zwykły base64, eyJ bez kropek, dwie części', () => {
    expect(znajdzSekrety('eyJhbGciOiJSUzI1NiJ9 bez kropek')).toEqual([]);
    expect(znajdzSekrety(JWT.split('.').slice(0, 2).join('.') + '.')).toEqual([]);
    expect(znajdzSekrety('cf-cache-status: HIT; Authorization: brak')).toEqual([]);
  });
});

describe('skanujKatalog: kontrola dodatnia na podłożonym pliku', () => {
  it('JWT w zagnieżdżonym pliku = trafienie z nazwą pliku i wzorca, bez treści', () => {
    const d = tmp();
    fs.mkdirSync(path.join(d, 'e2e', 'shots'), { recursive: true });
    fs.writeFileSync(path.join(d, 'czysty.tsv'), 'plik\twynik\n');
    fs.writeFileSync(path.join(d, 'e2e', 'shots', 'x.json'), JSON.stringify({ t: JWT }));
    const r = skanujKatalog(d);
    expect(r).toEqual([{ plik: path.join(d, 'e2e', 'shots', 'x.json'), wzorce: ['JWT'] }]);
    expect(JSON.stringify(r)).not.toContain(JWT);
  });
  it('pusty / czysty katalog = 0 trafień', () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, 'a.json'), '{"score":1}');
    expect(skanujKatalog(d)).toEqual([]);
  });
});

const lhrBrudny = () => ({
  lighthouseVersion: '13.6.0',
  categories: { performance: { score: 1 } },
  audits: {
    'total-blocking-time': { numericValue: 10 },
    'network-requests': {
      details: {
        items: [{ url: 'https://dev.example/', resourceType: 'Script', transferSize: 1000 }],
      },
    },
  },
  configSettings: { formFactor: 'mobile', extraHeaders: { Cookie: `${CIASTKO}=${JWT}` } },
  artifacts: { x: [{ requestHeaders: [{ name: NAGLOWEK, value: JWT }] }], log: `cookie ${JWT}` },
  [NAGLOWEK]: 'klucz-sekretu',
});

describe('oczyscLighthouse', () => {
  it('usuwa nagłówki/ciasteczka i napisy-sekrety, zostawia liczby K2', () => {
    const c = oczyscLighthouse(lhrBrudny());
    expect(znajdzSekrety(JSON.stringify(c))).toEqual([]);
    expect(c.configSettings).toEqual({ formFactor: 'mobile' });
    expect(c.artifacts).toEqual({ x: [{}], log: ZASTAPIENIE });
    expect(c.categories.performance.score).toBe(1);
    expect(c.audits['total-blocking-time'].numericValue).toBe(10);
    expect(c.audits['network-requests'].details.items[0].transferSize).toBe(1000);
  });
});

const cli = (...a: string[]) =>
  spawnSync(process.execPath, [path.join(root, 'scripts', 'measure-mix1817-clean.mjs'), ...a], {
    encoding: 'utf8',
  });

describe('CLI measure-mix1817-clean.mjs', () => {
  it('brudny surowy → oczyszczona kopia w repo, rc 0, wyjście bez sekretu', () => {
    const s = tmp();
    const r = tmp();
    fs.writeFileSync(path.join(s, 'lighthouse-1.json'), JSON.stringify(lhrBrudny()));
    const p = cli(s, r, 'lighthouse-1.json');
    expect(p.status).toBe(0);
    const zapis = fs.readFileSync(path.join(r, 'lighthouse-1.json'), 'utf8');
    expect(znajdzSekrety(zapis)).toEqual([]);
    expect(JSON.parse(zapis).categories.performance.score).toBe(1);
    expect(p.stdout + p.stderr).not.toContain(JWT);
  });
  it('podłożony JWT w innym pliku katalogu repo → rc 1 (skan końcowy)', () => {
    const s = tmp();
    const r = tmp();
    fs.mkdirSync(path.join(r, 'e2e'));
    fs.writeFileSync(path.join(r, 'e2e', 'trace.json'), JSON.stringify({ c: `${CIASTKO}=${JWT}` }));
    const p = cli(s, r);
    expect(p.status).toBe(1);
    expect(p.stderr).toContain('SKAN');
    expect(p.stdout + p.stderr).not.toContain(JWT);
  });
  it('sam skan czystego katalogu → rc 0', () => {
    expect(cli(tmp(), tmp()).status).toBe(0);
  });
  it('brak pliku surowego / nazwa ze ścieżką / nie .json → rc 1, nic nie zapisane', () => {
    const d = tmp();
    const s = path.join(d, 'surowe');
    const r = path.join(d, 'repo', 'mix');
    fs.mkdirSync(s);
    fs.mkdirSync(r, { recursive: true });
    // poprawny raport leży piętro wyżej niż katalog surowy: nazwa z „../” nie może go wziąć
    fs.writeFileSync(path.join(d, 'lighthouse-1.json'), JSON.stringify(lhrBrudny()));
    fs.writeFileSync(path.join(s, 'lighthouse-1.txt'), JSON.stringify(lhrBrudny()));
    expect(cli(s, r, 'lighthouse-9.json').status).toBe(1);
    expect(cli(s, r, '../lighthouse-1.json').status).toBe(1);
    expect(cli(s, r, 'lighthouse-1.txt').status).toBe(1);
    expect(fs.readdirSync(r)).toEqual([]);
    expect(fs.readdirSync(path.join(d, 'repo'))).toEqual(['mix']);
  });
  it('brak argumentów albo tylko jeden → rc 2', () => {
    expect(cli().status).toBe(2);
    expect(cli(tmp()).status).toBe(2);
  });
});

describe('measure-mix1817.sh: Lighthouse zapisuje surowy JSON poza repo', () => {
  const sh = fs.readFileSync(path.join(root, 'scripts', 'measure-mix1817.sh'), 'utf8');
  it('--output-path wskazuje $SUROWE, nie $OUT', () => {
    expect(sh).toMatch(/--output-path="\$SUROWE\/lighthouse-\$i\.json"/);
    expect(sh).not.toMatch(/--output-path="\$OUT/);
  });
  it('domyślny $SUROWE poza repo, czyszczenie i skan końcowy wywołane', () => {
    expect(sh).toMatch(/SUROWE="\$\{MIX1817_SUROWE:-\/dane\//);
    expect(sh).toMatch(/measure-mix1817-clean\.mjs "\$SUROWE" "\$OUT" lighthouse-1\.json/);
    expect(sh).toMatch(/measure-mix1817-clean\.mjs "\$SUROWE" "\$OUT" \|\| exit 4/);
  });
  it('odmowa, gdy katalog surowy leży w repo (exit 2)', () => {
    expect(sh).toMatch(
      /"\$\(pwd -P\)\/"\*\) echo "measure-mix1817: ODMOWA: katalog surowy Lighthouse w repo" >&2; exit 2 ;;/,
    );
    expect(sh).toMatch(/chmod 700 "\$SUROWE" \|\| exit 2/);
  });
});
