/**
 * POST /api/leady/ponow: ponowienie kolejki leadów → Linear, wywoływane przez timer na serwerze firmy co 15 min
 * (`leady-ponow.timer`), także gdy nie ma nowych leadów. Drenaż przy każdym leadzie (`waitUntil`) jest tylko zapasem.
 *
 * Podpis jak w `crm/_podpis.ts`, ale OSOBNY sekret `LINEAR_PONOW_SECRET` (≥ 32 znaki) i prefiks kierunku:
 *   HMAC-SHA256(LINEAR_PONOW_SECRET, "leady-ponow:v1:<czas>.<nonce>.POST /api/leady/ponow")
 * Nagłówki `X-Mixture-Timestamp`, `X-Mixture-Nonce`, `X-Mixture-Signature: sha256=<hex>`; okno 300 s; powtórzony
 * nonce 409. Podpis CRM (inny sekret i prefiks) tu nie przechodzi, a podpis `ponow` nie otwiera API CRM.
 * POST, bo wywołanie zmienia stan (drenaż, odblokowanie).
 *
 * Body opcjonalne: `{"limit": 1..50, "odblokuj": true}` (`odblokuj`: `zablokowany` → `kolejka`, `proby=0`).
 * Odpowiedź 200: `{ponowione, w_kolejce, zablokowane, bez_customer_request, czas}`.
 * Błędy: 405 (inna metoda niż POST), 503 (brak `LINEAR_PONOW_SECRET`, autoryzacji Lineara (MIX-2078:
 * `LINEAR_CLIENT_ID`+`LINEAR_CLIENT_SECRET` albo `LINEAR_API_KEY`) albo
 * `LINEAR_TEAM_LEADY_ID`), 401 (zły podpis albo czas), 409 (nonce), 400 (zły body).
 * Odpowiedź i logi nie zawierają kluczy ani danych leadów.
 *
 * MIX-2803: przy 503 log `leady-ponow:wylaczone …` z samymi wartościami true/false (który warunek zawiódł);
 * na aliasach Preview za Cloudflare Access (`TURNSTILE_TEST_HOSTS`: dev., integracja.) te same wartości
 * idą też w polu `diagnoza` odpowiedzi. Nigdy wartości ani długości sekretów, tylko wyniki porównań.
 */
import { drenujKolejke, wlaczony, type LinearEnv } from '../_linear';
import { trybAutoryzacji } from '../_linearToken';
import { TURNSTILE_TEST_HOSTS } from '../_shared/turnstileMode';
import { bladPodpisu, blad, json } from '../crm/_podpis';

export interface PonowEnv extends LinearEnv {
  LINEAR_PONOW_SECRET?: string;
}

export const PREFIKS_PONOW = 'leady-ponow:v1:';
const MAKS_BODY = 1024;
const MIN_SEKRET = 32;

type Body = { limit?: number; odblokuj?: boolean };

/** MIX-2803: warunki włączenia rozbite na wartości true/false (bez wartości i długości sekretów). */
export function diagnozaWylaczenia(env: PonowEnv) {
  const sekret = env.LINEAR_PONOW_SECRET;
  return {
    sekret_jest: Boolean(sekret),
    sekret_min_32: Boolean(sekret && sekret.length >= MIN_SEKRET),
    oauth_id_jest: Boolean(env.LINEAR_CLIENT_ID),
    oauth_sekret_jest: Boolean(env.LINEAR_CLIENT_SECRET),
    klucz_api_jest: Boolean(env.LINEAR_API_KEY),
    autoryzacja: trybAutoryzacji(env) ?? 'brak',
    zespol_jest: Boolean(env.LINEAR_TEAM_LEADY_ID),
  };
}

function hostPreview(url: string): boolean {
  try {
    return TURNSTILE_TEST_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Body: pusty = domyślne wartości; inaczej obiekt JSON z `limit` (liczba całkowita 1–50) i `odblokuj` (boolean). */
function czytajBody(tekst: string): Body | string {
  if (tekst.trim() === '') return {};
  let p: unknown;
  try {
    p = JSON.parse(tekst);
  } catch {
    return 'Body musi być obiektem JSON.';
  }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'Body musi być obiektem JSON.';
  const { limit, odblokuj } = p as Record<string, unknown>;
  if (
    limit !== undefined &&
    !(Number.isInteger(limit) && (limit as number) >= 1 && (limit as number) <= 50)
  )
    return 'Pole limit: liczba całkowita 1–50.';
  if (odblokuj !== undefined && typeof odblokuj !== 'boolean')
    return 'Pole odblokuj: true albo false.';
  return { limit: limit as number | undefined, odblokuj: odblokuj as boolean | undefined };
}

export const onRequest: PagesFunction<PonowEnv> = async ({ request, env }) => {
  if (request.method !== 'POST') {
    const odp = blad(405, 'Dozwolona metoda: POST.');
    odp.headers.set('Allow', 'POST');
    return odp;
  }
  const sekret = env.LINEAR_PONOW_SECRET;
  if (!sekret || sekret.length < MIN_SEKRET || !wlaczony(env)) {
    const d = diagnozaWylaczenia(env);
    console.warn(
      'leady-ponow:wylaczone ' +
        Object.entries(d)
          .map(([k, v]) => `${k}=${v}`)
          .join(' '),
    );
    const komunikat = 'Ponawianie leadów jest wyłączone.';
    return hostPreview(request.url)
      ? json({ blad: komunikat, diagnoza: d }, 503)
      : blad(503, komunikat);
  }
  const zly = await bladPodpisu(request, env, Date.now(), { sekret, prefiks: PREFIKS_PONOW });
  if (zly) return zly;

  const tekst = await request.text();
  if (tekst.length > MAKS_BODY) return blad(400, 'Body jest za duże.');
  const body = czytajBody(tekst);
  if (typeof body === 'string') return blad(400, body);

  return json(await drenujKolejke(env, body));
};
