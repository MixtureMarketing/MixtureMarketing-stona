// Zapis zgłoszenia z czatu (MIX-3272). Bez handlerów → nie tworzy trasy.
//
// To NIE jest narzędzie modelu: woła go tylko endpoint formularza przekazania (MIX-3271) po tym,
// jak użytkownik sam wyśle formularz. Model nigdy nie wysyła leada.
//
// UWAGA (nadużycia): adapter nie ma własnych limitów. NIE WOLNO go wystawić bez bramek w
// endpoincie MIX-3271: Turnstile, token sesji rozmowy i maks. 3 zgłoszenia z jednego IP na dobę.
//
// Kolejność jak w contact-submit.ts: D1 `leads` (source 'chat') → zadanie w Linearze (w tle) →
// mail do NOTIFY_EMAIL. Pól z transkryptem rozmowy nie ma. W logach tylko id i nazwy błędów.
import type { PublicPriceRange } from '../../../lib/estimation/publicOffer';
import { normalizePhone } from '../estimation/_leadConfig';
import type { ResendPayload } from '../_shared/email';
import { leadNotificationEmail, newLeadSubject } from '../_shared/emailMessages';
import { sprawdzWymaganyTekst } from '../_shared/limity';
import { turnstileMode } from '../_shared/turnstileMode';
import { zglosLeadWTle, type LinearEnv } from '../_linear';

export const MAX_STRESZCZENIE = 2000;
const MAX_TELEFON_W_OPISIE = 40;
const MAX_KWOTA = 1_000_000_000;

export interface Zgloszenie {
  email: string;
  streszczenie: string;
  imie?: string;
  telefon?: string;
  /** Widełki pokazane w rozmowie; przychodzą z przeglądarki, więc są niezweryfikowane. */
  widelki?: PublicPriceRange;
  zgoda: true;
  adresStrony?: string;
}

export interface SrodowiskoZgloszenia extends LinearEnv {
  TURNSTILE_SECRET?: string;
  RESEND_API_KEY?: string;
  NOTIFY_EMAIL?: string;
}

export interface OpcjeZapisu {
  /** Zły numer telefonu nie odrzuca zgłoszenia: pole puste, wpisany tekst dopisany do opisu. */
  zlyTelefonDoOpisu?: boolean;
}

export type WynikZgloszenia =
  | { ok: true; id: string; degraded: boolean; testowe?: true }
  | { ok: false; blad: 'dane' | 'odmowa' | 'niezapisane'; komunikat: string };

const POLA: ReadonlySet<string> = new Set([
  'email',
  'streszczenie',
  'imie',
  'telefon',
  'widelki',
  'zgoda',
  'adresStrony',
]);

/** Jeden adres: bez przecinków, średników, nawiasów i cudzysłowów (trafia do reply_to). */
const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+$/u;
// eslint-disable-next-line no-control-regex
const STERUJACE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** W streszczeniu dozwolone są tabulator i nowe linie. */
// eslint-disable-next-line no-control-regex
const STERUJACE_BEZ_NOWYCH_LINII = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

const RESEND_URL = 'https://api.resend.com/emails';
const LIMIT_CZASU_MAILA_MS = 10_000;

interface Sprawdzone {
  email: string;
  streszczenie: string;
  imie: string | null;
  telefon: string | null;
  widelki: PublicPriceRange | null;
  adresStrony: string | null;
}

const zle = (komunikat: string): WynikZgloszenia => ({ ok: false, blad: 'dane', komunikat });

const czyObiekt = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Pole tekstowe z limitem z _shared/limity.ts; brak i pusty tekst = ''. */
function tekst(v: unknown, klucz: string): { v: string } | { blad: string } {
  if (v === undefined) return { v: '' };
  if (v === null) return { blad: `Pole „${klucz}” ma nieprawidłowy format.` };
  const blad = sprawdzWymaganyTekst(v, klucz);
  return blad ? { blad } : { v: (v as string).trim() };
}

function sprawdzWidelki(v: unknown): PublicPriceRange | null {
  if (!czyObiekt(v) || Object.keys(v).some((k) => k !== 'min' && k !== 'max')) return null;
  const { min, max } = v;
  if (typeof min !== 'number' || typeof max !== 'number') return null;
  if (!Number.isInteger(min) || !Number.isInteger(max)) return null;
  if (min < 0 || max < min || max > MAX_KWOTA) return null;
  return { min, max };
}

/** Tylko http(s) bez danych logowania w adresie. */
function poprawnyAdres(s: string): boolean {
  if (/\s/.test(s) || STERUJACE.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Allowlista pól i wartości. Komunikaty nie powtarzają danych od użytkownika. */
function sprawdz(z: unknown, o: OpcjeZapisu): Sprawdzone | WynikZgloszenia {
  if (!czyObiekt(z)) return zle('Niepoprawne zgłoszenie.');
  if (Object.keys(z).some((k) => !POLA.has(k))) return zle('Zgłoszenie ma nieznane pole.');
  if (z.zgoda !== true) return zle('Zaznacz zgodę na kontakt.');

  const email = tekst(z.email, 'email');
  if ('blad' in email) return zle(email.blad);
  if (!EMAIL_RE.test(email.v)) return zle('Podaj poprawny adres e-mail.');

  if (typeof z.streszczenie !== 'string' || z.streszczenie.trim() === '')
    return zle('Opisz krótko, czego potrzebujesz.');
  if (z.streszczenie.length > MAX_STRESZCZENIE)
    return zle(`Opis może mieć maks. ${MAX_STRESZCZENIE} znaków.`);
  if (STERUJACE_BEZ_NOWYCH_LINII.test(z.streszczenie)) return zle('Opis ma niedozwolone znaki.');

  const imie = tekst(z.imie, 'name');
  if ('blad' in imie) return zle(imie.blad);
  if (STERUJACE.test(imie.v)) return zle('Imię ma niedozwolone znaki.');

  const surowyTelefon = tekst(z.telefon, 'phone');
  let telefon: string | null = null;
  let dopisek = '';
  const numer = 'blad' in surowyTelefon ? null : normalizePhone(surowyTelefon.v);
  if (numer?.ok) telefon = numer.phone;
  else {
    const wpisany = typeof z.telefon === 'string' ? z.telefon.trim() : '';
    // Tylko krótki tekst bez znaków sterujących; inaczej odmowa jak dotąd.
    const doOpisu =
      o.zlyTelefonDoOpisu === true &&
      wpisany !== '' &&
      wpisany.length <= MAX_TELEFON_W_OPISIE &&
      !STERUJACE.test(wpisany);
    if (!doOpisu)
      return zle(
        'blad' in surowyTelefon
          ? surowyTelefon.blad
          : 'Podaj poprawny numer telefonu albo zostaw puste.',
      );
    dopisek = `\n\nTelefon wpisany w formularzu (niepoprawny numer): ${wpisany}`;
  }

  let widelki: PublicPriceRange | null = null;
  if (z.widelki !== undefined) {
    widelki = sprawdzWidelki(z.widelki);
    if (!widelki) return zle('Niepoprawne widełki.');
  }

  const adres = tekst(z.adresStrony, 'source_url');
  if ('blad' in adres) return zle(adres.blad);
  if (adres.v !== '' && !poprawnyAdres(adres.v)) return zle('Niepoprawny adres strony.');

  return {
    email: email.v,
    streszczenie: z.streszczenie.trim() + dopisek,
    imie: imie.v || null,
    telefon,
    widelki,
    adresStrony: adres.v || null,
  };
}

const nazwaBledu = (e: unknown): string => (e instanceof Error ? e.name : 'nieznany');

async function zapisz(env: SrodowiskoZgloszenia, id: string, z: Sprawdzone, budzet: string | null) {
  try {
    // current_step = 3: zgłoszenie z czatu jest kompletne (panel pokazuje krok n/3).
    await env.DB.prepare(
      `INSERT INTO leads (id, name, email, phone, budget, message, source_url, source, status, current_step)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'chat', 'new', 3)`,
    )
      .bind(id, z.imie, z.email, z.telefon, budzet, z.streszczenie, z.adresStrony)
      .run();
    return true;
  } catch (e) {
    console.error(`[czat-zgloszenie] ${id} zapis D1: błąd ${nazwaBledu(e)}`);
    return false;
  }
}

/**
 * Własne wywołanie Resend zamiast `_shared/email.ts`: tamten helper loguje treść odpowiedzi
 * i komunikat wyjątku, a w nich mogą wrócić dane osobowe. Tu w logu jest tylko status.
 */
async function powiadom(
  env: SrodowiskoZgloszenia,
  id: string,
  z: Sprawdzone,
  budzet: string | null,
): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.NOTIFY_EMAIL) {
    console.error(`[czat-zgloszenie] ${id} mail: brak konfiguracji`);
    return false;
  }
  try {
    const payload: ResendPayload = {
      from: 'Mixture Marketing <leads@mixturemarketing.pl>',
      to: [env.NOTIFY_EMAIL],
      ...leadNotificationEmail(newLeadSubject(z.imie ?? 'Klient z czatu', 'czat'), {
        id,
        name: z.imie,
        email: z.email,
        phone: z.telefon,
        budget: budzet,
        message: z.streszczenie,
        source: 'czat',
        source_url: z.adresStrony,
      }),
      reply_to: z.email,
    };
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(LIMIT_CZASU_MAILA_MS),
    });
    if (!res.ok) console.error(`[czat-zgloszenie] ${id} mail: Resend HTTP ${res.status}`);
    return res.ok;
  } catch (e) {
    console.error(`[czat-zgloszenie] ${id} mail: błąd ${nazwaBledu(e)}`);
    return false;
  }
}

/**
 * Zapisuje zgłoszenie z formularza czatu. Nigdy nie rzuca.
 * `adresZadania` = `request.url` endpointu (NIE adres od użytkownika): na nim opiera się tryb
 * testowy Turnstile. Weryfikacja tokenu Turnstile należy do endpointu. `opcje`: patrz OpcjeZapisu.
 */
export async function zapiszZgloszenie(
  env: SrodowiskoZgloszenia,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
  zgloszenie: unknown,
  adresZadania: string,
  opcje: OpcjeZapisu = {},
): Promise<WynikZgloszenia> {
  const tryb = turnstileMode(env.TURNSTILE_SECRET, adresZadania);
  if (tryb.kind === 'refuse') {
    console.error(`[czat-zgloszenie] odmowa: ${tryb.reason}`);
    return {
      ok: false,
      blad: 'odmowa',
      komunikat: 'Usługa chwilowo niedostępna. Spróbuj później.',
    };
  }
  const z = sprawdz(zgloszenie, opcje);
  if ('ok' in z) return z;

  const id = crypto.randomUUID();
  // MIX-1934 / MIX-2783: tryb testowy Turnstile = nic nie zapisujemy i nic nie wysyłamy.
  if (tryb.kind === 'test') return { ok: true, id, degraded: false, testowe: true };

  const budzet = z.widelki ? `orientacyjnie ${z.widelki.min} - ${z.widelki.max} PLN` : null;
  const zapisane = await zapisz(env, id, z, budzet);
  if (zapisane) {
    try {
      zglosLeadWTle(waitUntil, env, id);
    } catch (e) {
      console.error(`[czat-zgloszenie] ${id} Linear: błąd ${nazwaBledu(e)}`);
    }
  }
  const wyslane = await powiadom(env, id, z, budzet);

  if (!zapisane && !wyslane) {
    console.error(`[czat-zgloszenie] ${id} LEAD_NOT_SAVED`);
    return {
      ok: false,
      blad: 'niezapisane',
      komunikat: 'Nie udało się zapisać zgłoszenia. Spróbuj ponownie za chwilę lub zadzwoń.',
    };
  }
  return { ok: true, id, degraded: !zapisane || !wyslane };
}
