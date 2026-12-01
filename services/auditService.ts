// services/auditService.ts
import { AuditError, czytajStrumienAudytu, wynikZCiala, type KrokAudytu } from './auditStrumien';

export {
  AuditError,
  czytajStrumienAudytu,
  type KrokAudytu,
  type KrokAudytuId,
} from './auditStrumien';

const API_URL = '/api/audit/run_audit';
const CAPTURE_URL = '/api/audit/capture-lead';

export interface AuditResult {
  client: {
    url: string;
    /** ISO czas pomiaru (od MIX-893; starsze wpisy cache go nie mają). */
    generated_at?: string;
    total_score: number;
    metrics: {
      lcp_value: number; // Seconds
      cls_value?: number;
      speed_score: number;
      scores?: {
        performance: number;
        accessibility: number;
        seo: number;
        best_practices: number;
      };
      opportunities?: Array<{
        id: string;
        title: string;
        savings: number;
      }>;
    };
    tech: {
      gtm: boolean;
      pixel: boolean;
      analytics: boolean;
      ssl: boolean;
      // Z run_audit (ld+json w HTML). Brak pola = nie zmierzono (scrape nieudany, MIX-2200).
      schema_org?: boolean;
      favicon?: boolean;
      is_ecommerce?: boolean;
      cms?: string[];
    };
    seo: {
      title: string | null;
      h1: string | null;
      description: string | null;
      canonical?: string | null;
      robots?: string | null;
      local?: {
        city: string | null;
        in_title: boolean;
        in_h1: boolean;
        in_content: boolean;
      };
    };
    content: {
      images_count: number;
      images_no_alt: number;
      h1_count: number;
      h2_count: number;
      h3_count: number;
      text_ratio: number;
      word_count: number;
      details?: {
        images_missing_alt: string[];
        headings: Array<{ tag: string; text: string }>;
      };
    };
    social?: Record<string, boolean>; // Now includes og_tags
    security?: {
      headers: Record<string, boolean>;
    };
    reputation: {
      rating: number;
      reviews_count: number;
      score: number;
    };
    audit_results: Record<string, boolean>;
    screenshot: string | null;
    /**
     * Wynik częściowy: któreś źródło było niedostępne (timeout, błąd sieci, strona
     * błędu) — `scrape` = treść strony, `reputation` = Google Places. Kary za
     * niezmierzone elementy nie są wtedy naliczane.
     */
    partial?: boolean;
    unavailable?: Array<'scrape' | 'reputation'>;
  };
  competitor?: {
    url: string;
    psi_score: number;
  };
  /** Ustawione, gdy to wynik z cache, bo pomiar na żywo nie zdążył (np. „Wynik z 04.11.2026, 10:15, …”). */
  notice?: string;
}

/**
 * Odpowiedź `run_audit` od MIX-2447 (Z2, P1 = C): tylko wynik ogólny (E3a) i identyfikator audytu.
 * Kategorie, poprawki i reszta szczegółów (AuditResult) przychodzą wyłącznie z `capture-lead`
 * po e-mailu i Turnstile. Pełny AuditResult też pasuje do tego typu (stare atrapy w testach).
 */
export interface AuditOgolny {
  client: {
    url?: string;
    generated_at?: string;
    total_score: number | null;
    partial?: boolean;
    unavailable?: Array<'scrape' | 'reputation'>;
  };
  /** Nieprzewidywalny identyfikator audytu (64 znaki hex); klucz do szczegółów w capture-lead. */
  audit_id?: string;
  notice?: string;
  /**
   * MIX-2448 (Z8): wynik mixturemarketing.pl z dobowego pomiaru (tylko przy fladze audytu na
   * żywo i gdy zasada porównania go pokazuje). Brak pola = brak sekcji porównania w E3a.
   */
  mm?: WynikMmOdpowiedz;
}

/** `data.mm` z `run_audit` (kształt jak WynikMm w functions/api/audit/_wynikMm.ts). */
export interface WynikMmOdpowiedz {
  total_score: number;
  kategorie?: { szybkosc: number; dostepnosc: number; seo: number; bezpieczenstwo: number };
  /** Chwila pomiaru, ISO 8601. */
  zmierzono: string;
  /** true = pomiar starszy niż 26 h. */
  nieaktualny: boolean;
}

export interface CaptureLeadResult {
  ok: boolean;
  /** Status HTTP; 0 = błąd sieci (fetch odrzucony). */
  status: number;
  /** MIX-2447: szczegóły audytu (gdy wysłano `auditId` i serwer je wydał). */
  data?: AuditResult;
}

/** MIX-2532 (Z13): odpowiedź /api/audit/gdzie_w_google (kształt jak WynikHasla w _gdzieWGoogle.ts). */
export interface GdzieWGoogleWynik {
  zrodlo: string;
  miasto: string;
  hasla: Array<{
    haslo: string;
    pozycja: number | null;
    konkurenci: Array<{ nazwa: string; ocena: number | null; opinie: number | null }>;
    niedostepne?: true;
  }>;
}

const GDZIE_URL = '/api/audit/gdzie_w_google';

export const auditService = {
  /**
   * MIX-2532 (Z13): „Gdzie jesteś w Google” po audycie (dowód: audit_id). Nigdy nie rzuca;
   * null = brak wyniku (wyłączone, limit, błąd) — E3a wtedy po prostu nie ma bloku.
   */
  async gdzieWGoogle(payload: {
    auditId: string;
    firma: string;
    miasto: string;
    hasla: string[];
  }): Promise<GdzieWGoogleWynik | null> {
    try {
      const res = await fetch(GDZIE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audit_id: payload.auditId,
          firma: payload.firma,
          miasto: payload.miasto,
          hasla: payload.hasla,
        }),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as Partial<GdzieWGoogleWynik> & { status?: string };
      if (body?.status !== 'success' || !Array.isArray(body.hasla)) return null;
      return {
        zrodlo: typeof body.zrodlo === 'string' ? body.zrodlo : 'dane: Google Maps',
        miasto: typeof body.miasto === 'string' ? body.miasto : payload.miasto,
        hasla: body.hasla,
      };
    } catch {
      return null;
    }
  },

  // MIX-1324: serwer wymaga tokenu Turnstile; `force` (pomijanie cache) usunięty.
  // Błąd (AuditError) niesie status HTTP i komunikat serwera (np. 429 = limit z bramki).
  // MIX-2449 (Z7): z `onKrok` kreator prosi o strumień postępu (NDJSON); serwer bez flagi
  // AUDIT_NA_ZYWO i tak odda zwykły JSON, więc oba typy treści są obsłużone.
  async runAudit(
    url: string,
    companyName: string = '',
    captchaToken?: string,
    onKrok?: (k: KrokAudytu) => void,
  ): Promise<AuditOgolny> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (onKrok) headers.Accept = 'application/x-ndjson, application/json;q=0.5';
    const response = await fetch(API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ url, companyName, captcha_token: captchaToken }),
    });

    if (!response.ok) {
      // Serwer zwraca { status:'error', message } — przekazujemy komunikat do UI
      // (wcześniej ginął i użytkownik zawsze czytał „Sprawdź adres URL”).
      let message = '';
      try {
        const body = (await response.json()) as { message?: unknown };
        if (typeof body?.message === 'string') message = body.message;
      } catch {
        /* odpowiedź nie-JSON (np. strona błędu brzegu) — bez komunikatu serwera */
      }
      throw new AuditError(response.status, message);
    }

    const typ = response.headers.get('Content-Type') ?? '';
    if (onKrok && response.body && /application\/x-ndjson/i.test(typ)) {
      return czytajStrumienAudytu(response.body, onKrok);
    }
    return wynikZCiala(await response.json());
  },

  // Zapis leada po przejsciu bramki e-mail (source='audit') + wysyłka raportu
  // PDF do użytkownika (multipart — wzorzec kalkulatora). Nie blokuje raportu online,
  // ale WYNIK wraca do UI: przy 403 (captcha), 429 czy 5xx PDF nie wychodzi, a użytkownik
  // musi się o tym dowiedzieć (wcześniej odpowiedź była ignorowana i lead ginął po cichu).
  // Nigdy nie rzuca; status 0 = błąd sieci.
  async captureLead(payload: {
    email: string;
    url: string;
    companyName?: string;
    score?: number;
    pdf?: Blob;
    captchaToken?: string;
    /** MIX-2447: identyfikator z run_audit — serwer odda szczegóły audytu w `data`. */
    auditId?: string;
    /** MIX-2447: telefon (opcjonalny). */
    phone?: string;
    /** MIX-2447 (P4): osobna zgoda marketingowa; pole idzie tylko przy `true` (domyślnie brak). */
    marketingConsent?: boolean;
  }): Promise<CaptureLeadResult> {
    try {
      const form = new FormData();
      form.append('email', payload.email);
      form.append('url', payload.url);
      if (payload.companyName) form.append('companyName', payload.companyName);
      if (typeof payload.score === 'number') form.append('score', String(payload.score));
      if (payload.pdf) form.append('pdf', payload.pdf, 'audyt_mixture.pdf');
      if (payload.captchaToken) form.append('captcha_token', payload.captchaToken);
      if (payload.auditId) form.append('audit_id', payload.auditId);
      if (payload.phone?.trim()) form.append('phone', payload.phone.trim());
      if (payload.marketingConsent === true) form.append('marketing_consent', '1');
      const res = await fetch(CAPTURE_URL, { method: 'POST', body: form });
      if (!res.ok || !payload.auditId) return { ok: res.ok, status: res.status };
      let data: AuditResult | undefined;
      try {
        const body = (await res.json()) as { data?: { client?: unknown } };
        if (body?.data?.client && typeof body.data.client === 'object') {
          data = body.data as AuditResult;
        }
      } catch {
        /* odpowiedź bez JSON — szczegółów brak */
      }
      return { ok: true, status: res.status, ...(data ? { data } : {}) };
    } catch {
      return { ok: false, status: 0 };
    }
  },
};
