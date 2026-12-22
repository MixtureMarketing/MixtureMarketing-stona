// Leniwy chunk czatu (MIX-3274). Z rdzenia tylko `asystent-rdzen/widzet`: główne wejście to kod serwera.
import { gniazdoOceny, informacjaOPrywatnosci, utworzWidzet } from 'asystent-rdzen/widzet';
import {
  FORMULARZ,
  PRYWATNOSC,
  wygladDlaHosta,
} from '@/functions/api/_asystent/ustawieniaPubliczne';
import { pilnujMiejsca } from './miejsce';
import { pobierzTokenTurnstile } from './turnstile';

export interface Czat {
  pokaz(widoczny: boolean): void;
  zniszcz(): void;
}

/** MIX-3921 K6: tu wracające okno (z panelem wyników) zasłaniałoby nagłówek otwartej strony. */
export const SREDNI_EKRAN = '(min-width: 900px) and (max-width: 1100px)';
const HISTORIA = 'asystent:historia:/api/asystent';

/** Znacznik „wróć z otwartym oknem” po kliknięciu karty gaśnie; rozmowa i karty zostają pod przyciskiem. */
function bezPowrotuNaSrednim(): void {
  try {
    if (!window.matchMedia?.(SREDNI_EKRAN).matches) return;
    const stan = window.sessionStorage.getItem(HISTORIA);
    // Cudzysłów w treści wiadomości jest w JSON poprzedzony `\`, więc trafia tylko w klucz.
    if (stan?.includes('"powrot":true')) {
      window.sessionStorage.setItem(HISTORIA, stan.replaceAll('"powrot":true', '"powrot":false'));
    }
  } catch {
    // magazyn niedostępny = nie ma też powrotu
  }
}

export function uruchomCzat(): Czat {
  bezPowrotuNaSrednim();
  const kontener = document.createElement('div');
  kontener.setAttribute('data-mm-asystent', '');
  document.body.appendChild(kontener);
  const wyglad = wygladDlaHosta(window.location.hostname);
  const widzet = utworzWidzet({
    kontener,
    wyglad,
    formularz: FORMULARZ.wlaczony ? FORMULARZ : undefined,
    pobierzTokenTurnstile,
    gniazda: {
      przedPierwsza: informacjaOPrywatnosci({
        ...PRYWATNOSC,
        dozwoloneDomeny: wyglad.dozwoloneDomeny,
      }),
      poZakonczeniu: gniazdoOceny(),
    },
  });
  const przestanPilnowac = pilnujMiejsca(kontener);
  return {
    pokaz: (widoczny) => {
      kontener.hidden = !widoczny;
    },
    zniszcz: () => {
      przestanPilnowac();
      widzet.zniszcz();
      kontener.remove();
    },
  };
}
