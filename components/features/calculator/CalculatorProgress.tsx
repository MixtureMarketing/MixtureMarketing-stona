// MIX-1867: pasek postępu kroków kalkulatora (nowy wygląd). Tekst „Krok N z M” + nazwa kroku,
// pasek z rolą progressbar (czytnik ekranu dostaje numer i nazwę kroku) i — od 640 px — lista
// nazw kroków z zaznaczonym bieżącym (aria-current="step"). Szerokość paska w CSS, bez JS po
// renderze; przejście szerokości tylko przy braku prefers-reduced-motion.
import React from 'react';
import { useCalcVariant } from './calcVariant';

interface CalculatorProgressProps {
  /** Indeks bieżącego kroku (od 0). */
  current: number;
  /** Nazwy kroków w kolejności. */
  labels: string[];
}

const pad2 = (n: number) => String(n).padStart(2, '0');

const CalculatorProgress: React.FC<CalculatorProgressProps> = ({ current, labels }) => {
  const total = labels.length;
  const n = current + 1;
  const pct = total > 0 ? Math.round((n / total) * 100) : 0;
  // MIX-2793: warianty wyglądu (`?wariant=`); bez wariantu render jak dotąd.
  const v = useCalcVariant();
  const bar = (track: string, fill: string) => (
    <div
      role="progressbar"
      aria-label="Postęp wyceny"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={n}
      aria-valuetext={`Krok ${n} z ${total}: ${labels[current]}`}
      className={`overflow-hidden rounded-full ${track}`}
    >
      <div
        data-testid="calc-progress-fill"
        className={`h-full rounded-full motion-safe:transition-[width] motion-safe:duration-500 ${fill}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
  if (v === 'b') {
    // Pasek nagłówka białej karty (secondary): biały tekst, bez listy nazw kroków.
    return (
      <div data-testid="calc-progress" className="space-y-2">
        <p className="text-sm text-white/90">
          <span className="font-extrabold text-white">
            Krok {n} z {total}
          </span>
          <span aria-hidden="true"> · </span>
          <span className="sr-only">: </span>
          {labels[current]}
        </p>
        {bar('h-1.5 bg-white/20', 'bg-white')}
      </div>
    );
  }
  if (v === 'c') {
    // Duży licznik „01 / 04” nad tytułem kroku; czytnik dostaje „Krok N z M: nazwa”.
    return (
      <div data-testid="calc-progress" className="space-y-3">
        <p className="text-4xl font-extrabold tracking-tight text-primary md:text-5xl">
          <span aria-hidden="true">
            {pad2(n)} / {pad2(total)}
          </span>
          <span className="sr-only">
            Krok {n} z {total}: {labels[current]}
          </span>
        </p>
        {bar('h-1 bg-white/10', 'bg-primary')}
      </div>
    );
  }
  return (
    <div data-testid="calc-progress" className="space-y-3">
      <p className="text-sm text-white/75">
        <span className="font-extrabold text-white">
          Krok {n} z {total}
        </span>
        <span aria-hidden="true"> · </span>
        <span className="sr-only">: </span>
        {labels[current]}
      </p>
      <div
        role="progressbar"
        aria-label="Postęp wyceny"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={n}
        aria-valuetext={`Krok ${n} z ${total}: ${labels[current]}`}
        className="h-2 overflow-hidden rounded-full bg-white/10"
      >
        <div
          data-testid="calc-progress-fill"
          className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <ol className="hidden gap-2 sm:grid" style={{ gridTemplateColumns: `repeat(${total}, 1fr)` }}>
        {labels.map((l, i) => (
          <li
            key={`${i}-${l}`}
            aria-current={i === current ? 'step' : undefined}
            className={`truncate text-xs ${
              i === current ? 'font-extrabold text-white' : 'text-white/75'
            }`}
          >
            {l}
          </li>
        ))}
      </ol>
    </div>
  );
};

export default CalculatorProgress;
