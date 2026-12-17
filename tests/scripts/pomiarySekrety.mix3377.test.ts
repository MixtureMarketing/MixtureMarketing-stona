// MIX-3377: testy uzupełniające strażnika pomiarySekrety (mutanty wykonawcy M9, M17 i weryfikatora W1, W3-W8).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { describe, it, expect } from 'vitest';
import { rodzajPliku, skanujKatalog, znajdzSekrety } from '../../scripts/lib/pomiarySekrety.mjs';

const root = path.resolve(__dirname, '../..');
const MODUL = pathToFileURL(path.join(root, 'scripts', 'lib', 'pomiarySekrety.mjs')).href;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mix3377u-'));
const chunk = (typ: string, dane: Buffer) => {
  const dl = Buffer.alloc(4);
  dl.writeUInt32BE(dane.length);
  return Buffer.concat([dl, Buffer.from(typ, 'latin1'), dane, Buffer.from([1, 2, 3, 4])]);
};
const SYG_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IHDR = chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]));
const IDAT = chunk('IDAT', Buffer.from([0x78, 0x9c, 0xff, 0x80, 0x00]));
const IEND = chunk('IEND', Buffer.alloc(0));
const PNG = Buffer.concat([SYG_PNG, IHDR, IDAT, IEND]);

describe('MIX-3377 uzupełnienie: rodzaj pliku', () => {
  it('tar rozpoznany po sygnaturze ustar na przesunięciu 257, bez rozszerzenia archiwum', () => {
    const tekst = Buffer.from(' '.repeat(257) + 'ustar' + ' '.repeat(40), 'ascii');
    expect(rodzajPliku('paczka.dat', tekst)).toEqual(['ARCHIWUM']);
    const naPoczatku = Buffer.from('ustar' + ' '.repeat(300), 'ascii');
    expect(rodzajPliku('notatka.txt', naPoczatku)).toEqual([]);
  });

  it('wielkość liter rozszerzenia bez znaczenia (TRACE.ZIP, ZRZUT.PNG)', () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, 'TRACE.ZIP'), 'tylko tekst ascii');
    fs.writeFileSync(path.join(d, 'ZRZUT.PNG'), PNG);
    const w = skanujKatalog(d);
    expect(w.map((x) => path.basename(x.plik))).toEqual(['TRACE.ZIP']);
    expect(w[0].wzorce).toEqual(['ARCHIWUM']);
  });

  it('sygnatury bzip2 i xz oraz rozszerzenie .br = tylko ARCHIWUM', () => {
    expect(rodzajPliku('a.dat', Buffer.from('BZh91AY&SY tekst', 'latin1'))).toEqual(['ARCHIWUM']);
    const xz = Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00, 0x00, 0x04]);
    expect(rodzajPliku('b.dat', xz)).toEqual(['ARCHIWUM']);
    expect(rodzajPliku('c.json.br', Buffer.from('tekst ascii'))).toEqual(['ARCHIWUM']);
  });

  it('lista dozwolona: sygnatura PNG cała (8 B) i tylko z rozszerzeniem .png', () => {
    expect(rodzajPliku('ok.png', PNG)).toEqual([]);
    const krotka = Buffer.from(PNG);
    krotka[6] = 0x00;
    expect(rodzajPliku('krotka.png', krotka)).toEqual(['NIE_UTF8']);
    expect(rodzajPliku('obraz.json', PNG)).toEqual(['NIE_UTF8']);
    expect(rodzajPliku('obraz', PNG)).toEqual(['NIE_UTF8']);
  });

  it('budowa PNG: pierwszy IHDR, IEND pusty i na końcu, tylko znane chunki', () => {
    expect(rodzajPliku('a.png', Buffer.concat([SYG_PNG, IDAT, IHDR, IEND]))).toEqual(['NIE_UTF8']);
    const iendZDanymi = chunk('IEND', Buffer.from('x'));
    expect(rodzajPliku('b.png', Buffer.concat([SYG_PNG, IHDR, IDAT, iendZDanymi]))).toEqual([
      'NIE_UTF8',
    ]);
    expect(rodzajPliku('c.png', Buffer.concat([PNG, Buffer.from([0])]))).toEqual(['NIE_UTF8']);
    const nieznany = chunk('abCd', Buffer.from('dane'));
    expect(rodzajPliku('d.png', Buffer.concat([SYG_PNG, IHDR, nieznany, IEND]))).toEqual([
      'NIE_UTF8',
    ]);
    expect(rodzajPliku('ucięty.png', Buffer.concat([SYG_PNG, IHDR, IDAT]))).toEqual(['NIE_UTF8']);
    const zaDlugi = Buffer.concat([SYG_PNG, IHDR, chunk('IDAT', Buffer.from([1, 2, 3]))]);
    zaDlugi.writeUInt32BE(1000, SYG_PNG.length + IHDR.length);
    expect(rodzajPliku('zadlugi.png', zaDlugi)).toEqual(['NIE_UTF8']);
    const tekst = chunk('tEXt', Buffer.from('Comment\0ok'));
    expect(rodzajPliku('e.png', Buffer.concat([SYG_PNG, IHDR, tekst, IDAT, IEND]))).toEqual([]);
  });

  it('budowa PNG: iTXt i iCCP (skompresowana treść) poza listą chunków (W17, W18)', () => {
    const ciastko = zlib.deflateSync(Buffer.from('Cookie: CF_AppSession=abc123def456'));
    expect(znajdzSekrety(ciastko.toString('latin1'))).toEqual([]);
    const naglowekITXt = Buffer.from([...Buffer.from('Comment'), 0, 1, 0, 0x70, 0x6c, 0, 0]);
    const iTXt = chunk('iTXt', Buffer.concat([naglowekITXt, ciastko]));
    expect(rodzajPliku('f.png', Buffer.concat([SYG_PNG, IHDR, iTXt, IDAT, IEND]))).toEqual([
      'NIE_UTF8',
    ]);
    const iCCP = chunk('iCCP', Buffer.concat([Buffer.from([0x49, 0x43, 0x43, 0, 0]), ciastko]));
    expect(rodzajPliku('g.png', Buffer.concat([SYG_PNG, IHDR, iCCP, IDAT, IEND]))).toEqual([
      'NIE_UTF8',
    ]);
  });
});

describe('MIX-3377 uzupełnienie: ciasteczka i urządzenia', () => {
  it('CFBinding i CFAppSession bez separatora', () => {
    expect(znajdzSekrety('Cookie: CFBinding=1')).toContain('CF_Binding');
    expect(znajdzSekrety('Cookie: CFAppSession=1')).toContain('CF_AppSession');
  });

  it('czytajBezDowiazan(/dev/zero) rzuca od razu (urządzenie znakowe)', () => {
    const kod = `import { czytajBezDowiazan } from ${JSON.stringify(MODUL)};
try { czytajBezDowiazan('/dev/zero'); console.log('NIE_RZUCIL'); }
catch { console.log('RZUCIL'); }`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', kod], {
      timeout: 5000,
      encoding: 'utf8',
    });
    expect(r.error).toBeUndefined();
    expect(r.signal).toBeNull();
    expect(r.stdout.trim()).toBe('RZUCIL');
  });
});
