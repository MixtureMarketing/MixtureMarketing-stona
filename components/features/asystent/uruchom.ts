// Leniwy chunk czatu (MIX-3274). Z rdzenia tylko `asystent-rdzen/widzet`: główne wejście to kod serwera.
import { gniazdoOceny, informacjaOPrywatnosci, utworzWidzet } from 'asystent-rdzen/widzet';
import { FORMULARZ, PRYWATNOSC, WYGLAD } from '@/functions/api/_asystent/ustawieniaPubliczne';
import { pilnujMiejsca } from './miejsce';
import { pobierzTokenTurnstile } from './turnstile';

export interface Czat {
  pokaz(widoczny: boolean): void;
  zniszcz(): void;
}

export function uruchomCzat(): Czat {
  const kontener = document.createElement('div');
  kontener.setAttribute('data-mm-asystent', '');
  document.body.appendChild(kontener);
  const widzet = utworzWidzet({
    kontener,
    wyglad: WYGLAD,
    formularz: FORMULARZ.wlaczony ? FORMULARZ : undefined,
    pobierzTokenTurnstile,
    gniazda: {
      przedPierwsza: informacjaOPrywatnosci({
        ...PRYWATNOSC,
        dozwoloneDomeny: WYGLAD.dozwoloneDomeny,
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
