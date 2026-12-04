// MIX-2793: elementy wariantów wyglądu kalkulatora (A/B/C, `?wariant=`). Tylko render: stan ceny
// przychodzi z tego samego useLivePriceRange co pasek ceny (PublicCalculator), bez nowych zapytań.
// Tekst na granacie ≥ text-white/75, animacje tylko przy braku prefers-reduced-motion.
import React from 'react';
import { previewMessage } from './livePrice';
import { CAPTCHA_START_ERROR } from './calcUi';
import type { CalcVariant } from './calcVariant';
import type { LivePriceState } from '../../../hooks/useLivePriceRange';

const pln = (n: number) => new Intl.NumberFormat('pl-PL').format(Math.round(n));

const isProblem = (s: LivePriceState['status']) =>
  s === 'rateLimited' || s === 'error' || s === 'captcha';

/** Komunikat problemu z ceną (ten sam co w pasku ceny). */
const problemText = (s: LivePriceState['status']) =>
  s === 'captcha' ? CAPTCHA_START_ERROR : previewMessage(s === 'rateLimited' ? 429 : 500);

/** Te same trzy obietnice co w intro strony /wycena/. */
export const VARIANT_TRUST = [
  'Widełki z realnego modelu wyceny, nie z sufitu.',
  'Zero zobowiązań — dokładną ofertę ustalamy w rozmowie.',
  'Kilka pytań, kilka minut.',
];

/**
 * Wariant A: prawa kolumna „Twój projekt” (od lg, sticky). Cena, stan liczenia, lista „Twój
 * zakres” z podglądu i trzy obietnice. Poniżej lg ukryta: tam zostaje pasek ceny i podgląd.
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
      className="hidden rounded-3xl border border-white/10 bg-[#0d1529] p-6 lg:sticky lg:top-28 lg:block"
    >
      <p className="text-xs font-extrabold uppercase tracking-wider text-primary">Twój projekt</p>
      <div aria-live="polite" aria-busy={loading} className="mt-3 space-y-1">
        {priceRange ? (
          <p
            className={`text-3xl font-extrabold tracking-tight text-white transition-opacity ${
              loading || problem ? 'opacity-60' : ''
            }`}
          >
            {pln(priceRange.min)}&nbsp;–&nbsp;{pln(priceRange.max)}&nbsp;zł
          </p>
        ) : (
          loading && (
            <div
              aria-hidden="true"
              className="h-9 w-48 rounded-lg bg-white/10 motion-safe:animate-pulse"
            />
          )
        )}
        {priceRange && <p className="text-sm text-white/75">netto</p>}
        {loading && <p className="text-sm text-white/90">Liczę…</p>}
        {problem && <p className="text-sm text-white/90">{problemText(status)}</p>}
        {!priceRange && !loading && !problem && (
          <p className="text-sm text-white/75">Widełki pojawią się po pierwszych odpowiedziach.</p>
        )}
      </div>
      <p className="mt-3 text-sm text-white/75">
        Orientacyjne widełki, zmieniają się z Twoimi odpowiedziami.
      </p>
      <hr className="my-5 border-white/10" />
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-primary">Twój zakres</h3>
      {scope.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {scope.map((s, i) => (
            <li key={`${i}-${s.client_name}`} className="break-words">
              <p className="text-sm font-semibold text-white">{s.client_name}</p>
              {s.client_description && (
                <p className="text-xs text-white/75">{s.client_description}</p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-white/75">Zakres pojawi się po pierwszych odpowiedziach.</p>
      )}
      <hr className="my-5 border-white/10" />
      <ul className="space-y-2 text-sm text-white/75">
        {VARIANT_TRUST.map((t) => (
          <li key={t} className="flex gap-2">
            <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            {t}
          </li>
        ))}
      </ul>
    </aside>
  );
};

/**
 * Wariant B: cena w pasku nagłówka białej karty (biały tekst na secondary), na każdej
 * szerokości. Ten sam stan co pasek ceny; przy `idle` pusty region (gotowy na ogłoszenie).
 */
export const HeaderPrice: React.FC<{ state: LivePriceState }> = ({ state }) => {
  const { status, priceRange } = state;
  const loading = status === 'loading';
  const problem = isProblem(status);
  return (
    <div
      data-testid="calc-header-price"
      role="status"
      aria-live="polite"
      aria-busy={loading}
      className="shrink-0 text-left sm:max-w-[16rem] sm:text-right"
    >
      {status !== 'idle' && (
        <>
          <p className="text-xs font-extrabold uppercase tracking-wider text-white/90">
            Twój projekt
          </p>
          {priceRange ? (
            <p
              className={`text-lg font-extrabold text-white ${loading || problem ? 'opacity-75' : ''}`}
            >
              {pln(priceRange.min)}&nbsp;–&nbsp;{pln(priceRange.max)}&nbsp;zł
            </p>
          ) : (
            loading && <p className="text-base text-white">Liczę…</p>
          )}
          {problem && <p className="mt-1 text-sm text-white/90">{problemText(status)}</p>}
        </>
      )}
    </div>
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
 */
export const SubmittingOverlay: React.FC<{ variant: CalcVariant; active: boolean }> = ({
  variant,
  active,
}) => {
  const light = variant === 'b';
  const cls = active
    ? `absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 p-6 text-center ${
        light ? 'bg-white text-[#213261]' : 'bg-[#0d1529] text-white sm:rounded-3xl'
      }`
    : 'sr-only';
  return (
    <div role="status" aria-live="polite" data-testid="calc-submitting" className={cls}>
      {active && (
        <>
          {variant === 'c' ? (
            <div
              aria-hidden="true"
              className="h-1 w-48 overflow-hidden rounded-full bg-white/15"
            >
              <div className="h-full w-1/3 rounded-full bg-primary motion-safe:animate-shimmer" />
            </div>
          ) : (
            <span
              aria-hidden="true"
              className={`h-10 w-10 rounded-full border-4 motion-safe:animate-spin ${
                light ? 'border-secondary/20 border-t-secondary' : 'border-white/15 border-t-primary'
              }`}
            />
          )}
          <p className="text-xl font-extrabold">Liczę Twoje widełki…</p>
          {variant === 'a' && (
            <ul className="space-y-1 text-sm text-white/75">
              {STEPS_TEXT.map((t, i) => (
                <li
                  key={t}
                  className="motion-safe:animate-fade-in-up motion-safe:opacity-0"
                  style={{ animationDelay: `${300 + i * 600}ms` }}
                >
                  {t}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};

/** Blok harmonogramu pod wynikiem z nagłówkiem „Umów rozmowę” (warianty A/B/C). */
export const BookingBlock: React.FC<{ children: React.ReactNode; light?: boolean }> = ({
  children,
  light = false,
}) => (
  <section
    aria-labelledby="calc-booking-title"
    data-testid="calc-booking-block"
    className={
      light
        ? 'rounded-2xl bg-[#f9fafb] p-4 text-left md:p-6 [&_.text-gray-300]:text-[#374151] [&_h3]:text-[#213261]'
        : 'text-left'
    }
  >
    <h3
      id="calc-booking-title"
      className={`text-center text-2xl font-extrabold ${light ? 'text-[#213261]' : 'text-white'}`}
    >
      Umów rozmowę
    </h3>
    {children}
  </section>
);
