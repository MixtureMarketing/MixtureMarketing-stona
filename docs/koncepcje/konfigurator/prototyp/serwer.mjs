// Serwer ./dist tylko na 127.0.0.1, z kompresją brotli (jak na brzegu CDN).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const dist = new URL('./dist/', import.meta.url).pathname;
const TYPY = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.glb': 'model/gltf-binary',
};

export function serwuj(port = 0) {
  const licznik = { bajty: 0 };
  const serwer = createServer(async (zadanie, odpowiedz) => {
    try {
      const sciezka = normalize(new URL(zadanie.url, 'http://x').pathname);
      const tresc = brotliCompressSync(await readFile(join(dist, sciezka)));
      odpowiedz.writeHead(200, {
        'content-type': TYPY[extname(sciezka)] ?? 'application/octet-stream',
        'content-encoding': 'br',
        'content-length': tresc.length,
        'cache-control': 'no-store',
      });
      licznik.bajty += tresc.length;
      odpowiedz.end(tresc);
    } catch {
      odpowiedz.writeHead(404).end();
    }
  });
  return new Promise((ok) =>
    serwer.listen(port, '127.0.0.1', () =>
      ok({
        adres: `http://127.0.0.1:${serwer.address().port}/`,
        licznik,
        zamknij: () => serwer.close(),
      }),
    ),
  );
}
