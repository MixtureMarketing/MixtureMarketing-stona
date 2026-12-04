/**
 * Audyt na żywo Z13 (MIX-2532, spec MIX-1315 sekcja 7, decyzja P7 = B, P8 = A): „Gdzie jesteś
 * w Google” na Google Places Text Search. Bez handlerów → nie tworzy trasy (handler:
 * gdzie_w_google.ts).
 *
 * Zasady:
 * - Tylko serwer. Klucz wyłącznie ze zmiennej `GOOGLE_PLACES_KEY`; idzie tylko w nagłówku do
 *   Google, nigdy w odpowiedzi ani w logu (błędy Google zamieniamy na kod z zamkniętej listy).
 * - Najwyżej 3 zapytania Text Search („hasło + miasto”) równolegle; każde z własnym limitem
 *   czasu PLACES_TIMEOUT_MS, więc całość ≤ 8 s.
 * - K3: jedyny dozwolony adres wychodzący to PLACES_TEXT_SEARCH_URL (allowlista w `placesFetch`).
 * - A15: dzienny budżet zapytań Places (PLACES_DZIENNY_BUDZET, zmiana bez wdrożenia:
 *   `AUDIT_PLACES_DAILY_BUDGET`, odczyt w `budzetPlacesZEnv`: „0” = 0, zła wartość = 0). MIX-2586 (K3): licznik w D1 `rate_counters` (migracja 0010),
 *   rezerwacja JEDNĄ atomową instrukcją (BUDZET_SQL) „całość albo nic”: 299/300 + 3 hasła = odmowa
 *   i licznik bez zmian (wcześniej KV: odczyt-zapis bez atomowości, jednostka zużyta bez zapytania).
 *   Fail-closed: brak D1, błąd, timeout albo wynik spoza kształtu = brak zapytania.
 * - MIX-2586 (K3): „jedno sprawdzenie na audyt” też jedną instrukcją D1 (UZYCIE_SQL, ON CONFLICT
 *   DO NOTHING): z dwóch równoległych żądań z tym samym audit_id przechodzi dokładnie jedno.
 * - ZASADY CACHE PLACES (MIX-2586 K4, obowiązują przed włączeniem; egzekwuje kod niżej i testy):
 *   1. TTL 24 h (spec sekcja 7): `expirationTtl` w KV = PLACES_CACHE_TTL_S i sprawdzenie wieku
 *      przy odczycie (starszy, z przyszłości albo uszkodzony wpis = pudło).
 *   2. Klucz = PREFIKS_CACHE + SHA-256 z znormalizowanych (normalizujNazwe: małe litery, bez
 *      diakrytyków i interpunkcji) miasta i hasła, rozdzielonych znakiem spoza normalizacji, więc
 *      „a b”+„c” ≠ „a”+„b c”. W kluczu jest tylko skrót hex: żadnego tekstu z formularza.
 *   3. Nazwy firmy NIE ma w kluczu ani w wartości: lista Google dla „hasło + miasto” nie zależy od
 *      firmy (pozycję firmy liczymy po odczycie), a nazwa firmy bywa imieniem i nazwiskiem (dane
 *      osobowe). Brak też audit_id, IP, adresu strony.
 *   4. Wartość: tylko pola PLACES_POLA_CACHE (id miejsca, nazwa, ocena, liczba opinii) i czas
 *      zapisu. Bez adresów, zdjęć, treści opinii, współrzędnych.
 *   5. Trafienie w cache = 0 zapytań i 0 jednostek budżetu.
 */
import { COUNTER_TIMEOUT_MS, RETENTION_SEC, type CounterDb } from '../_shared/gateCounter';

/** Jedyny adres, do którego ten moduł wysyła żądania (K3). */
export const PLACES_TEXT_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
/** Limit czasu jednego zapytania; zapytania idą równolegle, więc to też limit całości (K1). */
export const PLACES_TIMEOUT_MS = 8_000;
/** A15: domyślny dzienny budżet wszystkich zapytań Places z audytu (spec: np. 300 na dobę). */
export const PLACES_DZIENNY_BUDZET = 300;

/**
 * MIX-2727 (uwaga U3 werdyktu MIX-2586): dzienny budżet Places z env `AUDIT_PLACES_DAILY_BUDGET`.
 * - brak zmiennej albo pusty tekst = domyślne PLACES_DZIENNY_BUDZET (300);
 * - „0” = 0 zapytań (Places wyłączone na dobę; trafienia w cache dalej działają);
 * - nieujemna liczba całkowita zapisana cyframi = ta liczba;
 * - cokolwiek innego („-5”, „abc”, „ 300”, „1.5”) = fail-closed 0 i JEDNA linia logu.
 * Nigdy nie wraca po cichu do 300 przy złej wartości (wcześniej `envInt` dawał 300 dla „0” i „-5”).
 */
export function budzetPlacesZEnv(v: unknown): number {
  if (v === undefined || v === null || v === '') return PLACES_DZIENNY_BUDZET;
  if (typeof v === 'string' && /^[0-9]+$/.test(v) && Number.isSafeInteger(Number(v))) {
    return Number(v);
  }
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return v;
  console.error('[places] AUDIT_PLACES_DAILY_BUDGET: zła wartość, budżet 0 (fail-closed)');
  return 0;
}
/** Czas życia wpisu cache Places (sekundy): 24 h. */
export const PLACES_CACHE_TTL_S = 86_400;
/** Pola miejsca, które wolno nam zapisać w cache (i jedyne, o które pytamy Google). */
export const PLACES_POLA_CACHE = ['id', 'nazwa', 'ocena', 'opinie'] as const;
/** Field mask Text Search: tylko pola z PLACES_POLA_CACHE. */
export const PLACES_FIELD_MASK =
  'places.id,places.displayName,places.rating,places.userRatingCount';
/** Ile miejsc z listy bierzemy pod uwagę (pozycja firmy w top 20). */
export const PLACES_TOP = 20;
export const ZRODLO_PLACES = 'dane: Google Maps';

/** A15: limity długości wejścia. */
export const MAKS_HASEL = 3;
export const MAKS_DL_HASLA = 60;
export const MAKS_DL_FIRMY = 80;
export const MAKS_DL_MIASTA = 40;

/** v2 (MIX-2586): klucz z miasta i hasła rozdzielonych SEPARATOR_CACHE (v1 sklejał spacją). */
export const PREFIKS_CACHE = 'places:ts:v2:';
/** Znak spoza wyniku normalizujNazwe ([a-z0-9 ]), więc nie występuje w żadnej części klucza. */
export const SEPARATOR_CACHE = '|';
/** Klucz dziennego budżetu w D1 `rate_counters` (+ doba UTC). */
export const PREFIKS_BUDZETU = 'places:day:';
/** Klucz „jedno sprawdzenie na audyt” w D1 `rate_counters` (+ audit_id, 64 znaki hex). */
export const PREFIKS_UZYCIA = 'places:audyt:';

export interface Miejsce {
  id: string;
  nazwa: string;
  ocena: number | null;
  opinie: number | null;
}

export interface WejscieGdzie {
  firma: string;
  miasto: string;
  hasla: string[];
}

export interface WynikHasla {
  haslo: string;
  /** Miejsce firmy na liście (1–20) albo null (poza top 20). */
  pozycja: number | null;
  konkurenci: Array<{ nazwa: string; ocena: number | null; opinie: number | null }>;
  /** true = zapytanie nie udało się (timeout, błąd Google, budżet); bez szczegółów. */
  niedostepne?: true;
}

/** Przełącznik serwera: wyłącznie `AUDIT_PLACES` równe „1”. Inna wartość albo brak = wyłączony. */
export const placesWlaczone = (env: { AUDIT_PLACES?: string }): boolean => env.AUDIT_PLACES === '1';

const tekst = (v: unknown, maks: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t.length >= 1 && t.length <= maks ? t : null;
};

/** A15: walidacja wejścia; null = 400. Firma ≤ 80, miasto ≤ 40, 1–3 hasła po ≤ 60 znaków. */
export function walidujWejscie(body: unknown): WejscieGdzie | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const firma = tekst(b.firma, MAKS_DL_FIRMY);
  const miasto = tekst(b.miasto, MAKS_DL_MIASTA);
  if (!firma || !miasto || !Array.isArray(b.hasla)) return null;
  if (b.hasla.length < 1 || b.hasla.length > MAKS_HASEL) return null;
  const hasla: string[] = [];
  for (const h of b.hasla) {
    const t = tekst(h, MAKS_DL_HASLA);
    if (!t) return null;
    if (!hasla.some((x) => x.toLowerCase() === t.toLowerCase())) hasla.push(t);
  }
  return { firma, miasto, hasla };
}

/** Normalizacja nazwy do porównań: małe litery, bez znaków diakrytycznych i interpunkcji. */
export function normalizujNazwe(s: string): string {
  return s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Miejsce firmy na liście: pierwsza pozycja, której nazwa zawiera nazwę firmy (albo odwrotnie). */
export function pozycjaFirmy(miejsca: Miejsce[], firma: string): number | null {
  const f = normalizujNazwe(firma);
  if (!f) return null;
  const i = miejsca.slice(0, PLACES_TOP).findIndex((m) => {
    const n = normalizujNazwe(m.nazwa);
    return n.length > 0 && (n.includes(f) || f.includes(n));
  });
  return i < 0 ? null : i + 1;
}

/** Wynik hasła: pozycja firmy i 3 pierwszych konkurentów (bez samej firmy). */
export function wynikHasla(haslo: string, miejsca: Miejsce[], firma: string): WynikHasla {
  const pozycja = pozycjaFirmy(miejsca, firma);
  const konkurenci = miejsca
    .slice(0, PLACES_TOP)
    .filter((_, i) => pozycja === null || i !== pozycja - 1)
    .slice(0, 3)
    .map((m) => ({ nazwa: m.nazwa, ocena: m.ocena, opinie: m.opinie }));
  return { haslo, pozycja, konkurenci };
}

/** Odpowiedź Text Search → lista miejsc wyłącznie z dozwolonymi polami (allowlista, nie wykluczenia). */
export function miejscaZOdpowiedzi(data: unknown): Miejsce[] {
  const places = (data as { places?: unknown } | null)?.places;
  if (!Array.isArray(places)) return [];
  const out: Miejsce[] = [];
  for (const p of places.slice(0, PLACES_TOP)) {
    if (!p || typeof p !== 'object') continue;
    const r = p as Record<string, unknown>;
    const dn = r.displayName as { text?: unknown } | undefined;
    const nazwa = typeof dn?.text === 'string' ? dn.text.slice(0, 200) : '';
    const id = typeof r.id === 'string' ? r.id.slice(0, 300) : '';
    if (!nazwa) continue;
    out.push({
      id,
      nazwa,
      ocena: typeof r.rating === 'number' && Number.isFinite(r.rating) ? r.rating : null,
      opinie:
        typeof r.userRatingCount === 'number' && Number.isInteger(r.userRatingCount)
          ? r.userRatingCount
          : null,
    });
  }
  return out;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class PlacesError extends Error {
  constructor(public kod: 'adres' | 'http' | 'timeout' | 'siec') {
    super(`places: ${kod}`);
    this.name = 'PlacesError';
  }
}

/**
 * K3: fetch z allowlistą: wyłącznie POST na PLACES_TEXT_SEARCH_URL. Każdy inny adres = wyjątek
 * PRZED wysłaniem żądania (0 żądań do innych dostawców).
 */
export function placesFetch(fetchImpl: FetchLike): FetchLike {
  return (input, init) => {
    let u: URL;
    try {
      u = new URL(input);
    } catch {
      return Promise.reject(new PlacesError('adres'));
    }
    if (u.href !== PLACES_TEXT_SEARCH_URL) return Promise.reject(new PlacesError('adres'));
    return fetchImpl(u.href, init);
  };
}

/** Jedno zapytanie Text Search z limitem czasu; błąd Google = PlacesError bez treści odpowiedzi. */
export async function szukajMiejsc(
  zapytanie: string,
  klucz: string,
  fetchImpl: FetchLike,
  timeoutMs: number = PLACES_TIMEOUT_MS,
): Promise<Miejsce[]> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new PlacesError('timeout'));
    }, timeoutMs);
  });
  try {
    const zadanie = (async () => {
      let res: Response;
      try {
        res = await placesFetch(fetchImpl)(PLACES_TEXT_SEARCH_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': klucz,
            'X-Goog-FieldMask': PLACES_FIELD_MASK,
          },
          body: JSON.stringify({
            textQuery: zapytanie,
            languageCode: 'pl',
            regionCode: 'PL',
            pageSize: PLACES_TOP,
          }),
          signal: ctrl.signal,
        });
      } catch (e) {
        throw e instanceof PlacesError ? e : new PlacesError('siec');
      }
      if (!res.ok) throw new PlacesError('http');
      let data: unknown;
      try {
        data = await res.json();
      } catch {
        throw new PlacesError('http');
      }
      return miejscaZOdpowiedzi(data);
    })();
    return await Promise.race([zadanie, limit]);
  } finally {
    clearTimeout(timer);
  }
}

// ---------- A15 + K3: dzienny budżet i jedno sprawdzenie (D1, atomowo) ----------

export const kluczBudzetu = (now: Date) => `${PREFIKS_BUDZETU}${now.toISOString().slice(0, 10)}`;

/**
 * Rezerwacja „całość albo nic” jedną instrukcją: nowy wiersz = `ile`; istniejący rośnie o `ile`
 * TYLKO gdy zapisana wartość jest nieujemną liczbą całkowitą i wynik ≤ limit (WHERE przy
 * DO UPDATE; uszkodzony wiersz = odmowa, nie „0”). Brak zwróconego wiersza = odmowa, licznik bez
 * zmian. Parametry: k, ile, win, exp, limit. D1 wykonuje instrukcje po kolei, więc dwa
 * równoległe żądania nie przekroczą limitu razem. MIX-2727 (U2 werdyktu MIX-2586): także
 * PIERWSZE wstawienie pilnuje limitu w SQL (INSERT … SELECT … WHERE 1 ≤ ile ≤ limit), więc
 * ile = 4 przy limicie 3 nie tworzy wiersza nawet bez warunku `ile > limit` w JS.
 */
export const BUDZET_SQL = `INSERT INTO rate_counters (k, n, win, exp)
SELECT ?1, ?2, ?3, ?4 WHERE ?2 >= 1 AND ?2 <= ?5
ON CONFLICT(k) DO UPDATE SET n = rate_counters.n + excluded.n
WHERE typeof(rate_counters.n) = 'integer' AND rate_counters.n >= 0
  AND rate_counters.n + excluded.n <= ?5
RETURNING n`;

/** Pierwsze użycie audit_id wstawia wiersz i zwraca go; każde następne = brak wiersza. */
export const UZYCIE_SQL = `INSERT INTO rate_counters (k, n, win, exp) VALUES (?, 1, ?, ?)
ON CONFLICT(k) DO NOTHING
RETURNING n`;

export const ZWOLNIJ_SQL = 'DELETE FROM rate_counters WHERE k = ?';

function zLimitemCzasu<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout licznika')), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

const dobaSek = (now: Date) => Math.floor(now.getTime() / 86_400_000) * 86_400;

/**
 * Rezerwuje `ile` zapytań z dziennego budżetu (doba UTC). true = wolno wysłać wszystkie;
 * false = brak miejsca na CAŁOŚĆ albo licznik nieczytelny (fail-closed: wtedy 0 zapytań).
 */
export async function zarezerwujBudzet(
  db: CounterDb | undefined,
  ile: number,
  limit: number,
  now: Date = new Date(),
): Promise<boolean> {
  if (!db) return false;
  if (!Number.isInteger(ile) || ile < 1 || !Number.isInteger(limit) || ile > limit) return false;
  const win = dobaSek(now);
  try {
    const row = await zLimitemCzasu(
      db
        .prepare(BUDZET_SQL)
        .bind(kluczBudzetu(now), ile, win, win + RETENTION_SEC, limit)
        .first<Record<string, unknown>>(),
      COUNTER_TIMEOUT_MS,
    );
    if (row === null) return false;
    const n = row?.n;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < ile || n > limit) {
      throw new Error('uszkodzony licznik');
    }
    return true;
  } catch (e) {
    console.error(
      `[places] budżet: licznik nieczytelny (${e instanceof Error ? e.message : 'błąd'})`,
    );
    return false;
  }
}

/**
 * K3: zajmuje jedyne sprawdzenie audytu. 'pierwsze' = wolno pytać; 'uzyte' = ktoś już zajął
 * (także równolegle); 'blad' = D1 niedostępne (wołający odmawia 503, bez zapytań).
 */
export async function zajmijSprawdzenie(
  db: CounterDb | undefined,
  auditId: string,
  now: Date = new Date(),
): Promise<'pierwsze' | 'uzyte' | 'blad'> {
  if (!db) return 'blad';
  const sek = Math.floor(now.getTime() / 1000);
  try {
    const row = await zLimitemCzasu(
      db
        .prepare(UZYCIE_SQL)
        .bind(`${PREFIKS_UZYCIA}${auditId}`, sek, sek + RETENTION_SEC)
        .first<Record<string, unknown>>(),
      COUNTER_TIMEOUT_MS,
    );
    if (row === null) return 'uzyte';
    return row?.n === 1 ? 'pierwsze' : 'blad';
  } catch {
    console.error('[places] jedno sprawdzenie: licznik nieczytelny');
    return 'blad';
  }
}

/**
 * Zwalnia sprawdzenie, gdy nie wysłano żadnego zapytania (odmowa budżetu): 429 nie zjada jedynego
 * sprawdzenia audytu. Błąd = sprawdzenie zostaje zajęte (kierunek bezpieczny: mniej zapytań).
 */
export async function zwolnijSprawdzenie(db: CounterDb, auditId: string): Promise<void> {
  try {
    await zLimitemCzasu(
      db.prepare(ZWOLNIJ_SQL).bind(`${PREFIKS_UZYCIA}${auditId}`).run(),
      COUNTER_TIMEOUT_MS,
    );
  } catch {
    console.error('[places] jedno sprawdzenie: zwolnienie nieudane');
  }
}

// ---------- K4: cache ----------

interface WpisCache {
  zapisano: number;
  miejsca: Miejsce[];
}

/** K4 zasada 2: skrót znormalizowanego miasta i hasła; firma, audit_id i IP nie wchodzą. */
export async function kluczCache(miasto: string, haslo: string): Promise<string> {
  const dane = new TextEncoder().encode(
    `${normalizujNazwe(miasto)}${SEPARATOR_CACHE}${normalizujNazwe(haslo)}`,
  );
  const hash = await crypto.subtle.digest('SHA-256', dane);
  const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${PREFIKS_CACHE}${hex}`;
}

type KvCache = Pick<KVNamespace, 'get' | 'put'>;

/** Lista z cache, gdy wpis ma ≤ 24 h; starszy, uszkodzony albo błąd KV = brak (null). */
export async function czytajCache(
  kv: KvCache | undefined,
  klucz: string,
  nowMs: number,
): Promise<Miejsce[] | null> {
  if (!kv) return null;
  let wpis: WpisCache | null;
  try {
    wpis = (await kv.get(klucz, 'json')) as WpisCache | null;
  } catch {
    return null;
  }
  if (!wpis || typeof wpis.zapisano !== 'number' || !Array.isArray(wpis.miejsca)) return null;
  const wiek = nowMs - wpis.zapisano;
  if (wiek < 0 || wiek > PLACES_CACHE_TTL_S * 1000) return null;
  return miejscaZOdpowiedzi({
    places: wpis.miejsca.map((m) => ({
      id: m?.id,
      displayName: { text: m?.nazwa },
      rating: m?.ocena,
      userRatingCount: m?.opinie,
    })),
  });
}

/** Zapis listy (tylko pola z PLACES_POLA_CACHE) na 24 h; błąd KV nie psuje wyniku. */
export async function zapiszCache(
  kv: KvCache | undefined,
  klucz: string,
  miejsca: Miejsce[],
  nowMs: number,
): Promise<void> {
  if (!kv) return;
  const wpis: WpisCache = {
    zapisano: nowMs,
    miejsca: miejsca.map((m) => ({ id: m.id, nazwa: m.nazwa, ocena: m.ocena, opinie: m.opinie })),
  };
  try {
    await kv.put(klucz, JSON.stringify(wpis), { expirationTtl: PLACES_CACHE_TTL_S });
  } catch {
    console.error('[places] cache: zapis nieudany');
  }
}

// ---------- całość ----------

export interface ZaleznosciGdzie {
  /** Cache list (KV, 24 h). */
  kv: KvCache | undefined;
  /** D1 z tabelą `rate_counters`: dzienny budżet (atomowo). */
  db: CounterDb | undefined;
  klucz: string;
  budzet: number;
  fetchImpl: FetchLike;
  now?: Date;
}

/** `zapytania` = liczba żądań wysłanych do Google (koszt Z11); trafienia w cache się nie liczą. */
export type WynikGdzie =
  { ok: true; hasla: WynikHasla[]; zapytania: number } | { ok: false; powod: 'budzet' };

/**
 * Wynik dla wszystkich haseł: najpierw cache (≤ 24 h), potem budżet dla brakujących (całość albo
 * nic), potem równoległe zapytania. Odmowa budżetu = 0 zapytań i `powod: 'budzet'` (429).
 */
export async function gdzieWGoogle(wejscie: WejscieGdzie, z: ZaleznosciGdzie): Promise<WynikGdzie> {
  const now = z.now ?? new Date();
  const nowMs = now.getTime();
  const pozycje = await Promise.all(
    wejscie.hasla.map(async (haslo) => {
      const zapytanie = `${haslo} ${wejscie.miasto}`;
      const klucz = await kluczCache(wejscie.miasto, haslo);
      return { haslo, zapytanie, klucz, zCache: await czytajCache(z.kv, klucz, nowMs) };
    }),
  );
  const doPobrania = pozycje.filter((p) => p.zCache === null);
  if (doPobrania.length > 0 && !(await zarezerwujBudzet(z.db, doPobrania.length, z.budzet, now))) {
    return { ok: false, powod: 'budzet' };
  }
  let zapytania = 0;
  const wyniki = await Promise.allSettled(
    pozycje.map(async (p) => {
      if (p.zCache) return p.zCache;
      zapytania++;
      const miejsca = await szukajMiejsc(p.zapytanie, z.klucz, z.fetchImpl);
      await zapiszCache(z.kv, p.klucz, miejsca, nowMs);
      return miejsca;
    }),
  );
  return {
    ok: true,
    zapytania,
    hasla: wyniki.map((w, i) => {
      const haslo = pozycje[i].haslo;
      if (w.status === 'fulfilled') return wynikHasla(haslo, w.value, wejscie.firma);
      console.error(
        `[places] hasło ${i + 1}: ${w.reason instanceof PlacesError ? w.reason.kod : 'błąd'}`,
      );
      return { haslo, pozycja: null, konkurenci: [], niedostepne: true };
    }),
  };
}
