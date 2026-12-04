// MIX-2793: trzy warianty wyglądu kalkulatora /wycena/ do wyboru przez właściciela, za
// przełącznikiem `VITE_MM_CALC_VARIANTS` (Preview 1, produkcja i PR puste; ten sam parser co
// VITE_MM_CALC_NEW_UI: tylko `1` włącza). Wariant wybiera parametr `?wariant=a|b|c`; bez parametru
// (albo przy wyłączonym przełączniku) kalkulator idzie dokładnie dzisiejszą ścieżką. Tu WYŁĄCZNIE
// wygląd: klasy i kontekst; logika liczenia, hooki i API bez zmian.
import { createContext, useContext } from 'react';
import { calcUi, type CalcUi } from './calcUi';

export type CalcVariant = 'a' | 'b' | 'c';

/** Włączony tylko dla `1`; brak, puste, `true`, `0` i cokolwiek innego = brak wariantów. */
export function isCalcVariantsEnabled(
  raw: unknown = import.meta.env.VITE_MM_CALC_VARIANTS,
): boolean {
  return raw === '1';
}

/**
 * Wariant z adresu: dokładnie `a`, `b` albo `c` (wielkość liter ma znaczenie, bez przycinania
 * spacji); powtórzony parametr = pierwsza wartość. Wyłączony przełącznik = zawsze null.
 */
export function readCalcVariant(
  search: string,
  enabled: boolean = isCalcVariantsEnabled(),
): CalcVariant | null {
  if (!enabled) return null;
  const v = new URLSearchParams(search).get('wariant');
  return v === 'a' || v === 'b' || v === 'c' ? v : null;
}

/** Wariant dla komponentów kalkulatora; null = dzisiejszy wygląd bez zmian. */
export const CalcVariantContext = createContext<CalcVariant | null>(null);

export const useCalcVariant = (): CalcVariant | null => useContext(CalcVariantContext);

// Cele dotyku wariantów ≥ 48 px (min-h-12), także „Wstecz” (w nowym wyglądzie 44 px).
const BACK_NAVY =
  'inline-flex min-h-12 items-center gap-1 rounded-full px-3 text-base text-white/75 transition-colors hover:text-white hover:underline disabled:invisible';

// A „Kolumna z projektem”: klasy nowego wyglądu (karta na granacie), większy cel „Wstecz”.
const A: CalcUi = { ...calcUi(true), btnBack: BACK_NAVY };

// B „Jasna karta”: biała karta na granacie. Akcenty w secondary (#3f3d91); primary (#61b6de) na
// bieli nie trzyma kontrastu AA, więc go tu nie ma. Nagłówki #213261, treść #374151.
const B: CalcUi = {
  newUi: true,
  optionBtn:
    'group flex min-h-12 w-full items-center gap-3 rounded-2xl border-2 px-4 py-3 text-left text-base transition-colors duration-200',
  optionOn: 'border-secondary bg-secondary/5 text-[#213261]',
  optionOff: 'border-gray-300 bg-white text-[#374151] hover:border-secondary/60',
  input:
    'min-h-12 w-full rounded-2xl border border-gray-300 bg-white px-4 py-3 text-base text-[#213261] placeholder:text-[#6b7280] transition-colors hover:border-secondary/60 focus:border-secondary focus:ring-2 focus:ring-secondary/40 aria-[invalid=true]:border-red-600',
  label: 'block text-lg font-extrabold leading-snug text-[#213261]',
  help: 'text-sm leading-relaxed text-[#374151]',
  error: 'text-sm font-medium text-red-700',
  btnPrimary: calcUi(true).btnPrimary,
  btnBack:
    'inline-flex min-h-12 items-center gap-1 rounded-full px-3 text-base text-[#374151] transition-colors hover:text-[#213261] hover:underline disabled:invisible',
  btnSecondary:
    'inline-flex min-h-12 items-center justify-center rounded-full border border-secondary/50 px-8 py-3 text-base text-secondary transition-colors hover:border-secondary',
  alert: 'rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800',
};

// C „Skupiony”: jedna wąska kolumna, opcje jako pełne wiersze ≥ 56 px z literą po lewej.
const C: CalcUi = {
  ...calcUi(true),
  optionBtn:
    'group flex min-h-14 w-full items-center gap-4 rounded-2xl border px-4 py-3 text-left text-base transition-colors duration-200',
  btnBack: BACK_NAVY,
};

const UI: Record<CalcVariant, CalcUi> = { a: A, b: B, c: C };

/** Zestaw klas wariantu (ten sam kształt co calcUi). */
export const variantUi = (v: CalcVariant): CalcUi => UI[v];
