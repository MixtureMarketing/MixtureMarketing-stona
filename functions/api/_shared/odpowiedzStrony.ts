// MIX-2437 (SPEC-MIX-1315 Z3, forma ataku A10: ogromna albo wolna odpowiedź).
// Pobieranie strony audytowanej: tylko `text/html` (allowlista, fail-closed) i najwyżej
// SCRAPE_MAX_BYTES bajtów treści. Liczymy bajty faktycznie odebrane ze strumienia (po
// dekompresji), więc kłamiący Content-Length, gzip i chunked bez długości nic nie zmieniają.
// Przy limicie czytnik jest anulowany (dalsza treść nie jest pobierana). Sygnał (timeout
// kroku) przerywa też czytanie ciała, nie tylko oczekiwanie na nagłówki: odpowiedź kapiąca
// po 1 bajcie kończy się z tym samym limitem czasu co fetch.

/** 2 MB = 2 097 152 B. Dokładnie tyle przechodzi, o 1 B więcej = odmowa. */
export const SCRAPE_MAX_BYTES = 2 * 1024 * 1024;

/** Odmowa treści strony (zły typ albo za duża) — run_audit daje wtedy wynik częściowy. */
export class PageRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageRefusedError';
  }
}

/**
 * Allowlista typu: sam typ mediów (przed `;`, bez spacji, bez rozróżniania wielkości liter)
 * musi być dokładnie `text/html`. Brak nagłówka i każdy inny typ (także
 * `application/xhtml+xml`, `text/plain`, `text/htmlx`) = false.
 */
export function isHtmlContentType(raw: string | null): boolean {
  if (raw === null) return false;
  return raw.split(';', 1)[0].trim().toLowerCase() === 'text/html';
}

/**
 * Czyta ciało odpowiedzi do `max` bajtów. Więcej niż `max` = PageRefusedError, czytnik
 * anulowany. Abort sygnału w trakcie czytania = odrzucenie z powodem sygnału, czytnik
 * anulowany. Zwraca całą (≤ max) treść.
 */
export async function readCappedBody(
  res: Response,
  max: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const body = res.body;
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    if (!signal) return;
    onAbort = () => reject(signal.reason ?? new DOMException('aborted', 'AbortError'));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => {}); // obsłużone w race; bez tego nieobsłużone odrzucenie po sukcesie

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      total += value.byteLength;
      if (total > max) throw new PageRefusedError(`treść strony większa niż ${max} B`);
      chunks.push(value);
    }
  } catch (e) {
    reader.cancel().catch(() => {});
    throw e;
  } finally {
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }

  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}
