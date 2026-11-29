/**
 * Skrót wyniku audytu 360 dla zadania LEA w Linearze (MIX-2194, decyzja LEA-18 wariant A).
 *
 * Źródło: wyłącznie wynik policzony przez nasz serwer (`run_audit`, KV `CACHE`, 24 h), czytany
 * tym samym kluczem co `run_audit` (`kluczCacheAudytu`). Wartości z formularza nie trafiają do skrótu.
 * Skrót trzyma tylko liczby, wartości logiczne i kody problemów z zamkniętej listy
 * (`data/auditErrors.ts`, ta sama mapa co raport PDF). Żaden tekst ze strony (tytuł, nagłówki,
 * treść) ani klucz pliku R2 nie przechodzi dalej.
 *
 * Moduł nigdy nie rzuca: brak wpisu, brak KV, błąd odczytu, uszkodzony albo za duży JSON
 * i wynik częściowy (`partial`) dają `null`, a lead zapisuje się jak dotąd.
 */
import { auditCacheKey } from '../_shared/auditCache';
import { getErrorDetails } from '../../../data/auditErrors';

/**
 * Klucz wpisu cache audytu dla znormalizowanego adresu (`safeHttpUrl`); wspólny z `run_audit`
 * (jedno źródło: `_shared/auditCache`, prefiks wersji v9 od MIX-2200).
 */
export async function kluczCacheAudytu(normalizedUrl: string): Promise<string> {
  return auditCacheKey(normalizedUrl);
}

/** Górny limit czytanego wpisu KV (bajty). Typowy wynik z miniaturą ekranu ma ok. 100 kB. */
export const MAX_BAJTOW_WYNIKU = 1024 * 1024;

/** Nazwy problemów: kod → tytuł z mapy raportu PDF (jedno źródło prawdy). */
const NAZWY_PROBLEMOW: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(getErrorDetails(0, 0, 0)).map(([k, v]) => [k, v.title])),
);
export const KODY_PROBLEMOW: readonly string[] = Object.freeze(Object.keys(NAZWY_PROBLEMOW));

export interface SkrotAudytu {
  wyniki: { wydajnosc?: number; seo?: number; dostepnosc?: number; dobre_praktyki?: number };
  lcp_s?: number;
  cls?: number;
  ssl?: boolean;
  ga4?: boolean;
  gtm?: boolean;
  piksel_meta?: boolean;
  schema_org?: boolean;
  problemy: string[];
}

const jestObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Liczba skończona z zakresu [min, max] (zaokrąglona do `miejsc`), inaczej undefined. */
function liczba(v: unknown, min: number, max: number, miejsc: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return undefined;
  const m = 10 ** miejsc;
  return Math.round(v * m) / m;
}

const logiczna = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

/** Kody z zamkniętej listy, bez powtórzeń, w kolejności listy. */
function kody(v: unknown): string[] {
  const wej = Array.isArray(v) ? v : [];
  return KODY_PROBLEMOW.filter((k) => wej.includes(k));
}

/** Pole `undefined` nie zostaje w obiekcie (JSON w D1 bez pustych kluczy). */
function bezPustych<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/**
 * Walidacja skrótu (zapis w capture-lead i ponownie przy opisie w Linearze).
 * Zwraca null, gdy nie zostało nic do pokazania.
 */
export function normalizujSkrot(x: unknown): SkrotAudytu | null {
  if (!jestObj(x)) return null;
  const w = jestObj(x.wyniki) ? x.wyniki : {};
  const s: SkrotAudytu = bezPustych({
    wyniki: bezPustych({
      wydajnosc: liczba(w.wydajnosc, 0, 100, 0),
      seo: liczba(w.seo, 0, 100, 0),
      dostepnosc: liczba(w.dostepnosc, 0, 100, 0),
      dobre_praktyki: liczba(w.dobre_praktyki, 0, 100, 0),
    }),
    lcp_s: liczba(x.lcp_s, 0, 120, 1),
    cls: liczba(x.cls, 0, 10, 3),
    ssl: logiczna(x.ssl),
    ga4: logiczna(x.ga4),
    gtm: logiczna(x.gtm),
    piksel_meta: logiczna(x.piksel_meta),
    schema_org: logiczna(x.schema_org),
    problemy: kody(x.problemy),
  });
  const pusty =
    Object.keys(s.wyniki).length === 0 &&
    s.problemy.length === 0 &&
    Object.keys(s).every((k) => k === 'wyniki' || k === 'problemy');
  return pusty ? null : s;
}

/** Skrót z wyniku `run_audit` (kształt `{ client: {...} }`); wynik częściowy albo zły kształt = null. */
export function skrotZWyniku(wynik: unknown): SkrotAudytu | null {
  const c = jestObj(wynik) && jestObj(wynik.client) ? wynik.client : null;
  if (!c || c.partial === true) return null;
  const m = jestObj(c.metrics) ? c.metrics : {};
  const sc = jestObj(m.scores) ? m.scores : {};
  const t = jestObj(c.tech) ? c.tech : {};
  const ar = jestObj(c.audit_results) ? c.audit_results : {};
  return normalizujSkrot({
    wyniki: {
      wydajnosc: sc.performance,
      seo: sc.seo,
      dostepnosc: sc.accessibility,
      dobre_praktyki: sc.best_practices,
    },
    lcp_s: m.lcp_value,
    cls: m.cls_value,
    ssl: t.ssl,
    ga4: t.analytics,
    gtm: t.gtm,
    piksel_meta: t.pixel,
    schema_org: t.schema_org,
    problemy: Object.keys(ar).filter((k) => ar[k] === true),
  });
}

type KVOdczyt = Pick<KVNamespace, 'get'>;

/** Tekst wpisu KV, najwyżej `max` bajtów; dłuższy wpis = null (bez czytania reszty). */
async function czytajOgraniczone(kv: KVOdczyt, klucz: string, max: number): Promise<string | null> {
  const v: unknown = await kv.get(klucz, { type: 'stream' });
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return new TextEncoder().encode(v).byteLength > max ? null : v;
  const reader = (v as ReadableStream<Uint8Array>).getReader();
  const czesci: Uint8Array[] = [];
  let razem = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    razem += value.byteLength;
    if (razem > max) {
      await reader.cancel().catch(() => undefined);
      console.error('[audit:skrot] wpis KV za duży');
      return null;
    }
    czesci.push(value);
  }
  const bajty = new Uint8Array(razem);
  let o = 0;
  for (const c of czesci) {
    bajty.set(c, o);
    o += c.byteLength;
  }
  return new TextDecoder().decode(bajty);
}

const nazwaBledu = (e: unknown): string =>
  typeof (e as { name?: unknown } | null)?.name === 'string'
    ? (e as { name: string }).name
    : typeof e;

/**
 * Skrót wyniku audytu dla znormalizowanego adresu z KV albo null. Nigdy nie rzuca.
 * Log przy błędzie: tylko nazwa błędu (bez treści, klucza i adresu).
 */
export async function czytajSkrotAudytu(
  kv: KVOdczyt | undefined,
  normalizedUrl: string,
  max = MAX_BAJTOW_WYNIKU,
): Promise<SkrotAudytu | null> {
  if (!kv) return null;
  let tekst: string | null;
  try {
    tekst = await czytajOgraniczone(kv, await kluczCacheAudytu(normalizedUrl), max);
  } catch (e) {
    console.error(`[audit:skrot] odczyt KV: ${nazwaBledu(e)}`);
    return null;
  }
  if (tekst === null) return null;
  try {
    return skrotZWyniku(JSON.parse(tekst));
  } catch (e) {
    console.error(`[audit:skrot] JSON: ${nazwaBledu(e)}`);
    return null;
  }
}

const fmt = (n: number, miejsc: number) => n.toFixed(miejsc).replace('.', ',');
const znak = (v: boolean | undefined) => (v === undefined ? '?' : v ? '✅' : '❌');

/** Linie opisu zadania LEA ze skrótu (Markdown). Pusta tablica, gdy skrótu brak albo jest zły. */
export function linieSkrotu(x: unknown): string[] {
  const s = normalizujSkrot(x);
  if (!s) return [];
  const w = s.wyniki;
  const oceny = [
    w.wydajnosc !== undefined ? `Wydajność ${w.wydajnosc}` : '',
    w.seo !== undefined ? `SEO ${w.seo}` : '',
    w.dostepnosc !== undefined ? `Dostępność ${w.dostepnosc}` : '',
    w.dobre_praktyki !== undefined ? `Dobre praktyki ${w.dobre_praktyki}` : '',
    s.lcp_s !== undefined ? `LCP ${fmt(s.lcp_s, 1)} s` : '',
  ].filter(Boolean);
  const linie = ['', '**Skrót audytu (pomiar serwera):**'];
  if (oceny.length) linie.push(`- ${oceny.join(' · ')}`);
  linie.push(
    `- Wykryte: SSL ${znak(s.ssl)} GA4 ${znak(s.ga4)} GTM ${znak(s.gtm)} Piksel Meta ${znak(
      s.piksel_meta,
    )} schema.org ${znak(s.schema_org)}`,
  );
  linie.push(
    `- Problemy (${s.problemy.length}): ${
      s.problemy.length ? s.problemy.map((k) => NAZWY_PROBLEMOW[k]).join('; ') : 'brak'
    }`,
  );
  return linie;
}
