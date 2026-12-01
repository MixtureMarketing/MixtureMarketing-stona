import React from 'react';
import type { GdzieWGoogleWynik } from '../../../services/auditGdzieService';

/**
 * Audyt na żywo Z13 (MIX-2532, spec MIX-1315 sekcja 7): „Gdzie jesteś w Google” za przełącznikiem
 * VITE_MM_AUDYT_PLACES. Dwie części: pola wejścia (miasto + do 3 haseł; firma = pole „Nazwa firmy”)
 * na E1 i blok wyniku w E3a. Ekran nazywa listę „lista firm w Mapach Google dla hasła”, nie
 * „pozycja w Google” (spec), z dopiskiem „dane: Google Maps” i zastrzeżeniem „zdjęcie z dziś”.
 */

export const MAKS_HASEL_UI = 3;

export interface PolaGdzie {
  miasto: string;
  hasla: string[];
}

export const pustePolaGdzie = (): PolaGdzie => ({ miasto: '', hasla: ['', '', ''] });

/** Dane do wysłania albo null, gdy odwiedzający nie wypełnił firmy, miasta i choć jednego hasła. */
export function zapytanieGdzie(
  firma: string,
  pola: PolaGdzie,
): { firma: string; miasto: string; hasla: string[] } | null {
  const f = firma.trim();
  const m = pola.miasto.trim();
  const hasla = pola.hasla
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, MAKS_HASEL_UI);
  if (!f || !m || hasla.length === 0) return null;
  return { firma: f, miasto: m, hasla };
}

const KLASA_POLA =
  'w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-secondary focus:ring-4 focus:ring-secondary/15 outline-none transition-all text-[16px]';

export const PolaGdzieWGoogle: React.FC<{
  pola: PolaGdzie;
  setPola: (p: PolaGdzie) => void;
}> = ({ pola, setPola }) => (
  <details data-testid="gdzie-pola" className="rounded-xl border border-gray-200 p-4">
    <summary className="cursor-pointer text-[13px] font-semibold text-gray-600">
      Gdzie jesteś w Google? <span className="text-gray-400 font-normal">(opcjonalnie)</span>
    </summary>
    <p className="mt-2 text-[13px] text-gray-500">
      Podaj nazwę firmy wyżej, miasto i do 3 haseł, po których szukają Cię klienci.
    </p>
    <label className="block mt-3 text-[13px] font-semibold text-gray-600">
      Miasto
      <input
        type="text"
        maxLength={40}
        autoComplete="address-level2"
        className={`${KLASA_POLA} mt-1`}
        placeholder="np. Rzeszów"
        value={pola.miasto}
        onChange={(e) => setPola({ ...pola, miasto: e.target.value })}
      />
    </label>
    {pola.hasla.map((h, i) => (
      <label key={i} className="block mt-3 text-[13px] font-semibold text-gray-600">
        Hasło {i + 1}
        <input
          type="text"
          maxLength={60}
          className={`${KLASA_POLA} mt-1`}
          placeholder={i === 0 ? 'np. hydraulik' : ''}
          value={h}
          onChange={(e) => {
            const hasla = [...pola.hasla];
            hasla[i] = e.target.value;
            setPola({ ...pola, hasla });
          }}
        />
      </label>
    ))}
  </details>
);

const liczba = (v: number | null, f: (n: number) => string) =>
  typeof v === 'number' && Number.isFinite(v) ? f(v) : '—';

export const WynikGdzieWGoogle: React.FC<{ wynik: GdzieWGoogleWynik }> = ({ wynik }) => (
  <section
    data-testid="gdzie-wynik"
    aria-label="Gdzie jesteś w Google"
    className="mt-6 rounded-2xl border border-gray-200 p-5 text-left"
  >
    <h3 className="text-lg font-bold text-dark">Gdzie jesteś w Google</h3>
    <p className="mt-1 text-sm text-slate-700">
      Lista firm w Mapach Google dla hasła, zdjęcie z dziś z miasta {wynik.miasto}. Wyniki zależą od
      miejsca i osoby.
    </p>
    {wynik.hasla.map((h) => (
      <div key={h.haslo} data-testid="gdzie-haslo" className="mt-4">
        <p className="font-semibold text-dark">„{h.haslo}”</p>
        {h.niedostepne ? (
          <p className="text-sm text-slate-700">Nie udało się sprawdzić tego hasła.</p>
        ) : (
          <>
            <p data-testid="gdzie-pozycja" className="text-sm text-slate-700">
              {h.pozycja
                ? `Jesteś na ${h.pozycja}. miejscu na liście firm w Mapach Google.`
                : 'Nie ma Cię w pierwszych 20 firmach na liście w Mapach Google.'}
            </p>
            {h.konkurenci.length > 0 && (
              <ul className="mt-1 text-sm text-slate-700 list-disc pl-5">
                {h.konkurenci.map((k, i) => (
                  <li key={i} data-testid="gdzie-konkurent">
                    {k.nazwa} (
                    {liczba(k.ocena, (n) =>
                      n.toLocaleString('pl-PL', { maximumFractionDigits: 1 }),
                    )}
                    , {liczba(k.opinie, (n) => String(n))} opinii)
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    ))}
    <p data-testid="gdzie-zrodlo" className="mt-4 text-xs text-slate-600">
      {wynik.zrodlo}
    </p>
  </section>
);
