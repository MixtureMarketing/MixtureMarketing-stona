import React from 'react';
import { Link } from 'react-router-dom';
import { isAudytNaZywoEnabled } from '@/config/flags';
import { buttonClassName } from '@/components/common/Button';
import Container from '@/components/common/Container';
import { T15 } from './audytTeksty';

/**
 * MIX-2579 (Z15, spec MIX-1315 sekcja 8, decyzja MIX-1329 1A): przycisk T15 prowadzi do E1 audytu
 * na żywo (`/audyt-360/`, ekran startu Z9). Stoi w nagłówku (DesktopMenu, oba menu mobilne) i co 2–3
 * sekcje na stronach usług (AudytWejscieSekcja). Za tą samą flagą co audyt na żywo: wyłączona =
 * komponent nic nie renderuje (DOM jak w bazie). Treść wyłącznie z audytTeksty.ts (T15).
 */
export const ADRES_E1 = '/audyt-360/';

interface LinkProps {
  /** Dodatkowe klasy do wyglądu przycisku marki (wariant `wariant`). */
  className?: string;
  /** Wygląd przycisku marki: `secondary` na jasnym tle, `white` na ciemnym. */
  wariant?: 'secondary' | 'white';
  /** Pełne klasy zamiast przycisku marki (menu mobilne B ma własne style `mmb-*`). */
  klasy?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}

/** Sam link-przycisk (nagłówek). Wyłączona flaga = null. */
export const AudytWejscieLink: React.FC<LinkProps> = ({
  className = '',
  wariant = 'secondary',
  klasy,
  style,
  onClick,
}) => {
  if (!isAudytNaZywoEnabled()) return null;
  return (
    <Link
      to={ADRES_E1}
      onClick={onClick}
      style={style}
      data-testid="audyt-wejscie"
      className={klasy ?? buttonClassName(wariant, 'sm', `whitespace-nowrap ${className}`)}
    >
      {T15}
    </Link>
  );
};

/** Pas z przyciskiem między sekcjami strony usługi. Wyłączona flaga = null (bez pustego pasa). */
const AudytWejscieSekcja: React.FC = () => {
  if (!isAudytNaZywoEnabled()) return null;
  return (
    // relative z-20: następna sekcja bywa podciągnięta ujemnym marginesem (np. -mt-12 w
    // MarketingSeo) i bez tego przykrywała dół przycisku.
    <div data-testid="audyt-wejscie-sekcja" className="relative z-20 py-8 md:py-10">
      <Container className="flex justify-center">
        <Link
          to={ADRES_E1}
          data-testid="audyt-wejscie"
          className={buttonClassName('primary', 'md', 'min-h-12 text-center')}
        >
          {T15}
        </Link>
      </Container>
    </div>
  );
};

export default AudytWejscieSekcja;
