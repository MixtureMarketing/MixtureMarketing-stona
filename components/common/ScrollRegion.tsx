import React from 'react';

/**
 * Przewijany poziomo obszar (tabela porównawcza, blok kodu) osiągalny z klawiatury.
 *
 * axe `scrollable-region-focusable` (WCAG 2.1.1): kontener z overflow, w którym nie ma
 * nic fokusowalnego, jest dla użytkownika klawiatury martwy — nie da się przewinąć
 * strzałkami do ukrytych kolumn / końca linii. `tabIndex=0` daje fokus, `role="region"` +
 * `aria-label` nazywa przystanek, żeby czytnik nie ogłaszał anonimowej „grupy".
 */

/**
 * Ten sam pierścień co globalny `:focus-visible` w index.css, ale jako klasy: globalny to
 * `box-shadow` w warstwie base, więc kontener z `shadow-*` go nadpisywał i fokus był niewidoczny.
 */
const FOCUS_RING = 'focus-visible:ring-2 focus-visible:ring-secondary focus-visible:ring-offset-2';

interface ScrollRegionProps extends React.HTMLAttributes<HTMLElement> {
  /** Nazwa obszaru ogłaszana przez czytnik ekranu (np. „Tabela porównawcza: …"). */
  label: string;
  /** Element kontenera — `pre` dla bloków kodu (zachowuje semantykę i białe znaki). */
  as?: 'div' | 'pre';
  children: React.ReactNode;
}

const ScrollRegion: React.FC<ScrollRegionProps> = ({
  label,
  as = 'div',
  className = 'overflow-x-auto',
  children,
  ...rest
}) => {
  return React.createElement(
    as,
    {
      ...rest,
      className: `${className} ${FOCUS_RING}`,
      tabIndex: 0,
      role: 'region',
      'aria-label': label,
    },
    children,
  );
};

export default ScrollRegion;
