import React from 'react';
import { Link, type LinkProps } from 'react-router-dom';

/**
 * Odnośnik wewnątrz zdania: zawsze podkreślony, nie tylko po najechaniu.
 *
 * axe `link-in-text-block` (WCAG 1.4.1): link o tej samej grubości pisma co tekst obok,
 * wyróżniony samym kolorem, jest niewidoczny dla osób nierozróżniających barw. Podkreślenie
 * ma te same wartości co `.prose a` w index.css. Kolor podaje miejsce użycia w `className`.
 */
const TextLink: React.FC<LinkProps> = ({ className = '', ...rest }) => (
  <Link
    {...rest}
    className={`underline decoration-1 underline-offset-2 hover:decoration-2 ${className}`.trim()}
  />
);

export default TextLink;
