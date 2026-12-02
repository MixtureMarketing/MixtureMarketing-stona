/**
 * Wynik mixturemarketing.pl z dobowego pomiaru (MIX-2448, Z8, spec MIX-1315 E3a): wpis w KV
 * zapisuje Worker `workers/wynik-mm` (cron raz na dobę), a `run_audit` czyta go i dokłada do
 * odpowiedzi jako `data.mm` obok `data.client` — tylko przy fladze `AUDIT_NA_ZYWO=1`.
 * Plik z `_` nie tworzy trasy. Bez bindingów poza przekazanym KV.
 */
import { kvGetJson } from '../_shared/kv';
import type { KategorieAudytu } from './_pomiar';

/** Stały klucz wpisu w KV `CACHE` (ta sama przestrzeń co Pages). */
export const KLUCZ_WYNIKU_MM = 'audyt:wynik-mm:v1';
/**
 * Czas życia wpisu w KV (sekundy): 14 dni. Nie krócej niż ~7 dni: stary wpis ma być widoczny
 * jako „nieaktualny” (zasada A), a nie znikać po pierwszej nieudanej dobie.
 */
export const TTL_WYNIKU_MM_S = 14 * 86_400;
/** Wiek wpisu, powyżej którego wynik jest nieaktualny: 26 h (doba + 2 h zapasu na cron). */
export const LIMIT_AKTUALNOSCI_MS = 26 * 3_600_000;
/** Tolerancja zegara: wpis „z przyszłości” o więcej niż 5 min uznajemy za zepsuty. */
const TOLERANCJA_PRZYSZLOSCI_MS = 5 * 60_000;

/** Kształt wpisu w KV (wersja 1). */
export interface WpisWynikuMm {
  wersja: 1;
  /** Chwila pomiaru, ISO 8601 (UTC). */
  zmierzono: string;
  /** Wynik ogólny: ta sama funkcja (`calculateScore`) co dla odwiedzającego. */
  total_score: number;
  kategorie: KategorieAudytu;
}

/** To, co `run_audit` dokłada do odpowiedzi jako `data.mm`. */
export interface WynikMm {
  total_score: number;
  kategorie: KategorieAudytu;
  zmierzono: string;
  /** true = pomiar starszy niż LIMIT_AKTUALNOSCI_MS (26 h). */
  nieaktualny: boolean;
}

const liczba0do100 = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

/** Wpis do zapisu z wyniku pomiaru; null, gdy którakolwiek liczba nie jest 0–100. */
export function zbudujWpis(
  total_score: unknown,
  kategorie: KategorieAudytu | null,
  zmierzono: Date,
): WpisWynikuMm | null {
  if (!kategorie || !liczba0do100(total_score) || Number.isNaN(zmierzono.getTime())) return null;
  if (!Object.values(kategorie).every(liczba0do100)) return null;
  return {
    wersja: 1,
    zmierzono: zmierzono.toISOString(),
    total_score,
    kategorie: { ...kategorie },
  };
}

/**
 * Wpis z KV (zły kształt, zła wersja, data nieczytelna albo z przyszłości = null) jako wynik
 * z oznaczeniem aktualności. Wiek DOKŁADNIE 26 h jest jeszcze aktualny; nieaktualny dopiero > 26 h.
 */
export function interpretujWpis(v: unknown, teraz: Date): WynikMm | null {
  if (!v || typeof v !== 'object') return null;
  const w = v as Partial<WpisWynikuMm>;
  if (w.wersja !== 1 || typeof w.zmierzono !== 'string') return null;
  const t = Date.parse(w.zmierzono);
  if (Number.isNaN(t) || !liczba0do100(w.total_score)) return null;
  const k = w.kategorie;
  if (
    !k ||
    typeof k !== 'object' ||
    !liczba0do100(k.szybkosc) ||
    !liczba0do100(k.dostepnosc) ||
    !liczba0do100(k.seo) ||
    !liczba0do100(k.bezpieczenstwo)
  ) {
    return null;
  }
  const wiek = teraz.getTime() - t;
  if (wiek < -TOLERANCJA_PRZYSZLOSCI_MS) return null;
  return {
    total_score: w.total_score,
    kategorie: {
      szybkosc: k.szybkosc,
      dostepnosc: k.dostepnosc,
      seo: k.seo,
      bezpieczenstwo: k.bezpieczenstwo,
    },
    zmierzono: new Date(t).toISOString(),
    nieaktualny: wiek > LIMIT_AKTUALNOSCI_MS,
  };
}

/** Wynik z KV albo null (brak wpisu, zepsuty JSON, błąd KV). Nigdy nie rzuca. */
export async function czytajWynikMm(
  kv: Pick<KVNamespace, 'get' | 'put' | 'delete'> | undefined,
  teraz: Date = new Date(),
): Promise<WynikMm | null> {
  try {
    return interpretujWpis(await kvGetJson<unknown>(kv, KLUCZ_WYNIKU_MM), teraz);
  } catch {
    return null;
  }
}

/**
 * Zasada porównania (P6, MIX-2408) w JEDNYM przełączalnym miejscu. Zmiana zasady = zmiana tej
 * stałej. Litery = opcje pytania P6 do właściciela:
 *  - 'A': pokazuj zawsze, uczciwie. Świeży: wynik + data. Nieaktualny: wynik + data + etykieta
 *    „nieaktualny”.
 *  - 'B': pokazuj tylko, gdy nasz wynik ogólny ≥ wyniku odwiedzającego (remis = pokazujemy);
 *    brak liczby odwiedzającego = ukryj. Wpis nieaktualny oznaczony jak w A.
 *  - 'C': nie pokazuj nigdy. Wpisu w KV wtedy w ogóle nie czytamy (`wynikMmDlaOdpowiedzi`).
 * Obowiązuje C: decyzja właściciela MIX-2509 11C (1.12), karta MIX-2514. Stała jest ta sama
 * dla każdego środowiska (Preview i produkcja), bez nadpisania zmienną środowiska.
 */
export type ZasadaPorownania = 'A' | 'B' | 'C';
export const ZASADA_POROWNANIA: ZasadaPorownania = 'C';

/** Czy zasada w ogóle dopuszcza porównanie (nieznana wartość = nie, fail-closed). */
export function porownanieWlaczone(zasada: ZasadaPorownania): boolean {
  return zasada === 'A' || zasada === 'B';
}

/** Co z wyniku `mm` wolno pokazać odwiedzającemu wg zasady; null = brak porównania. */
export function zastosujZasade(
  zasada: ZasadaPorownania,
  mm: WynikMm | null,
  wynikOdwiedzajacego: number | null,
): WynikMm | null {
  if (!mm) return null;
  switch (zasada) {
    case 'A':
      return mm;
    case 'B':
      return typeof wynikOdwiedzajacego === 'number' &&
        Number.isFinite(wynikOdwiedzajacego) &&
        mm.total_score >= wynikOdwiedzajacego
        ? mm
        : null;
    case 'C':
    default:
      return null;
  }
}

/**
 * `data.mm` dla odpowiedzi `run_audit`: przy zasadzie bez porównania (C) zwraca null BEZ odczytu
 * KV (MIX-2514 K2); inaczej czyta wpis i stosuje zasadę. Nigdy nie rzuca.
 */
export async function wynikMmDlaOdpowiedzi(
  zasada: ZasadaPorownania,
  kv: Pick<KVNamespace, 'get' | 'put' | 'delete'> | undefined,
  wynikOdwiedzajacego: number | null,
  teraz: Date = new Date(),
): Promise<WynikMm | null> {
  if (!porownanieWlaczone(zasada)) return null;
  return zastosujZasade(zasada, await czytajWynikMm(kv, teraz), wynikOdwiedzajacego);
}
