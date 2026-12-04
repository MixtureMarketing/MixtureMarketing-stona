// MIX-2793: układ kroku kalkulatora w wariantach wyglądu (`?wariant=a|b|c`). Dostaje gotowe węzły
// z CalculatorForm (postęp, treść kroku, pasek ceny, przyciski, link, klauzula, podgląd) i układa je
// po swojemu; logika kroków i wysyłki zostaje w CalculatorForm. Stan „liczę” = nakładka na karcie
// (formularz zostaje zamontowany pod spodem).
import React from 'react';
import { NEW_UI_CONTRAST, NEW_UI_SHELL } from './calcUi';
import type { CalcVariant } from './calcVariant';
import { SubmittingOverlay } from './VariantParts';

interface VariantFormLayoutProps {
  variant: CalcVariant;
  submitting: boolean;
  progress: React.ReactNode;
  /** Pytania albo krok kontaktu + podsumowanie błędów. */
  body: React.ReactNode;
  liveBar?: React.ReactNode;
  buttons: React.ReactNode;
  configLink?: React.ReactNode;
  rodo: React.ReactNode;
  configPreview?: React.ReactNode;
  /** Wariant A: prawa kolumna „Twój projekt”. */
  aside?: React.ReactNode;
  /** Wariant B: cena w pasku nagłówka karty. */
  headerPrice?: React.ReactNode;
}

const VariantFormLayout: React.FC<VariantFormLayoutProps> = ({
  variant,
  submitting,
  progress,
  body,
  liveBar,
  buttons,
  configLink,
  rodo,
  configPreview,
  aside,
  headerPrice,
}) => {
  // A „Kolumna z projektem”: od lg karta kroku + prawa kolumna (aside, sticky); podgląd
  // konfiguracji tylko poniżej lg (od lg zakres pokazuje kolumna, bez dublowania).
  if (variant === 'a')
    return (
      <div
        data-calc-layout="a"
        className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start"
      >
        <div className={`relative ${NEW_UI_SHELL}`}>
          <div className="space-y-6 md:space-y-8">
            {progress}
            {body}
            {liveBar}
            {buttons}
            {configLink}
            {rodo}
            {configPreview && <div className="lg:hidden">{configPreview}</div>}
          </div>
          <SubmittingOverlay variant="a" active={submitting} />
        </div>
        {aside}
      </div>
    );

  // B „Jasna karta”: biała karta, w pasku nagłówka (secondary) postęp i cena; link i podgląd
  // konfiguracji (klasy pod granat) pod kartą, na granacie.
  if (variant === 'b')
    return (
      <div data-calc-layout="b" className="space-y-6">
        <div className="relative -mx-4 overflow-hidden bg-white text-[#374151] shadow-xl sm:mx-0 sm:rounded-3xl">
          <div className="flex flex-col gap-3 bg-secondary px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6 md:px-10">
            <div className="min-w-0 flex-1">{progress}</div>
            {headerPrice}
          </div>
          <div className="space-y-6 p-4 sm:p-6 md:p-10">
            {body}
            {buttons}
            {rodo}
          </div>
          <SubmittingOverlay variant="b" active={submitting} />
        </div>
        {(configLink || configPreview) && (
          <div className={`space-y-6 ${NEW_UI_CONTRAST}`}>
            {configLink}
            {configPreview}
          </div>
        )}
      </div>
    );

  // C „Skupiony”: jedna wąska kolumna, cena jedną linią u dołu karty tuż nad przyciskami.
  return (
    <div data-calc-layout="c" className={`relative ${NEW_UI_SHELL}`}>
      <div className="space-y-6 md:space-y-8">
        {progress}
        {body}
        {liveBar}
        {buttons}
        {configLink}
        {rodo}
        {configPreview}
      </div>
      <SubmittingOverlay variant="c" active={submitting} />
    </div>
  );
};

export default VariantFormLayout;
