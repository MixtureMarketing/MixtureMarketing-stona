/**
 * Cloudflare Pages Function: audit/capture-lead
 * Path: /api/audit/capture-lead  (multipart/form-data)
 *
 * Zapis leada z audytu 360 (source='audit') do D1 + wysyłka raportu PDF
 * DO UŻYTKOWNIKA (Resend, załącznik) + powiadomienie do agencji.
 * Przebudowane 2026-07-17: wcześniej bramka obiecywała „Raport PDF jest
 * gotowy", a maila dostawała wyłącznie agencja — użytkownik oddawał e-mail
 * za nieistniejący produkt. PDF generuje frontend (services/auditPdfService).
 *
 * Zabezpieczenia (2026-10-24): endpoint wysyła maila z załącznikiem na adres podany
 * w żądaniu, więc bez bramek był otwartym przekaźnikiem poczty z domeny firmy.
 * Kolejność: honeypot → walidacja (email, url http/https, PDF: typ + rozmiar) →
 * Turnstile → limit per IP → limit per adres odbiorcy → zapis + maile (escapowane).
 * MIX-1324: Turnstile + limit IP (/64 dla IPv6) + dzienny budżet ze wspólnej bramki
 * (_shared/publicGate); błąd licznika (też brak KV) = odmowa 503 zamiast przepuszczenia.
 *
 * MIX-2447 (Z2, P1 = C, P2 = 90 dni, P4 = A): bramka szczegółów audytu na żywo. Pole `audit_id`
 * (z `run_audit`) jest opcjonalne; gdy jest: kształt sprawdzany razem z e-mailem (400), a wpis
 * w KV dopiero PO Turnstile i limitach i PRZED zapisem — nieznany/wygasły = 404 bez szczegółów
 * i bez zapisu leada. Po zapisie odpowiedź niesie pełny wynik (`data`). Adres strony leada
 * pochodzi wtedy z wyniku policzonego przez serwer (KV), nie z formularza. Dalej: opcjonalny
 * telefon (kształt + limit 40 znaków), zgoda marketingowa tylko przy `marketing_consent=1`
 * (domyślnie brak; przy zgodzie czas i SHA-256 treści z lib/audit/zgodaMarketingowa.ts) oraz
 * znacznik retencji adresu strony (zapis + 90 dni) w D1 (migracja 0011).
 */

import { safeHttpUrl, sha256Hex } from '../_shared/security';
import { auditLeadTeamEmail, auditReportEmail, type EmailMessage } from '../_shared/emailMessages';
import { denialResponse, envInt, gateCaptcha, gateLimits, strictBump } from '../_shared/publicGate';
import { hmacSecret } from '../_shared/gateCounter';
import { zglosLeadWTle, type LinearEnv } from '../_linear';
import { markTestMode, turnstileMode } from '../_shared/turnstileMode';
import { sprawdzTekst } from '../_shared/limity';
import { czytajSkrotAudytu } from './_skrotAudytu';
import { audytNaZywoWlaczony, czytajSzczegoly, poprawnyIdAudytu } from './_szczegolyAudytu';
import { TRESC_ZGODY_MARKETINGOWEJ } from '../../../lib/audit/zgodaMarketingowa';

interface Env extends LinearEnv {
  DB: D1Database;
  FILES?: R2Bucket;
  CACHE?: KVNamespace;
  RESEND_API_KEY?: string;
  NOTIFY_EMAIL?: string;
  TURNSTILE_SECRET?: string;
  AUDIT_LEAD_DAILY_BUDGET?: string;
  /** MIX-2447 (R2): '1' = bramka szczegółów Z2 (audit_id, telefon, zgoda); brak = przepływ sprzed Z2. */
  AUDIT_NA_ZYWO?: string;
  /** MIX-2500 (Z10): sól skrótu IP (≥ 32 znaki); brak = 503 przed Turnstile, zapisem i mailem. */
  AUDIT_IP_SALT?: string;
}

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const IP_LIMIT_PER_HOUR = 5;
const LEADS_PER_DAY = 50;
const RECIPIENT_LIMIT_PER_DAY = 3;
const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
/** P2 (MIX-2447): adres strony leada z audytu trzymamy 90 dni od zapisu. */
export const RETENCJA_ADRESU_DNI = 90;
/** Telefon (opcjonalny): allowlista znaków, 6–15 cyfr (E.164), całość ≤ 40 znaków (LIMITY_POL.phone). */
const TELEFON_RE = /^\+?[0-9 ()-]+$/;
const TELEFON_MAX = 40;

/** Telefon po przycięciu albo null (puste pole); `false` = zły kształt (400). */
export function telefonZFormularza(v: FormDataEntryValue | null): string | null | false {
  if (v === null) return null;
  if (typeof v !== 'string') return false;
  const t = v.trim();
  if (t === '') return null;
  if (t.length > TELEFON_MAX || !TELEFON_RE.test(t)) return false;
  const cyfry = t.replace(/\D/g, '').length;
  return cyfry >= 6 && cyfry <= 15 ? t : false;
}

/** Zgoda marketingowa: WYŁĄCZNIE dokładne „1”. Brak pola, puste albo cokolwiek innego = brak zgody. */
export const zgodaZFormularza = (v: FormDataEntryValue | null): boolean => v === '1';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// Base64 z ArrayBuffer bez spreada (spread na dużej tablicy przepełnia stos).
function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Plik zaczyna się sygnaturą PDF ("%PDF-"). */
function isPdf(buf: ArrayBuffer): boolean {
  const head = new Uint8Array(buf, 0, Math.min(5, buf.byteLength));
  return String.fromCharCode(...head) === '%PDF-';
}

async function sendEmail(env: Env, to: string, message: EmailMessage, pdfB64?: string) {
  if (!env.RESEND_API_KEY) return;
  const body: Record<string, unknown> = {
    from: 'Mixture Marketing <info@mixturemarketing.pl>',
    to: [to],
    ...message,
  };
  if (pdfB64) {
    body.attachments = [{ filename: 'audyt_mixture.pdf', content: pdfB64 }];
  }
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error('audit email failed:', e);
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  // MIX-2500 (Z10): bez soli skrótu IP odmowa przed czymkolwiek; linia logu bez IP.
  if (hmacSecret(env.AUDIT_IP_SALT) === null) {
    console.error('[gate:audit-lead] odmowa 503: brak soli skrótu IP');
    return json({ status: 'error', message: 'Usługa chwilowo niedostępna. Spróbuj później.' }, 503);
  }
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ status: 'error', message: 'Oczekiwano multipart/form-data' }, 400);
  }

  // Honeypot — niewidoczne pole wypełniane tylko przez boty.
  if (formData.get('website_verify')) {
    return json({ status: 'error', message: 'Spam detected' }, 403);
  }

  // Limity długości pól tekstowych przed jakąkolwiek pracą (mail, captcha, zapis): 400 po polsku.
  // R2 (MIX-2447): flaga AUDIT_NA_ZYWO wyłączona = pola Z2 (audit_id, phone, marketing_consent)
  // pomijane, przepływ i zapis jak przed Z2 (działa też bez migracji 0011).
  const naZywo = audytNaZywoWlaczony(env);
  const polaTekstowe = ['email', 'url', 'companyName', 'score', 'captcha_token'];
  if (naZywo) polaTekstowe.push('audit_id');
  for (const pole of polaTekstowe) {
    const wartosc = formData.get(pole);
    const blad = typeof wartosc === 'string' ? sprawdzTekst(wartosc, pole) : null;
    if (blad) return json({ status: 'error', message: blad }, 400);
  }

  const email = String(formData.get('email') ?? '').trim();
  const url = safeHttpUrl(formData.get('url'));
  const companyName = String(formData.get('companyName') ?? '').trim();
  const scoreRaw = formData.get('score') as string | null;
  const scoreNum = scoreRaw !== null ? Number(scoreRaw) : NaN;
  const score = Number.isFinite(scoreNum) ? Math.max(0, Math.min(100, scoreNum)) : undefined;
  // Sprawdzenie kształtu zamiast `instanceof File` (klasa File bywa z innego kontekstu).
  const pdfField = formData.get('pdf') as unknown;
  const pdf =
    pdfField && typeof pdfField === 'object' && 'arrayBuffer' in pdfField && 'size' in pdfField
      ? (pdfField as Blob)
      : null;

  if (email.length > 254 || !EMAIL_RE.test(email) || !url) {
    return json({ status: 'error', message: 'Poprawny e-mail i adres strony są wymagane' }, 400);
  }
  if (pdf && pdf.size > MAX_PDF_BYTES) {
    return json({ status: 'error', message: 'Plik raportu jest za duży' }, 413);
  }
  const telefon = naZywo ? telefonZFormularza(formData.get('phone')) : null;
  if (telefon === false) {
    return json({ status: 'error', message: 'Niepoprawny numer telefonu' }, 400);
  }
  const zgoda = naZywo && zgodaZFormularza(formData.get('marketing_consent'));
  // Identyfikator audytu (opcjonalny): pusty = stary przepływ bez szczegółów; obecny musi mieć
  // dokładny kształt z run_audit (allowlista), inaczej 400 przed Turnstile.
  const auditIdPole = naZywo ? formData.get('audit_id') : null;
  let auditId: string | null = null;
  if (auditIdPole !== null && auditIdPole !== '') {
    if (!poprawnyIdAudytu(auditIdPole)) {
      return json({ status: 'error', message: 'Niepoprawny identyfikator audytu' }, 400);
    }
    auditId = auditIdPole;
  }

  const captcha = await gateCaptcha(
    'audit-lead',
    request,
    String(formData.get('captcha_token') ?? ''),
    env.TURNSTILE_SECRET,
  );
  if (!captcha.ok) return denialResponse(captcha);

  const limits = await gateLimits(env.CACHE, request, {
    name: 'audit-lead',
    ipLimit: IP_LIMIT_PER_HOUR,
    ipWindowSec: 3600,
    ipSalt: env.AUDIT_IP_SALT,
    dailyBudget: envInt(env.AUDIT_LEAD_DAILY_BUDGET, LEADS_PER_DAY),
  });
  if (!limits.ok) return denialResponse(limits);

  // Limit per adres odbiorcy (klucz = SHA-256 adresu, bez trzymania e-maila); też fail-closed.
  try {
    const toKey = await sha256Hex(email.toLowerCase());
    if (!(await strictBump(env.CACHE!, `audit:lead:to:${toKey}`, RECIPIENT_LIMIT_PER_DAY, 86400))) {
      return json({ status: 'error', message: 'Zbyt wiele zgłoszeń. Spróbuj później.' }, 429);
    }
  } catch (e) {
    console.error(`[gate:audit-lead] odmowa 503: licznik odbiorcy: ${(e as Error).message}`);
    return json({ status: 'error', message: 'Usługa chwilowo niedostępna. Spróbuj później.' }, 503);
  }

  // MIX-2447: szczegóły audytu PO Turnstile i limitach, PRZED zapisem leada. Nieznany albo
  // wygasły identyfikator (KV 24 h) = 404 bez szczegółów i bez zapisu (bez D1, R2, maili, Lineara).
  let szczegoly: Awaited<ReturnType<typeof czytajSzczegoly>> = null;
  if (auditId !== null) {
    szczegoly = await czytajSzczegoly(env.CACHE, auditId);
    if (!szczegoly) {
      return json(
        {
          status: 'error',
          reason: 'audit_id',
          message: 'Wynik audytu wygasł albo nie istnieje. Sprawdź stronę jeszcze raz.',
        },
        404,
      );
    }
  }
  const szczegolyOdp = szczegoly ? { data: szczegoly } : {};

  // MIX-1934: tryb testowy Turnstile (alias Preview dev; inne hosty odrzuca gateCaptcha 503):
  // lead NIE trafia do CRM (bez R2, D1, Lineara i maili), odpowiedź jak zwykle + nagłówek.
  // MIX-2447: szczegóły audytu wracają także tu (Preview pokazuje E3b), zapisu dalej brak.
  if (turnstileMode(env.TURNSTILE_SECRET, request.url).kind === 'test')
    return markTestMode(json({ status: 'success', id: crypto.randomUUID(), ...szczegolyOdp }));

  // Adres strony leada: przy audycie z identyfikatorem ten zmierzony przez serwer (KV), nie
  // z formularza; uszkodzony adres we wpisie = adres z formularza (już sprawdzony wyżej).
  const adres = (szczegoly && safeHttpUrl(szczegoly.client.url)) || url;

  let pdfB64: string | undefined;
  let r2Key: string | null = null;
  if (pdf) {
    const buf = await pdf.arrayBuffer();
    if (!isPdf(buf)) {
      return json({ status: 'error', message: 'Niepoprawny plik raportu' }, 400);
    }
    pdfB64 = toBase64(buf);
    // Kopia do R2 — best-effort, brak pliku nie blokuje leada/maila.
    if (env.FILES) {
      r2Key = `audit/${Date.now()}_${crypto.randomUUID()}.pdf`;
      try {
        await env.FILES.put(r2Key, buf, { httpMetadata: { contentType: 'application/pdf' } });
      } catch (e) {
        console.error('R2 put failed:', e);
        r2Key = null;
      }
    }
  }

  // MIX-2194: skrót wyniku audytu dla Lineara wyłącznie z wyniku policzonego przez serwer
  // (KV, klucz jak w run_audit, adres znormalizowany tak samo). Pola formularza (score, nazwa)
  // nie wchodzą do skrótu. Brak/awaria/wynik częściowy = null, lead zapisuje się jak dotąd.
  const audyt = await czytajSkrotAudytu(env.CACHE, adres);

  const id = crypto.randomUUID();
  const teraz = Date.now();
  // P4: zgoda tylko przy zaznaczonym polu; wtedy czas i skrót DOKŁADNIE tej treści, którą widzi
  // użytkownik (jedna stała dla frontu i serwera). Bez zgody oba pola NULL.
  const zgodaAt = zgoda ? new Date(teraz).toISOString() : null;
  const zgodaHash = zgoda ? await sha256Hex(TRESC_ZGODY_MARKETINGOWEJ) : null;
  // P2: adres strony z e-mailem trzymamy 90 dni; usuwa go codzienne zadanie (Z14).
  const retencjaDo = new Date(teraz + RETENCJA_ADRESU_DNI * 86_400_000).toISOString();
  const details = JSON.stringify({ score, pdf_key: r2Key, ...(audyt ? { audyt } : {}) });
  try {
    if (!naZywo) {
      // R2: flaga wyłączona = zapis sprzed Z2 (bez kolumn migracji 0011; działa bez niej).
      await env.DB.prepare(
        `INSERT INTO leads (id, email, name, company, website, source, source_url, details, status)
       VALUES (?, ?, ?, ?, ?, 'audit', ?, ?, 'new')`,
      )
        .bind(id, email, companyName || 'Lead z audytu', companyName || null, url, url, details)
        .run();
    } else
      await env.DB.prepare(
        `INSERT INTO leads (id, email, name, company, website, source, source_url, details, status,
         phone, marketing_consent, marketing_consent_at, marketing_consent_text_hash, website_retain_until)
       VALUES (?, ?, ?, ?, ?, 'audit', ?, ?, 'new', ?, ?, ?, ?, ?)`,
      )
        .bind(
          id,
          email,
          companyName || 'Lead z audytu',
          companyName || null,
          adres,
          adres,
          details,
          telefon,
          zgoda ? 1 : 0,
          zgodaAt,
          zgodaHash,
          retencjaDo,
        )
        .run();
  } catch (e) {
    console.error('D1 insert audit lead failed:', e);
    return json({ status: 'error', message: 'DB error' }, 500);
  }

  // Zadanie w Linearze po udanym zapisie (błąd D1 wyżej kończy żądanie bez zgłoszenia).
  zglosLeadWTle(waitUntil, env, id);

  // Treść i oprawa: wspólny szablon maili (MIX-1866); escapowanie w emailLayout.
  // Raport PDF do użytkownika (obietnica z bramki — teraz prawdziwa).
  if (pdfB64) {
    await sendEmail(env, email, auditReportEmail(adres), pdfB64);
  }

  // Powiadomienie do agencji.
  if (env.NOTIFY_EMAIL) {
    await sendEmail(
      env,
      env.NOTIFY_EMAIL,
      auditLeadTeamEmail(email, adres, score, !!pdfB64),
      pdfB64,
    );
  }

  return json({ status: 'success', id, ...szczegolyOdp });
};
