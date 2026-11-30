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

export default {
  async scheduled(_controller, env) {
    const w = await zmierzIZapisz(env);
    if (w.zapisano) console.log(`[wynik-mm] zapisano: wynik ${w.wpis.total_score}`);
    else console.error(`[wynik-mm] bez zapisu: ${w.powod}`);
  },
} satisfies ExportedHandler<Env>;
