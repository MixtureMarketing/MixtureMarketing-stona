/**
 * Cloudflare Pages Function: POST /api/audit/gdzie_w_google (MIX-2532, Z13, spec MIX-1315 sekcja 7).
 *
 * „Gdzie jesteś w Google”: dla 1–3 haseł miejsce firmy na liście Google Places Text Search
 * („hasło + miasto”, top 20) i 3 pierwszych konkurentów (nazwa, ocena, liczba opinii), z dopiskiem
 * „dane: Google Maps”. Logika: _gdzieWGoogle.ts.
 *
 * Kolejność (każdy krok przed zapytaniem do Google):
 * 1. Przełącznik `AUDIT_PLACES` ≠ „1” → 404, 0 odczytów KV, 0 żądań wychodzących. Bez
 *    `AUDIT_NA_ZYWO` = „1” też 404 (wynik pokazuje E3a, który istnieje tylko przy tej fladze).
 * 2. Wejście (A15: firma ≤ 80, miasto ≤ 40, 1–3 hasła po ≤ 60) → inaczej 400.
 * 3. Dowód audytu: `audit_id` z run_audit (Turnstile + limity MIX-1324 już przeszły), szczegóły
 *    muszą być w KV; jedno sprawdzenie na audyt (znacznik w KV, 24 h). Brak = 403, drugi raz = 409.
 * 4. Brak klucza `GOOGLE_PLACES_KEY` → 503 bez żądań.
 * 5. Cache 24 h, dzienny budżet (fail-closed, 429), zapytania równolegle (≤ 8 s).
 */
import {
  PLACES_DZIENNY_BUDZET,
  ZRODLO_PLACES,
  gdzieWGoogle,
  placesWlaczone,
  walidujWejscie,
} from './_gdzieWGoogle';
import { audytNaZywoWlaczony, kluczSzczegolow, poprawnyIdAudytu } from './_szczegolyAudytu';
import { envInt } from '../_shared/publicGate';

interface Env {
  /** Przełącznik serwera Z13: wyłącznie „1” włącza. Wyłączony wszędzie do czasu klucza Places. */
  AUDIT_PLACES?: string;
  AUDIT_NA_ZYWO?: string;
  /** Sekret CF Pages: klucz Places API (tylko serwer). */
  GOOGLE_PLACES_KEY?: string;
  /** A15: dzienny budżet zapytań Places (domyślnie PLACES_DZIENNY_BUDZET). */
  AUDIT_PLACES_DAILY_BUDGET?: string;
  CACHE: KVNamespace;
}

export const PREFIKS_UZYCIA = 'audyt:places:';
const TTL_UZYCIA_S = 86_400;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const blad = (status: number, reason: string, message: string) =>
  json({ status: 'error', reason, message }, status);

const nieZnaleziono = () => new Response('Not found', { status: 404 });

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  if (!placesWlaczone(env) || !audytNaZywoWlaczony(env)) return nieZnaleziono();
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return blad(400, 'wejscie', 'Sprawdź firmę, miasto i hasła.');
    }
    const wejscie = walidujWejscie(body);
    const auditId = (body as { audit_id?: unknown } | null)?.audit_id;
    if (!wejscie) return blad(400, 'wejscie', 'Sprawdź firmę, miasto i hasła.');
    if (!poprawnyIdAudytu(auditId)) return blad(403, 'audyt', 'Najpierw zrób audyt strony.');

    const kv = env.CACHE;
    if (!kv) return blad(503, 'magazyn', 'Usługa chwilowo niedostępna. Spróbuj później.');
    let szczegoly: string | null;
    let uzyte: string | null;
    try {
      szczegoly = await kv.get(kluczSzczegolow(auditId));
      uzyte = await kv.get(`${PREFIKS_UZYCIA}${auditId}`);
    } catch {
      return blad(503, 'magazyn', 'Usługa chwilowo niedostępna. Spróbuj później.');
    }
    if (szczegoly === null) return blad(403, 'audyt', 'Najpierw zrób audyt strony.');
    if (uzyte !== null)
      return blad(409, 'uzyte', 'Ten audyt ma już wynik „Gdzie jesteś w Google”.');

    const klucz = env.GOOGLE_PLACES_KEY;
    if (!klucz) {
      console.error('[places] brak klucza GOOGLE_PLACES_KEY');
      return blad(503, 'klucz', 'Usługa chwilowo niedostępna. Spróbuj później.');
    }
    try {
      await kv.put(`${PREFIKS_UZYCIA}${auditId}`, '1', { expirationTtl: TTL_UZYCIA_S });
    } catch {
      return blad(503, 'magazyn', 'Usługa chwilowo niedostępna. Spróbuj później.');
    }

    const wynik = await gdzieWGoogle(wejscie, {
      kv,
      klucz,
      budzet: envInt(env.AUDIT_PLACES_DAILY_BUDGET, PLACES_DZIENNY_BUDZET),
      fetchImpl: (u, i) => fetch(u, i),
    });
    if (!wynik.ok) return blad(429, 'budzet', 'Dzienny limit wyczerpany. Spróbuj jutro.');
    return json({
      status: 'success',
      zrodlo: ZRODLO_PLACES,
      firma: wejscie.firma,
      miasto: wejscie.miasto,
      hasla: wynik.hasla,
    });
  } catch {
    console.error('[places] błąd wewnętrzny');
    return blad(500, 'blad', 'Nie udało się sprawdzić. Spróbuj ponownie za chwilę.');
  }
};
