// MIX-2793: ekran wyniku w wariantach wyglądu (`?wariant=a|b|c`). Te same treści i akcje co ekran
// wyniku nowego wyglądu (widełki, uczciwa notka, „Umów rozmowę” z konfiguracją, „Policz jeszcze
// raz”), inny układ: A = dwie kolumny od lg (wynik | harmonogram i oś czasu), B = biała karta z
// harmonogramem w jasnym panelu, C = jedna wąska kolumna. Fokus na nagłówku wyniku po pokazaniu.
import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { PriceRange } from '../../../services/calculatorService';
import { NEW_UI_CONTRAST, NEW_UI_SHELL } from './calcUi';
import { variantUi, type CalcVariant } from './calcVariant';
import { handoffState, type CalculatorHandoff } from './calculatorHandoff';
import { useHideCookieOver } from './useHideCookieOver';
import { BookingBlock } from './VariantParts';

const pln = (n: number) => new Intl.NumberFormat('pl-PL').format(Math.round(n));

interface VariantResultProps {
  variant: CalcVariant;
  priceRange: PriceRange;
  onReset: () => void;
  timeline?: React.ReactNode;
  booking?: React.ReactNode;
  handoff?: CalculatorHandoff | null;
}

const VariantResult: React.FC<VariantResultProps> = ({
  variant,
  priceRange,
  onReset,
  timeline,
  booking,
  handoff,
}) => {
  const ui = variantUi(variant);
  const light = variant === 'b';
  // Treść: na bieli #374151, na granacie ≥ text-white/75 (AA-on-Navy).
  const bodyCls = light ? 'text-[#374151]' : 'text-white/75';
  const boxRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  // Przycisk ciasteczek (fixed) nie zasłania przycisków wyniku na telefonie (MIX-1799).
  useHideCookieOver(boxRef, true, 'resultCookie');
  useEffect(() => {
    headRef.current?.focus();
  }, []);

  const hero = (
    <div className="space-y-6 text-center">
      <h2 ref={headRef} tabIndex={-1} className="focus:outline-none">
        <span
          className={`block text-sm font-extrabold uppercase tracking-wider ${
            light ? 'text-secondary' : 'text-primary'
          }`}
        >
          Twój projekt
        </span>
        <span className="sr-only">: </span>
        <span
          data-testid="calc-result-price"
          className={`mt-3 block font-extrabold tracking-tight ${
            light ? 'text-[#213261]' : 'text-white'
          } ${variant === 'c' ? 'text-5xl md:text-6xl' : 'text-4xl md:text-5xl'}`}
        >
          {pln(priceRange.min)}&nbsp;–&nbsp;{pln(priceRange.max)}&nbsp;zł
        </span>
      </h2>
      <p className={`mx-auto max-w-md leading-relaxed ${bodyCls}`}>
        Kwoty netto. To orientacja z naszego modelu wyceny, nie oferta. Dokładną cenę podamy po
        20-minutowej rozmowie.
      </p>
      <div
        ref={boxRef}
        data-testid="calc-result-actions"
        className="flex flex-col justify-center gap-3 sm:flex-row"
      >
        <Link
          to="/contact/"
          state={handoff ? handoffState(handoff) : undefined}
          className={ui.btnPrimary}
        >
          Umów rozmowę
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <button type="button" onClick={onReset} className={ui.btnSecondary}>
          Policz jeszcze raz
        </button>
      </div>
      {handoff && (
        <p className={`mx-auto max-w-md text-sm ${bodyCls}`}>
          Twoje odpowiedzi i widełki przeniesiemy do formularza kontaktu.
        </p>
      )}
    </div>
  );

  if (variant === 'a') {
    const side = booking || timeline;
    return (
      <div
        data-testid="calc-result"
        className={side ? 'grid gap-6 lg:grid-cols-2 lg:items-start' : undefined}
      >
        <div className={NEW_UI_SHELL}>{hero}</div>
        {side && (
          <div className={`space-y-6 ${NEW_UI_SHELL}`}>
            {booking && <BookingBlock>{booking}</BookingBlock>}
            {timeline}
          </div>
        )}
      </div>
    );
  }

  if (light) {
    // Oś czasu ma klasy pod granat (biały tekst), więc stoi pod białą kartą, na granacie.
    return (
      <div data-testid="calc-result" className="space-y-8">
        <div className="-mx-4 space-y-8 bg-white p-4 shadow-xl sm:mx-0 sm:rounded-3xl sm:p-6 md:p-10">
          {hero}
          {booking && <BookingBlock light>{booking}</BookingBlock>}
        </div>
        {timeline && <div className={NEW_UI_CONTRAST}>{timeline}</div>}
      </div>
    );
  }

  return (
    <div data-testid="calc-result" className={`space-y-8 ${NEW_UI_SHELL}`}>
      {hero}
      {timeline}
      {booking && <BookingBlock>{booking}</BookingBlock>}
    </div>
  );
};

export default VariantResult;
