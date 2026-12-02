import React from 'react';
import type { GdzieWGoogleWynik } from '../../../services/auditGdzieService';

/**
 * Audyt na żywo Z13 (MIX-2532, spec MIX-1315 sekcja 7): „Gdzie jesteś w Google” za przełącznikiem
 * VITE_MM_AUDYT_PLACES. Dwie części: pola wejścia (miasto + do 3 haseł; firma = pole „Nazwa firmy”)
 * wewnątrz jedynej sekcji E1 „Gdzie jesteś w Google (opcjonalnie)” (MIX-2587 = A) i blok wyniku
 * w E3a. Ekran nazywa listę „lista firm w Mapach Google dla hasła”, nie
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

/** Zakres wymaganych pól, gdy odwiedzający wypełnił Z13 częściowo (miasto albo choć jedno hasło). */
export interface WymaganiaGdzie {
  /** Cokolwiek z miasta/haseł niepuste: firma, miasto i hasło stają się wymagane. */
  czesciowo: boolean;
  /** Pierwsze hasło wymagane tylko, gdy żadne hasło nie jest wpisane. */
  haslo: boolean;
}

export function wymaganiaGdzie(pola: PolaGdzie): WymaganiaGdzie {
  const maHaslo = pola.hasla.some((h) => h.trim() !== '');
  const czesciowo = pola.miasto.trim() !== '' || maHaslo;
  return { czesciowo, haslo: czesciowo && !maHaslo };
}

/**
 * Pola miasta i haseł wewnątrz sekcji E1 (Z9) „Gdzie jesteś w Google (opcjonalnie)”: bez własnego
 * `<details>` i tytułu. Styl etykiet i pól przychodzi z E1 (jedna typografia), `required` natywne.
 */
export const PolaGdzieWGoogle: React.FC<{
  pola: PolaGdzie;
  setPola: (p: PolaGdzie) => void;
  klasaEtykiety: string;
  klasaPola: string;
}> = ({ pola, setPola, klasaEtykiety, klasaPola }) => {
  const wym = wymaganiaGdzie(pola);
  return (
    <div data-testid="gdzie-pola">
      <label htmlFor="audyt-miasto" className={`mt-3 block ${klasaEtykiety}`}>
        Miasto
      </label>
      <input
        id="audyt-miasto"
        type="text"
        maxLength={40}
        autoComplete="address-level2"
        className={`${klasaPola} mt-1`}
        placeholder="np. Rzeszów"
        required={wym.czesciowo}
        value={pola.miasto}
        onChange={(e) => setPola({ ...pola, miasto: e.target.value })}
      />
      {pola.hasla.map((h, i) => (
        <React.Fragment key={i}>
          <label htmlFor={`audyt-haslo-${i + 1}`} className={`mt-3 block ${klasaEtykiety}`}>
            Hasło {i + 1}
          </label>
          <input
            id={`audyt-haslo-${i + 1}`}
            type="text"
            maxLength={60}
            className={`${klasaPola} mt-1`}
            placeholder={i === 0 ? 'np. hydraulik' : ''}
            required={i === 0 && wym.haslo}
            value={h}
            onChange={(e) => {
              const hasla = [...pola.hasla];
              hasla[i] = e.target.value;
              setPola({ ...pola, hasla });
            }}
          />
        </React.Fragment>
      ))}
    </div>
  );
};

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
