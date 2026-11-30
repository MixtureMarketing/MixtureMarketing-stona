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

// Host celu po normalizacji: małe litery (punycode z parsera URL) albo literał IPv6 w [].
const TARGET_HOST_RE = /^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*|\[[0-9a-f:.]+\])$/;

/**
 * A12 (MIX-2411): host celu do limitu na host — liczony z TEGO SAMEGO adresu kanonicznego co
 * klucz cache (wielkość liter, kropka końcowa, port domyślny, ścieżka, parametry nie dają
 * osobnego licznika). Allowlista kształtu; wszystko inne (w tym > 253 znaki) = null, a
 * wołający odmawia (fail-closed). `www.firma.pl` i `firma.pl` to dwa hosty, jak w cache.
 */
export function auditTargetHost(url: string): string | null {
  let u: URL;
  try {
    u = new URL(canonicalAuditUrl(url));
  } catch {
    return null;
  }
  const h = u.hostname;
  return h.length <= 253 && TARGET_HOST_RE.test(h) ? h : null;
}

export async function auditCacheKey(normalizedUrl: string): Promise<string> {
  return `${AUDIT_CACHE_PREFIX}${await sha256Hex(canonicalAuditUrl(normalizedUrl))}`;
}
