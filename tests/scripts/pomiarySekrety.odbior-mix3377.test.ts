// MIX-3377: testy odbioru strażnika pomiarySekrety (K1 FIFO, K2 archiwa i nie-UTF-8, K3 ciasteczka, K4 realne pomiary).
// Napisy-sekrety składane w biegu testu (gitleaks); testy nie wypisują treści.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { describe, it, expect } from 'vitest';
import * as straznik from '../../scripts/lib/pomiarySekrety.mjs';

const { skanujKatalog, znajdzSekrety } = straznik;

const root = path.resolve(__dirname, '../..');
const POMIARY = path.join(root, 'tests', '__pomiary__');
const MODUL = pathToFileURL(path.join(root, 'scripts', 'lib', 'pomiarySekrety.mjs')).href;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mix3377-'));
const BS = String.fromCharCode(92);
const SESJA = ['CF', 'AppSession'].join('_');
const BINDING = ['CF', 'Binding'].join('_');

const maMkfifo = (() => {
  try {
    const d = tmp();
    execFileSync('mkfifo', [path.join(d, 'p')]);
    return true;
  } catch {
    return false;
  }
})();

type Wpis = { plik: string; wzorce: string[] };

// Skan i odczyt FIFO w procesie potomnym: zablokowany openSync zawiesza pętlę zdarzeń.
const potomny = (kod: string) =>
  spawnSync(process.execPath, ['--input-type=module', '-e', kod], {
    timeout: 5000,
    encoding: 'utf8',
  });

describe('K1: FIFO i pliki specjalne = trafienie NIECZYTELNY, bez zawieszenia', () => {
  it.skipIf(!maMkfifo)('K1 skanujKatalog: FIFO = NIECZYTELNY, czysty plik obok = brak', () => {
    const d = tmp();
    const fifo = path.join(d, 'rura');
    fs.writeFileSync(path.join(d, 'czysty.json'), '{"a":1}');
    execFileSync('mkfifo', [fifo]);
    const kod = `import { skanujKatalog } from ${JSON.stringify(MODUL)};
console.log(JSON.stringify(skanujKatalog(${JSON.stringify(d)})));`;
    const r = potomny(kod);
    expect(r.error).toBeUndefined();
    expect(r.signal).toBeNull();
    expect(r.status).toBe(0);
    const w: Wpis[] = JSON.parse(r.stdout);
    expect(w.map((x) => x.plik)).toEqual([fifo]);
    expect(w[0].wzorce).toContain('NIECZYTELNY');
  });

  it.skipIf(!maMkfifo)('K1 czytajBezDowiazan(FIFO) rzuca zamiast wisieć', () => {
    const d = tmp();
    const fifo = path.join(d, 'rura');
    execFileSync('mkfifo', [fifo]);
    const kod = `import { czytajBezDowiazan } from ${JSON.stringify(MODUL)};
try { czytajBezDowiazan(${JSON.stringify(fifo)}); console.log('NIE_RZUCIL'); }
catch { console.log('RZUCIL'); }`;
    const r = potomny(kod);
    expect(r.error).toBeUndefined();
    expect(r.signal).toBeNull();
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('RZUCIL');
  });
});

describe('K2: archiwa i nie-UTF-8', () => {
  const zip = (tekst = 'plain ascii tail') =>
    Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(tekst, 'latin1')]);
  // PNG o prawdziwej budowie: sygnatura, chunki (długość, typ, dane, CRC) IHDR, IDAT, IEND.
  const chunk = (typ: string, dane: Buffer) => {
    const dl = Buffer.alloc(4);
    dl.writeUInt32BE(dane.length);
    return Buffer.concat([
      dl,
      Buffer.from(typ, 'latin1'),
      dane,
      Buffer.from([0xde, 0xad, 0xbe, 0xef]),
    ]);
  };
  const SYG_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const IHDR = chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]));
  const IEND = chunk('IEND', Buffer.alloc(0));
  const png = (srodek: Buffer = Buffer.alloc(0)) =>
    Buffer.concat([
      SYG_PNG,
      IHDR,
      chunk('IDAT', Buffer.concat([Buffer.from([0x78, 0x9c, 0xff, 0xfe, 0x80]), srodek])),
      IEND,
    ]);
  const skan = (pliki: Record<string, Buffer | string>) => {
    const d = tmp();
    for (const [n, c] of Object.entries(pliki)) fs.writeFileSync(path.join(d, n), c);
    return skanujKatalog(d) as Wpis[];
  };
  const wz = (w: Wpis[], nazwa: string) => w.find((x) => x.plik.endsWith(nazwa))?.wzorce ?? [];

  it('K2 DOZWOLONE_BINARNE: eksport z .png', () => {
    const lista = (
      straznik as { DOZWOLONE_BINARNE?: Map<string, unknown> | Record<string, unknown> }
    ).DOZWOLONE_BINARNE;
    expect(lista).toBeTruthy();
    const ma = lista instanceof Map ? lista.has('.png') : Object.keys(lista ?? {}).includes('.png');
    expect(ma).toBe(true);
  });

  it('K2 archiwa po rozszerzeniu i sygnaturze = ARCHIWUM', () => {
    const w = skan({
      'trace.zip': zip(),
      'dane.json.gz': zlib.gzipSync('{"a":1}'),
      'pomiar.json': zlib.gzipSync('{"a":1}'),
      'paczka.tar': 'sam tekst ascii bez sygnatury',
      'x.txt': zip('czysty ascii'),
      'zip.png': zip(),
    });
    for (const n of [
      'trace.zip',
      'dane.json.gz',
      'pomiar.json',
      'paczka.tar',
      'x.txt',
      'zip.png',
    ]) {
      expect(wz(w, n), n).toContain('ARCHIWUM');
    }
  });

  it('K2 nie-UTF-8 (UTF-16 z BOM, latin1, NUL) = NIE_UTF8', () => {
    const w = skan({
      'utf16.json': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"a":1}', 'utf16le')]),
      'latin1.md': Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]),
      'nul.json': Buffer.from([0x7b, 0x22, 0x61, 0x00, 0x22, 0x7d]),
      'udawany.png': Buffer.from([0x61, 0x62, 0xe9, 0xff, 0x80]),
    });
    for (const n of ['utf16.json', 'latin1.md', 'nul.json', 'udawany.png']) {
      expect(wz(w, n), n).toContain('NIE_UTF8');
    }
  });

  it('K2 lista dozwolona: prawdziwy PNG bez trafienia, ale skan treści nadal działa', () => {
    const w = skan({
      'zrzut.png': png(),
      'sekret.png': png(Buffer.from(`Cookie: ${SESJA}=abc`)),
      'czysty.json': '{"tekst":"ąęśź zażółć gęślą jaźń"}',
    });
    expect(wz(w, 'zrzut.png')).toEqual([]);
    expect(wz(w, 'czysty.json')).toEqual([]);
    expect(wz(w, 'sekret.png')).toContain('CF_AppSession');
    expect(wz(w, 'sekret.png')).not.toContain('NIE_UTF8');
    expect(w.length).toBe(1);
  });

  it('K2 lista dozwolona nie do obejścia: PNG z doklejonym zip/gzip, zTXt, bez IEND = trafienie', () => {
    const tajne = Buffer.from(`Cookie: ${SESJA}=abc`);
    const pliki: Record<string, Buffer> = {
      'doklejony-zip.png': Buffer.concat([png(), zip(), zlib.deflateRawSync(tajne)]),
      'doklejony-gz.png': Buffer.concat([png(), zlib.gzipSync(tajne)]),
      'ztxt.png': Buffer.concat([
        SYG_PNG,
        IHDR,
        chunk('zTXt', Buffer.concat([Buffer.from('k\0\0'), zlib.deflateSync(tajne)])),
        IEND,
      ]),
      'bez-iend.png': Buffer.concat([SYG_PNG, IHDR, zlib.gzipSync(tajne)]),
    };
    const w = skan(pliki);
    for (const n of Object.keys(pliki)) {
      expect(wz(w, n).length, n).toBeGreaterThan(0);
    }
  });
});

describe('K3: ciasteczka CF_AppSession i CF_Binding', () => {
  for (const [nazwa, wzorzec] of [
    ['CF_AppSession', SESJA],
    ['CF_Binding', BINDING],
  ] as const) {
    it(`K3 ${nazwa}: wielkość liter, separator, URL, podwójne URL, backslash-u`, () => {
      const [a, b] = wzorzec.split('_');
      const formy = [
        `Cookie: ${wzorzec}=abc`,
        `Cookie: ${wzorzec.toUpperCase()}=abc`,
        `Cookie: ${wzorzec.toLowerCase()}=abc`,
        `Cookie: ${a.toLowerCase()}-${b.toLowerCase()}=abc`,
        `Cookie: ${a}%5F${b}=abc`,
        `Cookie: ${a}%255F${b}=abc`,
        `{"Cookie":"${a}${BS}u005f${b}=abc"}`,
      ];
      for (const f of formy) expect(znajdzSekrety(f), f).toContain(nazwa);
    });
  }

  it('K3 bliźniaki bez trafienia', () => {
    for (const t of ['appSessionId=1', '{"binding":"x"}', 'session=abc', 'binding: "x"']) {
      expect(znajdzSekrety(t), t).toEqual([]);
    }
  });

  it('K3 skanujKatalog: plik .json z ciasteczkiem = trafienie, czysty obok = brak', () => {
    const d = tmp();
    const zly = path.join(d, 'a.json');
    fs.writeFileSync(zly, `{"Cookie":"${BINDING}=abc"}`);
    fs.writeFileSync(path.join(d, 'b.json'), '{"Cookie":"session=abc"}');
    const w = skanujKatalog(d) as Wpis[];
    expect(w.map((x) => x.plik)).toEqual([zly]);
    expect(w[0].wzorce).toEqual(['CF_Binding']);
  });
});

describe('K4: realne pomiary', () => {
  it('K4 skanujKatalog(tests/__pomiary__) = [] (PNG przechodzą przez allowlistę)', () => {
    expect(fs.existsSync(POMIARY)).toBe(true);
    expect(skanujKatalog(POMIARY)).toEqual([]);
  });
});
