/**
 * MIX-2531 (SPEC-MIX-1315 Z11): pomiar zdrowia audytu na żywo.
 *
 * - Zdarzenie: każdy przebieg audytu, który przeszedł Turnstile (run_audit), zapisuje JEDEN wiersz
 *   w D1 `audyt_zdrowie` z polami z allowlisty `KLUCZE_ZDARZENIA`: czas, wynik (ok / psi_error /
 *   timeout / refused), czas trwania, liczba wywołań PSI i Places. Bez adresu, IP, e-maila.
 *   Żądania odrzucone przed Turnstile (kształt adresu, własny host, zły token) nie są przebiegiem
 *   i nie zapisują nic (inaczej każdy spam = zapis D1).
 * - Zwinięcie dobowe (doba UTC) w `audyt_zdrowie_dzien`: przebiegi, % błędów PSI (psi_error +
 *   timeout wśród przebiegów, które wołały PSI), p95 czasu, koszt (PSI 0 USD, Places
 *   `CENA_PLACES_USD` za wywołanie). Liczy cron `workers/wynik-mm` (ten sam co Z8 i Z14).
 * - Retencja: zdarzenia `RETENCJA_ZDARZEN_DNI` (30 dni), zwinięcia `RETENCJA_DNI_DNI` (365 dni).
 * - Raport tygodniowy: `/api/admin/zdrowie_audytu` (ostatnie 7 zwinięć + `psiErrorAbove5pct`).
 * Próg 5 % błędów PSI = sygnał do opcji B z sekcji 3 spec (ściśle powyżej 5,00 %).
 * - MIX-2586 (K2): zapytania Z13 („Gdzie jesteś w Google”, osobny endpoint po audycie) zapisują
 *   się w `audyt_zdrowie_places` (migracja 0013: czas + liczba zapytań) i zwinięcie doby dodaje je
 *   do `places_wywolania` i `koszt_usd`. Nie są przebiegiem (nie zmieniają przebiegów ani p95).
 */

export const WYNIKI_ZDROWIA = ['ok', 'psi_error', 'timeout', 'refused'] as const;
export type WynikZdrowia = (typeof WYNIKI_ZDROWIA)[number];

/** Allowlista pól zdarzenia (także kolumny INSERT). Nic poza tym nie trafia do D1. */
export const KLUCZE_ZDARZENIA = [
  'ts',
  'wynik',
  'czas_ms',
  'psi_wywolania',
  'places_wywolania',
] as const;

export interface ZdarzenieZdrowia {
  ts: number;
  wynik: WynikZdrowia;
  czas_ms: number;
  psi_wywolania: number;
  places_wywolania: number;
}

/** PSI w darmowym limicie (25 000 zapytań/dobę na klucz) = 0 USD. */
export const CENA_PSI_USD = 0;
/**
 * Places API (New): cena jednego wywołania. Pola rating/userRatingCount to SKU Enterprise;
 * przyjmujemy wyższą z dwóch dróg (Text Search Enterprise, 35 USD / 1000) bez darmowego limitu
 * miesięcznego, czyli górne oszacowanie. Do potwierdzenia w cenniku Google przed Z13.
 */
export const CENA_PLACES_USD = 0.035;
/** Próg błędów PSI w procentach; sygnał, gdy odsetek jest ŚCIŚLE większy. */
export const PROG_BLEDOW_PSI_PROC = 5;
export const RETENCJA_ZDARZEN_DNI = 30;
export const RETENCJA_DNI_DNI = 365;
/** Ile ostatnich pełnych dób przelicza każdy cron (nadrabia dobę, w której cron nie ruszył). */
export const DOBY_DO_PRZELICZENIA = 7;
export const DOBA_MS = 86_400_000;

/** Stan przebiegu wypełniany przez run_audit; `licz` = przebieg przeszedł Turnstile. */
export interface StanZdrowia {
  licz: boolean;
  wynik: WynikZdrowia;
  psi: number;
  places: number;
  /**
   * MIX-2531 r2: droga strumienia (Z7) oddaje odpowiedź przed końcem pomiaru; tu obietnica
   * linii końcowej strumienia, po której zapisuje się zdarzenie. Nie trafia do zdarzenia.
   */
  koniec?: Promise<unknown>;
}

export const nowyStanZdrowia = (): StanZdrowia => ({
  licz: false,
  wynik: 'refused',
  psi: 0,
  places: 0,
});

const calkowita = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;

/** Buduje zdarzenie WYŁĄCZNIE z pól allowlisty (wartości z zamkniętych typów). */
export function zdarzenieZdrowia(
  stan: StanZdrowia,
  start: number,
  koniec: number,
): ZdarzenieZdrowia {
  return {
    ts: koniec,
    wynik: WYNIKI_ZDROWIA.includes(stan.wynik) ? stan.wynik : 'refused',
    czas_ms: calkowita(koniec - start),
    psi_wywolania: calkowita(stan.psi),
    places_wywolania: calkowita(stan.places),
  };
}

type D1Like = Pick<D1Database, 'prepare'>;

/** Zapis zdarzenia. Fail-open: brak DB albo błąd D1 = false, audyt odpowiada bez zmian. */
export async function zapiszZdarzenie(
  db: D1Like | undefined,
  z: ZdarzenieZdrowia,
): Promise<boolean> {
  try {
    if (!db) return false;
    const kolumny = KLUCZE_ZDARZENIA.join(', ');
    const znaki = KLUCZE_ZDARZENIA.map(() => '?').join(', ');
    await db
      .prepare(`INSERT INTO audyt_zdrowie (${kolumny}) VALUES (${znaki})`)
      .bind(...KLUCZE_ZDARZENIA.map((k) => z[k]))
      .run();
    return true;
  } catch {
    return false;
  }
}

/**
 * K2: zapis liczby zapytań Z13 jednego sprawdzenia. Fail-open (wynik dla odwiedzającego bez
 * zmian), ale głośno: błąd = linia w logu, bo brak zapisu zaniża koszt.
 */
export async function zapiszZapytaniaPlaces(
  db: D1Like | undefined,
  ts: number,
  zapytania: number,
): Promise<boolean> {
  const n = calkowita(zapytania);
  if (n < 1) return false;
  try {
    if (!db) throw new Error('brak DB');
    await db
      .prepare('INSERT INTO audyt_zdrowie_places (ts, zapytania) VALUES (?, ?)')
      .bind(calkowita(ts), n)
      .run();
    return true;
  } catch {
    console.error('[audyt:zdrowie] koszt Z13: zapis nieudany');
    return false;
  }
}

/** p95 metodą najbliższej rangi: element nr ceil(0,95·n) (licząc od 1) listy posortowanej. */
export function p95(czasy: readonly number[]): number | null {
  if (czasy.length === 0) return null;
  const posortowane = [...czasy].sort((a, b) => a - b);
  const ranga = Math.ceil(0.95 * posortowane.length);
  return posortowane[ranga - 1];
}

/** Odsetek błędów zaokrąglony do 2 miejsc; brak przebiegów z PSI = null (nie 0 %). */
export function procentBledow(bledy: number, wszystkie: number): number | null {
  if (!(wszystkie > 0)) return null;
  return Math.round((bledy / wszystkie) * 10_000) / 100;
}

/** Sygnał opcji B: odsetek ŚCIŚLE powyżej 5 % (5,00 % = jeszcze nie). */
export function powyzejProgu(proc: number | null): boolean {
  return proc !== null && proc > PROG_BLEDOW_PSI_PROC;
}

export const kosztUsd = (psi: number, places: number): number =>
  Math.round((psi * CENA_PSI_USD + places * CENA_PLACES_USD) * 10_000) / 10_000;

export interface ZwiniecieDnia {
  dzien: string;
  przebiegi: number;
  z_psi: number;
  bledy_psi: number;
  bledy_psi_proc: number | null;
  p95_ms: number | null;
  psi_wywolania: number;
  places_wywolania: number;
  koszt_usd: number;
}

/** Zwinięcie listy zdarzeń jednej doby (czyste, bez D1). */
export function policzDzien(
  dzien: string,
  zdarzenia: readonly Pick<
    ZdarzenieZdrowia,
    'wynik' | 'czas_ms' | 'psi_wywolania' | 'places_wywolania'
  >[],
  /** K2: zapytania Z13 tej doby (audyt_zdrowie_places); nie są przebiegami. */
  placesZ13 = 0,
): ZwiniecieDnia {
  let zPsi = 0;
  let bledy = 0;
  let psi = 0;
  let places = calkowita(placesZ13);
  for (const z of zdarzenia) {
    psi += z.psi_wywolania;
    places += z.places_wywolania;
    if (z.psi_wywolania > 0) {
      zPsi++;
      if (z.wynik === 'psi_error' || z.wynik === 'timeout') bledy++;
    }
  }
  return {
    dzien,
    przebiegi: zdarzenia.length,
    z_psi: zPsi,
    bledy_psi: bledy,
    bledy_psi_proc: procentBledow(bledy, zPsi),
    p95_ms: p95(zdarzenia.map((z) => z.czas_ms)),
    psi_wywolania: psi,
    places_wywolania: places,
    koszt_usd: kosztUsd(psi, places),
  };
}

export const dzienUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Suma zapytań Z13 w [od, do). Brak tabeli (migracja 0013 niewgrana) albo błąd = 0 i linia
 * w logu: zwinięcie PSI/p95 dalej działa; Places nie wolno włączyć bez 0013 (RAPORT-MIX-2586).
 */
async function sumaZ13(db: D1Like, od: number, doMs: number): Promise<number> {
  try {
    const w = await db
      .prepare(
        'SELECT COALESCE(SUM(zapytania), 0) AS n FROM audyt_zdrowie_places WHERE ts >= ? AND ts < ?',
      )
      .bind(od, doMs)
      .first<{ n: number }>();
    return calkowita(w?.n);
  } catch {
    console.error('[audyt:zdrowie] koszt Z13: odczyt nieudany (migracja 0013?)');
    return 0;
  }
}

/** Przelicza jedną dobę UTC z D1 i zapisuje (INSERT OR REPLACE, więc powtórka jest bezpieczna). */
export async function zwinDzien(db: D1Like, dzien: string, teraz: number): Promise<ZwiniecieDnia> {
  const od = Date.parse(`${dzien}T00:00:00.000Z`);
  const { results } = await db
    .prepare(
      'SELECT wynik, czas_ms, psi_wywolania, places_wywolania FROM audyt_zdrowie WHERE ts >= ? AND ts < ?',
    )
    .bind(od, od + DOBA_MS)
    .all<Pick<ZdarzenieZdrowia, 'wynik' | 'czas_ms' | 'psi_wywolania' | 'places_wywolania'>>();
  const z = policzDzien(dzien, results ?? [], await sumaZ13(db, od, od + DOBA_MS));
  await db
    .prepare(
      `INSERT OR REPLACE INTO audyt_zdrowie_dzien
        (dzien, przebiegi, z_psi, bledy_psi, bledy_psi_proc, p95_ms, psi_wywolania, places_wywolania, koszt_usd, policzono)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      z.dzien,
      z.przebiegi,
      z.z_psi,
      z.bledy_psi,
      z.bledy_psi_proc,
      z.p95_ms,
      z.psi_wywolania,
      z.places_wywolania,
      z.koszt_usd,
      new Date(teraz).toISOString(),
    )
    .run();
  return z;
}

/** Retencja: zdarzenia starsze niż 30 dni, zwinięcia starsze niż 365 dni. */
export async function retencjaZdrowia(
  db: D1Like,
  teraz: number,
): Promise<{ zdarzenia: number; doby: number }> {
  const zd = await db
    .prepare('DELETE FROM audyt_zdrowie WHERE ts < ?')
    .bind(teraz - RETENCJA_ZDARZEN_DNI * DOBA_MS)
    .run();
  try {
    await db
      .prepare('DELETE FROM audyt_zdrowie_places WHERE ts < ?')
      .bind(teraz - RETENCJA_ZDARZEN_DNI * DOBA_MS)
      .run();
  } catch {
    console.error('[audyt:zdrowie] koszt Z13: retencja nieudana (migracja 0013?)');
  }
  const dd = await db
    .prepare('DELETE FROM audyt_zdrowie_dzien WHERE dzien < ?')
    .bind(dzienUtc(teraz - RETENCJA_DNI_DNI * DOBA_MS))
    .run();
  return { zdarzenia: zd.meta?.changes ?? 0, doby: dd.meta?.changes ?? 0 };
}

/** Cykl crona: przelicza ostatnie pełne doby UTC (bez bieżącej), potem retencja. */
export async function cyklZdrowia(
  db: D1Like,
  teraz: number,
): Promise<{ doby: string[]; usuniete: { zdarzenia: number; doby: number } }> {
  const doby: string[] = [];
  for (let i = DOBY_DO_PRZELICZENIA; i >= 1; i--) {
    const dzien = dzienUtc(teraz - i * DOBA_MS);
    await zwinDzien(db, dzien, teraz);
    doby.push(dzien);
  }
  const usuniete = await retencjaZdrowia(db, teraz);
  return { doby, usuniete };
}

export interface RaportTygodniowy {
  rollups: ZwiniecieDnia[];
  psiErrorPct7d: number | null;
  psiErrorAbove5pct: boolean;
  progProc: number;
  kosztUsd7d: number;
}

/** Raport z ostatnich (najwyżej) 7 zwinięć, najnowsze pierwsze. */
export async function raportTygodniowy(db: D1Like): Promise<RaportTygodniowy> {
  const { results } = await db
    .prepare(
      `SELECT dzien, przebiegi, z_psi, bledy_psi, bledy_psi_proc, p95_ms, psi_wywolania,
              places_wywolania, koszt_usd
         FROM audyt_zdrowie_dzien ORDER BY dzien DESC LIMIT 7`,
    )
    .all<ZwiniecieDnia>();
  const rollups = results ?? [];
  let zPsi = 0;
  let bledy = 0;
  let koszt = 0;
  for (const r of rollups) {
    zPsi += r.z_psi;
    bledy += r.bledy_psi;
    koszt += r.koszt_usd;
  }
  const proc = procentBledow(bledy, zPsi);
  return {
    rollups,
    psiErrorPct7d: proc,
    psiErrorAbove5pct: powyzejProgu(proc),
    progProc: PROG_BLEDOW_PSI_PROC,
    kosztUsd7d: Math.round(koszt * 10_000) / 10_000,
  };
}
