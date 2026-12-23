// Wynik kalkulatora — WYŁĄCZNIE widełki + uczciwy komunikat + CTA (kontrakt: zero godzin/wewn.).
// Ton DESIGN.md: „bez atrap i wymyślonych liczb" — mówimy wprost, że to orientacja, nie oferta.
// MIX-2832: jeden ekran wyniku (układ A z MIX-2793, jasna kolorystyka): od lg dwie kolumny (wynik |
// harmonogram i oś czasu), poniżej lg jedna pod drugą. Widełki tym samym zapisem co pasek ceny,
// „Umów rozmowę” niesie konfigurację do /contact/ (stan historii, gdy jest handoff), fokus na
// nagłówku wyniku po pokazaniu ekranu (klawiatura, czytnik ekranu).
import React, { useEffect, useReducer, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { PriceRange } from '../../../services/calculatorService';
import { CALC_SHELL, CALC_UI } from './calcUi';
import { handoffState, type CalculatorHandoff } from './calculatorHandoff';
import { useHideCookieOver } from './useHideCookieOver';
import { BookingBlock } from './CalculatorParts';
import type { BookingStatus } from './BookingEmbed';

const pln = (n: number) => new Intl.NumberFormat('pl-PL').format(Math.round(n));

interface CalculatorResultProps {
  priceRange: PriceRange;
  onReset: () => void;
  /** Oś czasu nowego klienta (MIX-1816); brak = ekran bez osi. */
  timeline?: React.ReactNode;
  /**
   * MIX-1814 (Z9): harmonogram rozmów pod wynikiem; brak = ekran bez harmonogramu.
   * MIX-3996: dostaje zgłaszanie stanu ładowania, od którego zależy przycisk „Umów rozmowę”.
   */
  booking?: ((onStatus: (status: BookingStatus) => void) => React.ReactNode) | null;
  /**
   * MIX-1815 (VITE_MM_RESULT_CONTACT): konfiguracja dla /contact/. Podana = „Umów rozmowę” niesie
   * ją w stanie historii i ekran mówi, że odpowiedzi przejdą do formularza; brak = zwykły link.
   */
  handoff?: CalculatorHandoff | null;
}

const CalculatorResult: React.FC<CalculatorResultProps> = ({
  priceRange,
  onReset,
  timeline,
  booking,
  handoff,
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  // Przycisk ciasteczek (fixed) nie zasłania przycisków wyniku na telefonie (MIX-1799).
  useHideCookieOver(boxRef, true, 'resultCookie');
  useEffect(() => {
    headRef.current?.focus();
  }, []);

  // MIX-3996: jedna droga do rozmowy. Kalendarz (ładuje się albo jest) = bez przycisku; wyłączony,
  // nieosiągalny albo spóźniony = przycisk. Nieosiągalny znika w całości (bez pustej ramki).
  // MIX-4073: pokazany przycisk zostaje (spóźnione `ready` nie cofa `slow`), bo jego zniknięcie
  // gubi fokus i podsuwa pod palec „Policz jeszcze raz”.
  const [bookingStatus, setBookingStatus] = useReducer(
    (prev: BookingStatus, next: BookingStatus) =>
      prev === 'slow' && next === 'ready' ? prev : next,
    'loading',
  );
  const calendar = booking && bookingStatus !== 'failed' ? booking(setBookingStatus) : null;
  const showCall = !calendar || bookingStatus === 'slow';

  const side = calendar || timeline;
  return (
    <div
      data-testid="calc-result"
      className={side ? 'grid gap-6 lg:grid-cols-2 lg:items-start' : undefined}
    >
      <div className={CALC_SHELL}>
        <div className="space-y-6 text-center">
          <h2 ref={headRef} tabIndex={-1} className="focus:outline-none">
            <span className="block text-sm font-extrabold uppercase tracking-wider text-accent-dark">
              Twój projekt
            </span>
            <span className="sr-only">: </span>
            <span
              data-testid="calc-result-price"
              className="mt-3 block text-4xl font-extrabold tracking-tight text-dark md:text-5xl"
            >
              {pln(priceRange.min)}&nbsp;–&nbsp;{pln(priceRange.max)}&nbsp;zł
            </span>
          </h2>
          <p className="mx-auto max-w-md leading-relaxed text-gray-700">
            Kwoty netto. To orientacja z naszego modelu wyceny, nie oferta. Dokładną cenę podamy po
            20-minutowej rozmowie.
          </p>
          <div
            ref={boxRef}
            data-testid="calc-result-actions"
            className="flex flex-col justify-center gap-3 sm:flex-row"
          >
            {/* MIX-4092: przycisk stoi zawsze; przy kalendarzu niewidoczny (poza fokusem i czytnikiem),
                ale trzyma miejsce, więc jego pokazanie nie przesuwa „Policz jeszcze raz”. */}
            <Link
              to="/contact/"
              state={handoff ? handoffState(handoff) : undefined}
              className={CALC_UI.btnPrimary}
              style={showCall ? undefined : { visibility: 'hidden' }}
            >
              Umów rozmowę
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <button type="button" onClick={onReset} className={CALC_UI.btnSecondary}>
              Policz jeszcze raz
            </button>
          </div>
          {showCall && handoff && (
            <p className="mx-auto max-w-md text-sm text-gray-700">
              Twoje odpowiedzi i widełki przeniesiemy do formularza kontaktu.
            </p>
          )}
        </div>
      </div>
      {side && (
        <div className={`space-y-6 ${CALC_SHELL}`}>
          {calendar && (
            <BookingBlock>
              {calendar}
              {/* MIX-4073: awarii samej ramki strona nie wykryje, więc obok kalendarza stoi stale
                  droga zapasowa. Przy przycisku ukryta, ale trzyma miejsce (nic się nie przesuwa). */}
              <p
                className="mt-2 text-center"
                style={showCall ? { visibility: 'hidden' } : undefined}
              >
                <Link
                  to="/contact/"
                  state={handoff ? handoffState(handoff) : undefined}
                  className="inline-flex min-h-11 items-center text-sm text-secondary underline underline-offset-4"
                >
                  Przejdź do strony kontaktu
                </Link>
              </p>
            </BookingBlock>
          )}
          {timeline}
        </div>
      )}
    </div>
  );
};

export default CalculatorResult;
