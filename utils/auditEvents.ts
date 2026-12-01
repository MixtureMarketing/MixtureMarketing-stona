// MIX-2499 (Z12, spec MIX-1315): zdarzenia GA4 audytu na żywo. Idą tą samą drogą co MIX-1300
// (trackEvent -> sendGa4 -> allowlista GA4_EVENTS -> zaraz.track); bez drugiego ładowania gtag.
import { isAudytNaZywoEnabled } from '../config/flags';
import { CONSENT_STORAGE_KEY, checkStoredConsent, trackEvent } from './analytics';
import { AUDIT_SCORE_BUCKETS, type AuditEntry, type AuditScoreBucket } from './ga4AuditEvents';

export type AuditEventName = 'audit_start' | 'audit_result' | 'audit_report_request';

/** Przedział wyniku jak kolory E3a (AuditWynikOgolny.kolorWyniku: <50, 50-89, ≥90). */
export const scoreBucket = (score: unknown): AuditScoreBucket | undefined => {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) {
    return undefined;
  }
  if (score >= 90) return AUDIT_SCORE_BUCKETS[2];
  if (score >= 50) return AUDIT_SCORE_BUCKETS[1];
  return AUDIT_SCORE_BUCKETS[0];
};

/** Zgoda na analitykę zapisana przez baner (ten sam wpis i ta sama allowlista co CookieBanner). */
export const analyticsConsentGiven = (): boolean => {
  try {
    const stored = checkStoredConsent(window.localStorage.getItem(CONSENT_STORAGE_KEY));
    return stored.ok && stored.consent.analytics;
  } catch {
    return false;
  }
};

/**
 * Jedno wywołanie na zdarzenie w kreatorze. Nic nie idzie, gdy flaga audytu na żywo jest
 * wyłączona albo gość nie zgodził się na analitykę. Parametry przycina allowlista GA4_EVENTS.
 */
export const trackAuditEvent = (
  name: AuditEventName,
  params?: { score?: unknown; entry?: AuditEntry },
): void => {
  if (!isAudytNaZywoEnabled() || !analyticsConsentGiven()) return;
  if (name === 'audit_result') {
    trackEvent(name, { score_bucket: scoreBucket(params?.score) });
    return;
  }
  // MIX-2502 (U1): start z deep-linka liczony osobno (`entry: deep_link`); start z formularza E1
  // bez parametrów, jak w MIX-2499.
  if (name === 'audit_start' && params?.entry === 'deep_link') {
    trackEvent(name, { entry: 'deep_link' });
    return;
  }
  trackEvent(name);
};
