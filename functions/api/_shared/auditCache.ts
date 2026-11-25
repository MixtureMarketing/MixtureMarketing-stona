// Klucz pamięci (KV) wyniku audytu 360 — jedno źródło dla run_audit i innych czytelników
// (MIX-2194). Bez handlerów → nie tworzy trasy.
//
// v9 (MIX-2200): wyniki v8 miały zawsze „schema.org: NIE” i liczyły alt="" jako brak
// opisu (−5 pkt NO_ALTS). Nowy prefiks, żeby te błędne wyniki nie wracały z 24 h cache.
// v8 — pełny SHA-256 URL (v7 brał 40 znaków base64, różne adresy dzieliły wpis).
import { sha256Hex } from './security';

export const AUDIT_CACHE_PREFIX = 'v9_live_';

export async function auditCacheKey(normalizedUrl: string): Promise<string> {
  return `${AUDIT_CACHE_PREFIX}${await sha256Hex(normalizedUrl)}`;
}
