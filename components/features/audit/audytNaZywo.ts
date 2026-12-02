// MIX-2553 (Z9): czysta logika ekranów audytu na żywo (bez treści: zdania są w audytTeksty.ts).
import type { AuditResult } from '../../../services/auditService';
import {
  E5,
  POPRAWKI_NAGLOWKOW,
  poprawkaSzybkosci,
  sekundy,
} from './audytTeksty';

/** T6 pojawia się po tylu sekundach pomiaru (spec E2). */
export const PROG_T6_S = 25;

/** Kolejność 7 pozycji bezpieczeństwa (jak POZYCJE_NAGLOWKOW w functions/api/audit). */
export const POZYCJE_NAGLOWKOW = [
  'hsts',
  'csp',
  'x_content_type_options',
  'referrer_policy',
  'permissions_policy',
  'ochrona_ramek',
  'przekierowanie_https',
] as const;

export type StanNaglowka = 'ok' | 'brak' | 'zly' | 'nie_zmierzono';
type NaglowkiKlienta = Partial<Record<(typeof POZYCJE_NAGLOWKOW)[number], StanNaglowka>>;

/** Szczegóły z capture-lead: AuditResult + pole Z6 (`security_headers`, null = nie zmierzono). */
export type SzczegolyKlienta = AuditResult['client'] & {
  security_headers?: NaglowkiKlienta | null;
};

const liczba = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;

/** Stan pozycji nagłówka; nieznana wartość = nie zmierzono (nie zgadujemy „jest”). */
export function stanNaglowka(sh: NaglowkiKlienta | null | undefined, p: string): StanNaglowka {
  const v = sh ? (sh as Record<string, unknown>)[p] : undefined;
  return v === 'ok' || v === 'brak' || v === 'zly' ? v : 'nie_zmierzono';
}

/** Bezpieczeństwo 0–100: liczba pozycji `ok` z 7 (jak wynikBezpieczenstwa na serwerze). */
export function wynikBezpieczenstwa(sh: NaglowkiKlienta | null | undefined): number | null {
  if (!sh || typeof sh !== 'object') return null;
  const ok = POZYCJE_NAGLOWKOW.filter((p) => stanNaglowka(sh, p) === 'ok').length;
  return Math.round((ok / POZYCJE_NAGLOWKOW.length) * 100);
}

export interface KategorieKlienta {
  szybkosc: number | null;
  dostepnosc: number | null;
  seo: number | null;
  bezpieczenstwo: number | null;
}

/** 4 kategorie odwiedzającego (E3b). Brak liczby = null (nie zero). */
export function kategorieKlienta(c: SzczegolyKlienta): KategorieKlienta {
  const s = c.metrics?.scores;
  return {
    szybkosc: liczba(s?.performance ?? c.metrics?.speed_score),
    dostepnosc: liczba(s?.accessibility),
    seo: liczba(s?.seo),
    bezpieczenstwo: wynikBezpieczenstwa(c.security_headers),
  };
}

/**
 * 3 najważniejsze poprawki prostym językiem: najpierw szybkość (opportunities PSI wg oszczędności,
 * serwer już sortuje malejąco), potem braki nagłówków (`brak`/`zly`) w kolejności pozycji.
 */
export function najwazniejszePoprawki(c: SzczegolyKlienta, ile = 3): string[] {
  const out: string[] = [];
  for (const o of c.metrics?.opportunities ?? []) {
    if (out.length >= ile) return out;
    const ms = typeof o?.savings === 'number' && Number.isFinite(o.savings) ? o.savings : 0;
    if (ms <= 0 || typeof o.id !== 'string') continue;
    out.push(poprawkaSzybkosci(o.id, sekundy(ms)));
  }
  for (const p of POZYCJE_NAGLOWKOW) {
    if (out.length >= ile) return out;
    const st = stanNaglowka(c.security_headers, p);
    if (st === 'brak' || st === 'zly') out.push(POPRAWKI_NAGLOWKOW[p]);
  }
  return out;
}

/**
 * E5: komunikat błędu run_audit. 400 (zły adres i odmowa bramki A1–A7) = ten sam tekst, nie
 * zdradzamy reguł; 429 = T14; 503 = Google nie zdążył; 403 = Turnstile; 0 = sieć.
 * „Strona niedostępna (kod N)” (stronaNiedostepna w audytTeksty.ts) czeka na serwer: run_audit nie
 * oddaje dziś kodu HTTP badanej strony (nieudany odczyt = wynik częściowy, T10).
 */
export function komunikatBleduNaZywo(err: unknown): string {
  const o = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const status = Number(o.status ?? 0) || 0;
  if (status === 400 || status === 422) return E5.zlyAdres;
  if (status === 429) return E5.limit;
  if (status === 503) return E5.googleNieOdpowiedzial;
  if (status === 403) return E5.weryfikacja;
  if (status === 0) return E5.siec;
  return E5.inny;
}

/** Kolor wyniku (E3a, E3b): zielony ≥ 90, żółty 50–89, czerwony < 50. */
export function kolorWyniku(w: number | null): 'zielony' | 'zolty' | 'czerwony' | 'brak' {
  if (typeof w !== 'number' || !Number.isFinite(w)) return 'brak';
  if (w >= 90) return 'zielony';
  if (w >= 50) return 'zolty';
  return 'czerwony';
}

/** Klasy koloru (kontrast tekstu ≥ 4,5:1 na jasnym tle). */
export const KLASY_KOLORU: Record<ReturnType<typeof kolorWyniku>, string> = {
  zielony: 'text-emerald-800 border-emerald-300 bg-emerald-50',
  zolty: 'text-amber-900 border-amber-300 bg-amber-50',
  czerwony: 'text-red-800 border-red-300 bg-red-50',
  brak: 'text-slate-700 border-slate-300 bg-slate-50',
};
