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
 *    muszą być w KV. Brak = 403.
 * 4. Brak klucza `GOOGLE_PLACES_KEY` → 503 bez żądań.
 * 5. MIX-2586 (K3): jedno sprawdzenie na audyt = jedna atomowa instrukcja D1 (drugi raz, także
 *    równolegle, = 409). Brak D1 albo błąd = 503 bez żądań.
 * 6. Cache 24 h, dzienny budżet w D1 (całość albo nic, fail-closed, 429; przy 429 sprawdzenie
 *    wraca, bo nic nie wysłano), zapytania równolegle (≤ 8 s).
 * 7. MIX-2586 (K2): liczba wysłanych zapytań trafia do zdrowia Z11 (koszt Places), fail-open.
 */
import {
  PLACES_DZIENNY_BUDZET,
  ZRODLO_PLACES,
  gdzieWGoogle,
  placesWlaczone,
  walidujWejscie,
  zajmijSprawdzenie,
  zwolnijSprawdzenie,
} from './_gdzieWGoogle';
import { audytNaZywoWlaczony, kluczSzczegolow, poprawnyIdAudytu } from './_szczegolyAudytu';
import { envInt } from '../_shared/publicGate';
import { zapiszZapytaniaPlaces } from './_zdrowie';

export { PREFIKS_UZYCIA } from './_gdzieWGoogle';

interface Env {
  /** Przełącznik serwera Z13: wyłącznie „1” włącza. Wyłączony wszędzie do czasu klucza Places. */
  AUDIT_PLACES?: string;
  AUDIT_NA_ZYWO?: string;
  /** Sekret CF Pages: klucz Places API (tylko serwer). */
  GOOGLE_PLACES_KEY?: string;
  /** A15: dzienny budżet zapytań Places (domyślnie PLACES_DZIENNY_BUDZET). */
  AUDIT_PLACES_DAILY_BUDGET?: string;
  CACHE: KVNamespace;
  /** D1: `rate_counters` (budżet, jedno sprawdzenie) i `audyt_zdrowie_places` (koszt Z11). */
  DB: D1Database;
}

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
    try {
      szczegoly = await kv.get(kluczSzczegolow(auditId));
    } catch {
      return blad(503, 'magazyn', 'Usługa chwilowo niedostępna. Spróbuj później.');
    }
    if (szczegoly === null) return blad(403, 'audyt', 'Najpierw zrób audyt strony.');

    const klucz = env.GOOGLE_PLACES_KEY;
    if (!klucz) {
      console.error('[places] brak klucza GOOGLE_PLACES_KEY');
      return blad(503, 'klucz', 'Usługa chwilowo niedostępna. Spróbuj później.');
    }
    const db = env.DB;
    const zajete = await zajmijSprawdzenie(db, auditId);
    if (zajete === 'blad')
      return blad(503, 'magazyn', 'Usługa chwilowo niedostępna. Spróbuj później.');
    if (zajete === 'uzyte')
      return blad(409, 'uzyte', 'Ten audyt ma już wynik „Gdzie jesteś w Google”.');

    const wynik = await gdzieWGoogle(wejscie, {
      kv,
      db,
      klucz,
      budzet: envInt(env.AUDIT_PLACES_DAILY_BUDGET, PLACES_DZIENNY_BUDZET),
      fetchImpl: (u, i) => fetch(u, i),
    });
    if (!wynik.ok) {
      await zwolnijSprawdzenie(db, auditId);
      return blad(429, 'budzet', 'Dzienny limit wyczerpany. Spróbuj jutro.');
    }
    if (wynik.zapytania > 0) {
      const zapis = zapiszZapytaniaPlaces(db, Date.now(), wynik.zapytania);
      if (typeof context.waitUntil === 'function') context.waitUntil(zapis);
      else await zapis;
    }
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
