// Strona /wycena/ — publiczny kalkulator wyceny (f4b). Intro jest PRERENDEROWANE (SEO/pSEO);
// interaktywny kalkulator montuje się wyłącznie w przeglądarce (guard isPrerendering — w Puppeteerze
// nie ma żywego API, więc nie renderujemy stanu błędu do statycznego HTML).
// MIX-2832: strona w jasnej kolorystyce jasnych podstron (tło bg-gray-50 jak /cennik/, nagłówki
// text-dark, treść text-gray-700, link w secondary), kalkulator w układzie A (karta kroku + prawa
// kolumna od lg). W prerenderze zamiast kalkulatora stoi szkielet w tej samej siatce i karcie (ta
// sama szerokość i wysokość, mniej przesunięć układu). Teksty intro bez zmian.
import React from 'react';
import { Link } from 'react-router-dom';
import Seo from '../common/Seo';
import Container from '../common/Container';
import PublicCalculator from '../features/calculator/PublicCalculator';
import { CalculatorLoading } from '../features/calculator/CalculatorStates';
import { CALC_SHELL, calcGrid, isProjectAsideEnabled } from '../features/calculator/calcUi';
import { getPathBreadcrumbs } from '@/config/breadcrumbs';

const isPrerendering =
  typeof window !== 'undefined' &&
  (window.navigator.userAgent.includes('Headless') || window.isPrerendering === true);

const TRUST = [
  'Widełki z realnego modelu wyceny, nie z sufitu.',
  'Zero zobowiązań — dokładną ofertę ustalamy w rozmowie.',
  'Kilka pytań, kilka minut.',
];

const WycenaCalculator: React.FC = () => (
  <div className="bg-gray-50 text-dark pt-20 min-h-screen font-sans">
    <Seo
      title="Kalkulator wyceny strony i aplikacji — Mixture Marketing"
      description="Policz orientacyjny koszt strony internetowej lub aplikacji w kilka minut. Widełki na podstawie realnego modelu wyceny — bez zobowiązań."
      canonical="/wycena/"
      breadcrumbs={getPathBreadcrumbs('/wycena/')}
    />

    {/* overflow-clip, nie hidden: hidden robi z sekcji kontener przewijania i psuje sticky paska
      widełek na telefonie (MIX-1412); przycina tak samo. */}
    <section className="relative py-16 md:py-24 overflow-clip">
      <Container className="relative">
        <div className="max-w-3xl mb-8 md:mb-10">
          <p className="text-sm font-semibold uppercase tracking-wider text-accent-dark mb-3">
            Kalkulator wyceny
          </p>
          <h1 className="text-4xl md:text-6xl font-extrabold mb-6 leading-tight text-dark">
            Ile kosztuje <span className="text-secondary">Twój projekt?</span>
          </h1>
          <p className="text-gray-700 text-lg leading-relaxed mb-6 max-w-2xl">
            Odpowiedz na kilka pytań o stronie lub aplikacji, którą masz w głowie — pokażemy
            orientacyjne widełki kosztu. To zgrubny przedział na start, nie wiążąca oferta.
          </p>
          <p className="text-gray-700 text-sm mb-6">
            Chcesz najpierw zrozumieć, z czego składa się cena strony? Przeczytaj{' '}
            <Link
              to="/baza-wiedzy/ile-kosztuje-strona-internetowa-rzeszow-2026/"
              className="text-secondary font-semibold underline-offset-2 hover:underline"
            >
              artykuł o kosztach strony internetowej w 2026 roku
            </Link>
            .
          </p>
          <ul className="flex flex-wrap gap-x-8 gap-y-3 text-sm text-gray-700">
            {TRUST.map((t) => (
              <li key={t} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                {t}
              </li>
            ))}
          </ul>
        </div>

        <div className="max-w-6xl">
          {isPrerendering ? (
            <div data-calc-layout="a" className={calcGrid(isProjectAsideEnabled())}>
              <div className={CALC_SHELL}>
                <CalculatorLoading />
              </div>
            </div>
          ) : (
            <PublicCalculator />
          )}
        </div>
      </Container>
    </section>
  </div>
);

export default WycenaCalculator;
