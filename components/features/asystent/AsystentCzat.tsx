import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useDeferUntilLoad } from '@/hooks/useDeferUntilLoad';
import type { Czat } from './uruchom';

// Trasy bez czatu (react-router dopasowuje je bez względu na wielkość liter).
const BEZ_CZATU = /^\/+(portal|admin)(\/|$)/i;

/**
 * MIX-3274: bramka widżetu czatu w głównym bundlu. Sama nic nie rysuje: po starcie strony doładowuje
 * `uruchom.ts` i trzyma jedną instancję. Zmiana trasy jej nie przemontowuje, tylko chowa i pokazuje.
 */
export default function AsystentCzat({ ukryty = false }: { ukryty?: boolean }) {
  const { pathname } = useLocation();
  const gotowe = useDeferUntilLoad();
  const widoczny = !ukryty && !BEZ_CZATU.test(pathname);
  const [start, setStart] = useState(false);
  if (gotowe && widoczny && !start) setStart(true);

  const czat = useRef<Czat | null>(null);
  const widocznyTeraz = useRef(widoczny);
  useEffect(() => {
    widocznyTeraz.current = widoczny;
    czat.current?.pokaz(widoczny);
  }, [widoczny]);

  useEffect(() => {
    // Warunek z literałem, żeby przy wyłączonym przełączniku Rollup wyciął cały chunk czatu.
    if (import.meta.env.VITE_MM_ASYSTENT === '1' && start) {
      let porzucony = false;
      import('./uruchom')
        .then(({ uruchomCzat }) => {
          if (porzucony) return;
          czat.current = uruchomCzat();
          czat.current.pokaz(widocznyTeraz.current);
        })
        // Czat jest dodatkiem: nieudane pobranie nie rusza strony.
        .catch(() => undefined);
      return () => {
        porzucony = true;
        czat.current?.zniszcz();
        czat.current = null;
      };
    }
    return undefined;
  }, [start]);

  return null;
}
