// MIX-1791 (Z7): przyciski „Skopiuj link" i „Udostępnij" pod przyciskami Wstecz/Dalej.
// „Udostępnij" tylko tam, gdzie przeglądarka ma systemowe udostępnianie (Web Share).
// GA4: jedno `calculator_share` na kliknięcie, tylko `method` (copy | native) i `source`;
// bez odpowiedzi, e-maila i linku (allowlista utils/ga4Allowlist.ts i tak by je odrzuciła).
import React, { useRef, useState } from 'react';
import { trackCalculatorShare } from '../../../utils/calculatorTracking';
import { useHideCookieOver } from './useHideCookieOver';

// min-h-12 = 48 px: cel dotyku jak opcje (QuestionField); jasna karta (MIX-2832), fokus globalny.
const BTN =
  'min-h-12 min-w-12 px-4 py-2.5 rounded-xl border border-gray-300 bg-white text-sm font-medium text-dark hover:border-secondary/60 transition';

type Status = 'idle' | 'copied' | 'manual';

const ConfigLinkButtons: React.FC<{ link: string }> = ({ link }) => {
  const [status, setStatus] = useState<Status>('idle');
  const boxRef = useRef<HTMLDivElement>(null);
  useHideCookieOver(boxRef, true, 'configLinkCookie');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copy = async () => {
    trackCalculatorShare({ method: 'copy' });
    try {
      await navigator.clipboard.writeText(link);
      setStatus('copied');
    } catch {
      // Brak schowka albo odmowa przeglądarki: pokazujemy link do ręcznego skopiowania.
      setStatus('manual');
    }
  };

  const share = async () => {
    trackCalculatorShare({ method: 'native' });
    try {
      await navigator.share({ title: 'Moja konfiguracja strony', url: link });
    } catch {
      // Anulowanie okna udostępniania to nie błąd; nic nie pokazujemy.
    }
  };

  return (
    <div ref={boxRef} data-testid="config-link" className="space-y-2">
      <p className="text-sm text-gray-700">
        Wyślij te odpowiedzi wspólnikowi: link otworzy formularz z tymi samymi wyborami.
      </p>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={copy} className={BTN}>
          Skopiuj link
        </button>
        {canShare && (
          <button type="button" onClick={share} className={BTN}>
            Udostępnij
          </button>
        )}
      </div>
      <p aria-live="polite" className="text-sm text-gray-700">
        {status === 'copied' ? 'Link skopiowany.' : ''}
      </p>
      {status === 'manual' && (
        <div className="space-y-1">
          <label htmlFor="calc-config-link" className="block text-sm text-gray-700">
            Nie udało się skopiować automatycznie. Skopiuj link poniżej:
          </label>
          <input
            id="calc-config-link"
            type="text"
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="min-h-12 w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm text-dark"
          />
        </div>
      )}
    </div>
  );
};

export default ConfigLinkButtons;
