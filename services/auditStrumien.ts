/**
 * MIX-2449 (Z7, spec MIX-1315 E2): strumień postępu `run_audit` (NDJSON) po stronie przeglądarki
 * i błąd odpowiedzi audytu. Osobny plik, żeby auditService.ts mieścił się w limicie długości.
 */
import type { AuditOgolny } from './auditService';

/** Błąd odpowiedzi serwera audytu: status HTTP + komunikat z pola `message`. */
export class AuditError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AuditError';
  }
}

/**
 * MIX-2449 (Z7, E2): linia kroku ze strumienia postępu `run_audit` (NDJSON). Kroki przychodzą w
 * kolejności ukończenia; `elapsed_ms` = czas od wejścia żądania na serwer.
 */
export type KrokAudytuId = 'pre_psi' | 'html' | 'psi' | 'maps' | 'score';
export interface KrokAudytu {
  step: KrokAudytuId;
  status: 'ok' | 'error' | 'skipped';
  elapsed_ms: number;
}

const KROKI_AUDYTU: readonly string[] = ['pre_psi', 'html', 'psi', 'maps', 'score'];
const STATUSY_KROKU: readonly string[] = ['ok', 'error', 'skipped'];

/** Ciało sukcesu run_audit (JSON albo linia końcowa strumienia) → wynik ogólny dla UI. */
export function wynikZCiala(json: {
  data?: unknown;
  notice?: unknown;
  audit_id?: unknown;
}): AuditOgolny {
  const out: AuditOgolny = { ...(json.data as AuditOgolny) };
  if (typeof json.notice === 'string') out.notice = json.notice;
  if (typeof json.audit_id === 'string') out.audit_id = json.audit_id;
  return out;
}

/**
 * Czyta strumień postępu NDJSON: każdą linię kroku podaje `onKrok` w chwili nadejścia, linia
 * `result` = wynik ogólny, linia `error` = AuditError(code, message). Strumień urwany bez linii
 * końcowej = AuditError(0) — UI nie zgaduje wyniku.
 */
export async function czytajStrumienAudytu(
  body: ReadableStream<Uint8Array>,
  onKrok: (k: KrokAudytu) => void,
): Promise<AuditOgolny> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let bufor = '';
  const linia = (tekst: string): AuditOgolny | null => {
    if (!tekst.trim()) return null;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(tekst) as Record<string, unknown>;
    } catch {
      return null; // linia uszkodzona — pomijamy, rozstrzyga linia końcowa
    }
    if (o.type === 'step') {
      if (
        typeof o.step === 'string' &&
        KROKI_AUDYTU.includes(o.step) &&
        typeof o.status === 'string' &&
        STATUSY_KROKU.includes(o.status) &&
        typeof o.elapsed_ms === 'number'
      ) {
        onKrok({
          step: o.step as KrokAudytuId,
          status: o.status as KrokAudytu['status'],
          elapsed_ms: o.elapsed_ms,
        });
      }
      return null;
    }
    if (o.type === 'result') return wynikZCiala(o);
    if (o.type === 'error') {
      throw new AuditError(
        typeof o.code === 'number' ? o.code : 500,
        typeof o.message === 'string' ? o.message : '',
      );
    }
    return null;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) bufor += dec.decode(value, { stream: true });
      if (done) bufor += dec.decode();
      let nl: number;
      while ((nl = bufor.indexOf('\n')) >= 0) {
        const wynik = linia(bufor.slice(0, nl));
        bufor = bufor.slice(nl + 1);
        if (wynik) return wynik;
      }
      if (done) {
        const wynik = linia(bufor);
        if (wynik) return wynik;
        throw new AuditError(0, '');
      }
    }
  } finally {
    reader.releaseLock();
  }
}
