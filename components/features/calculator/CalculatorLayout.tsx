// MIX-2832: układ kroku kalkulatora /wycena/ (układ A z MIX-2793, jedyny wygląd). Dostaje gotowe
// węzły z CalculatorForm (postęp, treść kroku, pasek ceny, przyciski, link, klauzula, podgląd) i
// układa je: od lg karta kroku + prawa kolumna „Twój projekt” (sticky). Logika kroków i wysyłki
// zostaje w CalculatorForm. Stan „liczę” = nakładka na karcie (formularz zostaje pod spodem).
import React from 'react';
import { CALC_SHELL, calcGrid } from './calcUi';
import { SubmittingOverlay } from './CalculatorParts';

interface CalculatorLayoutProps {
  submitting: boolean;
  progress: React.ReactNode;
  /** Pytania albo krok kontaktu + podsumowanie błędów. */
  body: React.ReactNode;
  liveBar?: React.ReactNode;
  buttons: React.ReactNode;
  configLink?: React.ReactNode;
  rodo: React.ReactNode;
  configPreview?: React.ReactNode;
  /** Prawa kolumna „Twój projekt” (od lg); brak = jedna karta. */
  aside?: React.ReactNode;
}

const CalculatorLayout: React.FC<CalculatorLayoutProps> = ({
  submitting,
  progress,
  body,
  liveBar,
  buttons,
  configLink,
  rodo,
  configPreview,
  aside,
}) => (
  // Podgląd konfiguracji tylko poniżej lg (od lg zakres pokazuje kolumna, bez dublowania).
  <div data-calc-layout="a" className={calcGrid(Boolean(aside))}>
    <div className={`relative ${CALC_SHELL}`}>
      <div className="space-y-6 md:space-y-8">
        {progress}
        {body}
        {liveBar}
        {buttons}
        {configLink}
        {rodo}
        {configPreview && <div className="lg:hidden">{configPreview}</div>}
      </div>
      <SubmittingOverlay active={submitting} />
    </div>
    {aside}
  </div>
);

export default CalculatorLayout;
