// Wariant 2D: podgląd SVG dorysowany po wejściu konfiguratora w widok.
import { poWejsciuWWidok, oznaczGotowe } from './widocznosc.mjs';

const korzen = document.querySelector('#konfigurator');
poWejsciuWWidok(korzen, async () => {
  const [{ uruchom }, { utworz2d }] = await Promise.all([
    import('./ui.mjs'),
    import('./widok2d.mjs'),
  ]);
  const podglad = utworz2d(korzen.querySelector('#podglad'));
  uruchom(korzen, (k) => podglad.ustaw(k));
  oznaczGotowe('2d');
});
