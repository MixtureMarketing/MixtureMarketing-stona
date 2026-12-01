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

export const auditGdzieService = {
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
};
