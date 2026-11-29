// Klucz pamięci (KV) wyniku audytu 360 — jedno źródło dla run_audit i innych czytelników
// (MIX-2194). Bez handlerów → nie tworzy trasy.
//
// v9 (MIX-2200): wyniki v8 miały zawsze „schema.org: NIE” i liczyły alt="" jako brak
// opisu (−5 pkt NO_ALTS). Nowy prefiks, żeby te błędne wyniki nie wracały z 24 h cache.
// v8 — pełny SHA-256 URL (v7 brał 40 znaków base64, różne adresy dzieliły wpis).
// MIX-2409 (A13): klucz liczony z adresu kanonicznego, więc warianty tego samego adresu
// (wielkość liter hosta, kropka końcowa, port domyślny, końcowy „/”, fragment, parametry
// zapytania) dają jeden wpis i nie omijają cache. Adres już kanoniczny (np.
// `https://firma.pl/`) ma ten sam klucz co przed zmianą — prefiks bez zmiany.
import { sha256Hex } from './security';

export const AUDIT_CACHE_PREFIX = 'v9_live_';

/**
 * Adres kanoniczny audytu (A13): host małymi literami bez kropki końcowej, bez portu
 * domyślnego (robi to parser URL), bez fragmentu i parametrów zapytania (badamy stronę, nie
 * kampanię), bez końcowego „/” poza korzeniem. Ścieżka zachowuje wielkość liter (serwery ją
 * rozróżniają). Napis, którego nie da się sparsować, wraca bez zmian (bramka i tak go odrzuci).
 */
export function canonicalAuditUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  u.hash = '';
  u.search = '';
  if (u.hostname.endsWith('.')) u.hostname = u.hostname.slice(0, -1);
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  }
  return u.toString();
}

export async function auditCacheKey(normalizedUrl: string): Promise<string> {
  return `${AUDIT_CACHE_PREFIX}${await sha256Hex(canonicalAuditUrl(normalizedUrl))}`;
}
