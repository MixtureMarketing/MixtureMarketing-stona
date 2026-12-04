// MIX-2832: elementy układu kalkulatora /wycena/ (układ A z MIX-2793, jasna kolorystyka). Tylko
// render: stan ceny przychodzi z tego samego useLivePriceRange co pasek ceny (PublicCalculator), bez
// nowych zapytań. Na bieli: nagłówki text-dark, treść text-gray-700, akcent tekstu text-accent-dark;
// primary tylko na ozdobach (kropki). Animacje tylko przy braku prefers-reduced-motion.
import React from 'react';
import { previewMessage } from './livePrice';
import { CAPTCHA_START_ERROR } from './calcUi';
import type { LivePriceState } from '../../../hooks/useLivePriceRange';

const pln = (n: number) => new Intl.NumberFormat('pl-PL').format(Math.round(n));

const isProblem = (s: LivePriceState['status']) =>
  s === 'rateLimited' || s === 'error' || s === 'captcha';

/** Komunikat problemu z ceną (ten sam co w pasku ceny). */
const problemText = (s: LivePriceState['status']) =>
  s === 'captcha' ? CAPTCHA_START_ERROR : previewMessage(s === 'rateLimited' ? 429 : 500);

/** Te same trzy obietnice co w intro strony /wycena/. */
export const PROJECT_TRUST = [
  'Widełki z realnego modelu wyceny, nie z sufitu.',
  'Zero zobowiązań — dokładną ofertę ustalamy w rozmowie.',
  'Kilka pytań, kilka minut.',
];

/**
 * Prawa kolumna „Twój projekt” (od lg, sticky). Cena, stan liczenia, lista „Twój zakres” z podglądu
 * i trzy obietnice. Poniżej lg ukryta: tam zostaje pasek ceny i podgląd.
 */
export const ProjectAside: React.FC<{ state: LivePriceState }> = ({ state }) => {
  const { status, priceRange } = state;
  const loading = status === 'loading';
  const problem = isProblem(status);
  const scope = state.scope ?? [];
  return (
    <aside
      aria-label="Twój projekt"
      data-testid="calc-aside"
      className="hidden rounded-3xl border border-gray-100 bg-white p-6 shadow-sm lg:sticky lg:top-28 lg:block"
    >
      <p className="text-xs font-extrabold uppercase tracking-wider text-accent-dark">
        Twój projekt
      </p>
      <div aria-live="polite" aria-busy={loading} className="mt-3 space-y-1">
        {priceRange ? (
          <p
            className={`text-3xl font-extrabold tracking-tight text-dark transition-opacity ${
              loading || problem ? 'opacity-75' : ''
            }`}
          >
            {pln(priceRange.min)}&nbsp;–&nbsp;{pln(priceRange.max)}&nbsp;zł
          </p>
        ) : (
          loading && (
            <div
              aria-hidden="true"
              className="h-9 w-48 rounded-lg bg-gray-200 motion-safe:animate-pulse"
            />
          )
        )}
        {priceRange && <p className="text-sm text-gray-700">netto</p>}
        {loading && <p className="text-sm text-gray-700">Liczę…</p>}
        {problem && <p className="text-sm text-gray-700">{problemText(status)}</p>}
        {!priceRange && !loading && !problem && (
          <p className="text-sm text-gray-700">Widełki pojawią się po pierwszych odpowiedziach.</p>
        )}
      </div>
      <p className="mt-3 text-sm text-gray-700">
        Orientacyjne widełki, zmieniają się z Twoimi odpowiedziami.
      </p>
      <hr className="my-5 border-gray-100" />
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-accent-dark">
        Twój zakres
      </h3>
      {scope.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {scope.map((s, i) => (
            <li key={`${i}-${s.client_name}`} className="break-words">
              <p className="text-sm font-semibold text-dark">{s.client_name}</p>
              {s.client_description && (
                <p className="text-xs text-gray-700">{s.client_description}</p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-gray-700">Zakres pojawi się po pierwszych odpowiedziach.</p>
      )}
      <hr className="my-5 border-gray-100" />
      <ul className="space-y-2 text-sm text-gray-700">
        {PROJECT_TRUST.map((t) => (
          <li key={t} className="flex gap-2">
            <span
              aria-hidden="true"
              className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
            />
            {t}
          </li>
        ))}
      </ul>
    </aside>
  );
};

const STEPS_TEXT = [
  'Zbieramy Twoje odpowiedzi.',
  'Liczymy zakres prac.',
  'Przygotowujemy widełki.',
];

/**
 * Stan „liczę” po kliknięciu wysyłki: nakładka na karcie kroku (formularz zostaje pod spodem).
 * Region role=status jest zawsze w DOM (puste sr-only), żeby czytnik ogłosił pojawienie się treści.
 * Warstwa z-[45]: nad paskiem ceny (z-40, sticky w karcie), POD stałym menu strony (--z-nav = 50);
 * przy z-50 biała nakładka rysowała się na menu i zasłaniała logo (sonda MIX-2832, 1366 px).
 */
export const SubmittingOverlay: React.FC<{ active: boolean }> = ({ active }) => (
  <div
    role="status"
    aria-live="polite"
    data-testid="calc-submitting"
    className={
      active
        ? 'absolute inset-0 z-[45] flex flex-col items-center justify-center gap-4 bg-white p-6 text-center text-dark sm:rounded-3xl'
        : 'sr-only'
    }
  >
    {active && (
      <>
        <span
          aria-hidden="true"
          className="h-10 w-10 rounded-full border-4 border-secondary/20 border-t-secondary motion-safe:animate-spin"
        />
        <p className="text-xl font-extrabold">Liczę Twoje widełki…</p>
        <ul className="space-y-1 text-sm text-gray-700">
          {/* Bez animacji przezroczystości: tekst w trakcie wygaszania łamał kontrast (axe, MIX-2793 r2). */}
          {STEPS_TEXT.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </>
    )}
  </div>
);

/** Blok harmonogramu pod wynikiem z nagłówkiem „Umów rozmowę”. */
export const BookingBlock: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <section
    aria-labelledby="calc-booking-title"
    data-testid="calc-booking-block"
    className="text-left"
  >
    <h3 id="calc-booking-title" className="text-center text-2xl font-extrabold text-dark">
      Umów rozmowę
    </h3>
    {children}
  </section>
);
