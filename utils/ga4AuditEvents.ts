// MIX-2499 (Z12, spec MIX-1315): zdarzenia audytu na zywo; czesc GA4_EVENTS (utils/ga4Allowlist.ts).
// Bez adresu strony, e-maila, telefonu, nazwy firmy i zapytania: audit_start i audit_report_request
// bez parametrow, audit_result tylko przedzial wyniku.
import type { ParamSpec } from './ga4Allowlist';

/** Przedzial wyniku audytu (jak kolory E3a: <50, 50-89, >=90); bez wyniku liczbowego. */
export const AUDIT_SCORE_BUCKETS = ['0-49', '50-89', '90-100'] as const;
export type AuditScoreBucket = (typeof AUDIT_SCORE_BUCKETS)[number];

/** MIX-2502: skąd przyszedł start audytu; tylko wejście z deep-linka ma parametr. */
export const AUDIT_ENTRIES = ['deep_link'] as const;
export type AuditEntry = (typeof AUDIT_ENTRIES)[number];

export const AUDIT_EVENTS = {
  audit_start: { entry: { kind: 'enum', values: AUDIT_ENTRIES } },
  audit_result: { score_bucket: { kind: 'enum', values: AUDIT_SCORE_BUCKETS } },
  audit_report_request: {},
} as const satisfies Record<string, Record<string, ParamSpec>>;
