// Stany brzegowe kalkulatora: ładowanie pytań i błąd ładowania (po ludzku, bez technicznych kodów).
// MIX-1867: szkielet w kształcie pierwszego kroku (pasek postępu, nagłówek, karta opcji), żeby po
// załadowaniu pytań treść nie skakała (CLS), i błąd z przyciskiem-pigułką. MIX-2832: jasna
// kolorystyka (karta na bieli, tekst text-gray-700, nagłówek text-dark).
import React from 'react';
import { CALC_UI } from './calcUi';

export const CalculatorLoading: React.FC = () => {
  const bar = 'rounded-full bg-gray-200 motion-safe:animate-pulse';
  return (
    <div
      role="status"
      aria-busy="true"
      data-testid="calc-loading"
      className="space-y-6 md:space-y-8"
    >
      <div className="space-y-3">
        <p className="text-sm text-gray-700">Ładuję kalkulator…</p>
        <div className={`h-2 w-full ${bar}`} />
      </div>
      <div aria-hidden="true" className="space-y-4">
        <div className={`h-8 w-48 ${bar}`} />
        <div className="space-y-4">
          <div className={`h-5 w-2/3 ${bar}`} />
          <div className="grid gap-3 sm:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-12 rounded-2xl bg-gray-100 motion-safe:animate-pulse" />
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="flex justify-end border-t border-gray-100 pt-6">
        <div className={`h-12 w-32 ${bar}`} />
      </div>
    </div>
  );
};

interface LoadErrorProps {
  onRetry: () => void;
}

export const CalculatorLoadError: React.FC<LoadErrorProps> = ({ onRetry }) => (
  <div role="alert" data-testid="calc-load-error" className="space-y-5 py-8 text-center">
    <h2 className="text-2xl font-extrabold tracking-tight text-dark">
      Nie udało się załadować kalkulatora
    </h2>
    <p className="mx-auto max-w-md leading-relaxed text-gray-700">
      To może być chwilowy problem z połączeniem. Spróbuj ponownie za chwilę.
    </p>
    <button type="button" onClick={onRetry} className={CALC_UI.btnPrimary}>
      Spróbuj ponownie
    </button>
  </div>
);
