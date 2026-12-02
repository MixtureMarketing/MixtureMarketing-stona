/**
 * Dobowy pomiar mixturemarketing.pl (MIX-2448, SPEC-MIX-1315 Z8): handler `scheduled` mierzy
 * stronę główną TĄ SAMĄ ścieżką co publiczny audyt (`run_audit`): klient PSI z `_psi.ts`,
 * scrape + nagłówki bezpieczeństwa + `calculateScore` z `_pomiar.ts` (zero kopii), po czym
 * zapisuje wpis w KV (`audyt:wynik-mm:v1`, kształt: `_wynikMm.ts`).
 *
 * Zasada uczciwości: błąd PSI (HTTP, wyjątek, limit czasu), brak wyniku Lighthouse, nieudany
 * scrape, brak którejkolwiek z czterech liczb albo liczba poza 0–100 = BRAK ZAPISU, stary wpis
 * zostaje (czyta go `run_audit` i oznacza jako nieaktualny po 26 h). Nigdy zer ani
 * wartości domyślnych. Sekret: GOOGLE_BACKEND_KEY (ta sama nazwa co w run_audit).
 *
 * MIX-2498 (spec Z14): po pomiarze ten sam cron uruchamia retencję danych audytu
 * (`wykonajRetencje` z `functions/api/audit/_retencja.ts`, zero kopii logiki): PDF w R2 po 30 dniach,
 * lead z audytu po 12 miesiącach, adres strony po terminie `website_retain_until` (90 dni; bez terminu:
 * zapis leada + 90 dni, MIX-2501).
 * Kasowanie tylko przy `AUDIT_RETENCJA_KASUJ` = `tak` (ta sama bramka co endpoint
 * `/api/audit/retencja`; wartość ustawia człowiek przy wgraniu), inaczej tryb próbny (tylko liczy).
 * Pomiar i retencja mają osobne try/catch: błąd jednego nie blokuje drugiego.
 *
 * MIX-2531 (spec Z11): na końcu ten sam cron zwija zdarzenia zdrowia audytu (ostatnie 7 pełnych
 * dób UTC) i robi ich retencję (zdarzenia 30 dni, zwinięcia 365 dni), `zdrowieCyklu` →
 * functions/api/audit/_zdrowie.ts. Własny try/catch; Preview bez DB = pominięcie.
 */
import { fetchPSI } from '../../functions/api/audit/_psi';
import {
  calculateScore,
  kategorieAudytu,
  scrapePage,
  type BramkaPomiaru,
} from '../../functions/api/audit/_pomiar';
import { adresHttp, ocenPrzekierowanie } from '../../functions/api/audit/_naglowkiBezpieczenstwa';
import {
  KLUCZ_WYNIKU_MM,
  TTL_WYNIKU_MM_S,
  zbudujWpis,
  type WpisWynikuMm,
} from '../../functions/api/audit/_wynikMm';
import { kvPut } from '../../functions/api/_shared/kv';
import { wykonajRetencje, type WynikRetencji } from '../../functions/api/audit/_retencja';
import { cyklZdrowia } from '../../functions/api/audit/_zdrowie';

/** Mierzony adres (stały, strona główna). */
export const CEL_POMIARU = 'https://mixturemarketing.pl/';
/** Hosty, na które wolno skoczyć przy przekierowaniu (www ↔ bez www); inne = odmowa. */
const HOSTY_CELU: ReadonlySet<string> = new Set(['mixturemarketing.pl', 'www.mixturemarketing.pl']);
const MAX_PRZEKIEROWAN = 3;
const BUDZET_PROBY_HTTP_MS = 3_000;

export interface Env {
  /** Sekret (wrangler secret put): klucz PageSpeed Insights, ta sama nazwa co w Pages. */
  GOOGLE_BACKEND_KEY: string;
  /** KV `CACHE`: ta sama przestrzeń co Pages. */
  CACHE: KVNamespace;
  /** D1 `DB` (MIX-2498): ta sama baza co Pages; tylko w Workerze głównym (Preview bez wiązania). */
  DB?: D1Database;
  /** R2 `FILES` (MIX-2498): ten sam kubełek co Pages (raporty PDF `audit/…`). */
  FILES?: R2Bucket;
  /** `tak` = retencja kasuje; każda inna wartość albo brak = tryb próbny. */
  AUDIT_RETENCJA_KASUJ?: string;
}

export type WynikCyklu =
  { zapisano: true; wpis: WpisWynikuMm } | { zapisano: false; powod: string };

/**
 * Bramka na jeden stały host: nasz host jest na liście własnych hostów publicznego audytu
 * (tam odrzucany), więc dobowy pomiar używa własnej, węższej bramki: tylko https na hosty z
 * HOSTY_CELU, ręczne przekierowania, najwyżej MAX_PRZEKIEROWAN.
 */
export const bramkaCelu: BramkaPomiaru = {
  async pobierz(url, init, f) {
    let aktualny = url;
    for (let skok = 0; skok <= MAX_PRZEKIEROWAN; skok++) {
      const u = new URL(aktualny);
      if (u.protocol !== 'https:' || !HOSTY_CELU.has(u.hostname)) {
        throw new Error('pomiar: adres poza mierzonym hostem');
      }
      const res = await f(aktualny, { ...init, redirect: 'manual' });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        res.body?.cancel().catch(() => {});
        aktualny = new URL(loc, aktualny).toString();
        continue;
      }
      return res;
    }
    throw new Error('pomiar: za dużo przekierowań');
  },
  async probaHttp(url, f, init) {
    const httpUrl = adresHttp(url);
    if (!httpUrl || !HOSTY_CELU.has(new URL(httpUrl).hostname)) return 'nie_zmierzono';
    try {
      const res = await f(httpUrl, {
        ...init,
        redirect: 'manual',
        signal: AbortSignal.timeout(BUDZET_PROBY_HTTP_MS),
      });
      res.body?.cancel().catch(() => {});
      return ocenPrzekierowanie(res.status, res.headers.get('location'), httpUrl);
    } catch {
      return 'nie_zmierzono';
    }
  },
};

/** Nazwa błędu bez treści komunikatu (komunikat fetch mógłby zawierać adres z kluczem). */
const nazwaBledu = (e: unknown) => (e instanceof Error ? e.name : 'blad');

/** Jeden cykl pomiaru: mierzy, a przy komplecie liczb zapisuje wpis w KV. Nie rzuca. */
export async function zmierzIZapisz(env: Env, teraz: Date = new Date()): Promise<WynikCyklu> {
  const [psiRes, scrapeRes] = await Promise.allSettled([
    fetchPSI(CEL_POMIARU, env.GOOGLE_BACKEND_KEY),
    scrapePage(CEL_POMIARU, bramkaCelu, true),
  ]);
  if (psiRes.status === 'rejected') {
    return { zapisano: false, powod: `psi: wyjątek ${nazwaBledu(psiRes.reason)}` };
  }
  const psi = psiRes.value;
  if (!psi?.lighthouseResult) return { zapisano: false, powod: 'psi: brak wyniku Lighthouse' };
  if (scrapeRes.status === 'rejected') {
    return { zapisano: false, powod: `scrape: wyjątek ${nazwaBledu(scrapeRes.reason)}` };
  }
  const scrape = scrapeRes.value;
  const kategorie = kategorieAudytu(psi, scrape.security_headers);
  // Ta sama funkcja wyniku co dla odwiedzającego (run_audit); scrape się udał, więc nie jest
  // to wynik częściowy. Reputacja (Places) nie wchodzi do wyniku ogólnego.
  const { client } = calculateScore({
    url: CEL_POMIARU,
    scrape,
    scrapeOk: true,
    performance: psi,
    reputation: null,
  });
  const wpis = zbudujWpis(client.total_score, kategorie, teraz);
  if (!wpis) return { zapisano: false, powod: 'brak kompletu liczb 0–100' };
  const ok = await kvPut(env.CACHE, KLUCZ_WYNIKU_MM, JSON.stringify(wpis), {
    expirationTtl: TTL_WYNIKU_MM_S,
  });
  return ok ? { zapisano: true, wpis } : { zapisano: false, powod: 'zapis KV nieudany' };
}

export type WynikRetencjiCyklu =
  { wykonano: true; wynik: WynikRetencji } | { wykonano: false; powod: string };

/**
 * Jedno przejście retencji z crona. Nie rzuca. Brak wiązania `DB` (Worker Preview) = pominięcie.
 * Błąd D1/R2 = log z samą nazwą błędu (komunikat D1 mógłby nieść dane wiersza); D1 batch
 * (lead + kolejka Lineara) jest transakcją, więc zostaje tylko to, co D1 już zatwierdził.
 */
export async function retencjaCyklu(
  env: Env,
  teraz: number = Date.now(),
): Promise<WynikRetencjiCyklu> {
  if (!env.DB) {
    console.warn('[audyt:retencja] pominięta: brak DB');
    return { wykonano: false, powod: 'brak DB' };
  }
  try {
    const wynik = await wykonajRetencje(
      { DB: env.DB, FILES: env.FILES },
      { proba: env.AUDIT_RETENCJA_KASUJ !== 'tak', teraz },
    );
    return { wykonano: true, wynik };
  } catch (e) {
    const powod = `błąd: ${nazwaBledu(e)}`;
    console.error(`[audyt:retencja] ${powod}`);
    return { wykonano: false, powod };
  }
}

export type WynikZdrowiaCyklu =
  | { wykonano: true; doby: number; usuniete: { zdarzenia: number; doby: number } }
  | { wykonano: false; powod: string };

/** Zwinięcie dobowe i retencja zdrowia audytu (Z11). Nie rzuca; log tylko z liczbami. */
export async function zdrowieCyklu(
  env: Env,
  teraz: number = Date.now(),
): Promise<WynikZdrowiaCyklu> {
  if (!env.DB) {
    console.warn('[audyt:zdrowie] pominięte: brak DB');
    return { wykonano: false, powod: 'brak DB' };
  }
  try {
    const w = await cyklZdrowia(env.DB, teraz);
    console.log(
      `[audyt:zdrowie] doby ${w.doby.length}, usunięte zdarzenia ${w.usuniete.zdarzenia}, doby ${w.usuniete.doby}`,
    );
    return { wykonano: true, doby: w.doby.length, usuniete: w.usuniete };
  } catch (e) {
    const powod = `błąd: ${nazwaBledu(e)}`;
    console.error(`[audyt:zdrowie] ${powod}`);
    return { wykonano: false, powod };
  }
}

export default {
  async scheduled(_controller, env) {
    try {
      const w = await zmierzIZapisz(env);
      if (w.zapisano) console.log(`[wynik-mm] zapisano: wynik ${w.wpis.total_score}`);
      else console.error(`[wynik-mm] bez zapisu: ${w.powod}`);
    } catch (e) {
      console.error(`[wynik-mm] błąd: ${nazwaBledu(e)}`);
    }
    // Niezależnie od wyniku pomiaru (MIX-2498); retencjaCyklu ma własny try/catch.
    await retencjaCyklu(env);
    // MIX-2531 (Z11): własny try/catch w zdrowieCyklu.
    await zdrowieCyklu(env);
  },
} satisfies ExportedHandler<Env>;
