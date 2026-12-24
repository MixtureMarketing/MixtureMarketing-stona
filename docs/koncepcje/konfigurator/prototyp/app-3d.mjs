// Wariant 3D: najpierw lekki SVG, potem model 3D. Bez WebGL, przy oszczędzaniu danych
// albo na słabym urządzeniu zostaje SVG, a 3D tylko na wyraźne kliknięcie.
import { poWejsciuWWidok, oznaczGotowe } from './widocznosc.mjs';

const korzen = document.querySelector('#konfigurator');
const oszczedny = () =>
  navigator.connection?.saveData === true || (navigator.deviceMemory ?? 8) <= 2;

poWejsciuWWidok(korzen, async () => {
  const [{ uruchom }, { utworz2d }] = await Promise.all([
    import('./ui.mjs'),
    import('./widok2d.mjs'),
  ]);
  const pole = korzen.querySelector('#podglad');
  const plaski = utworz2d(pole);
  let widok = plaski;
  const stan = uruchom(korzen, (k) => widok.ustaw(k));

  const przycisk = korzen.querySelector('#pokaz3d');
  const komunikat = korzen.querySelector('#stan3d');
  async function wlacz3d() {
    przycisk.hidden = true;
    komunikat.textContent = 'Wczytuję model 3D…';
    const warstwa = document.createElement('div');
    warstwa.style.cssText = 'position:absolute;inset:0;visibility:hidden';
    pole.appendChild(warstwa);
    try {
      const { utworz3d } = await import('./widok3d.mjs');
      const model = new URLSearchParams(location.search).get('ciezki')
        ? 'stol-ciezki.glb'
        : 'stol.glb';
      const bryla = await utworz3d(warstwa, new URL(model, location.href).href);
      widok = bryla;
      bryla.ustaw(stan.aktualna());
      pole.querySelector('svg').remove();
      warstwa.style.visibility = 'visible';
      komunikat.textContent = 'Przeciągnij w poziomie, aby obrócić.';
      korzen.querySelector('#obrot').hidden = false;
      korzen.querySelector('#w-lewo').onclick = () => bryla.obroc(-Math.PI / 8);
      korzen.querySelector('#w-prawo').onclick = () => bryla.obroc(Math.PI / 8);
      requestAnimationFrame(() => requestAnimationFrame(() => oznaczGotowe('3d')));
    } catch {
      warstwa.remove();
      komunikat.textContent = 'Podgląd 3D jest niedostępny, zostaje rysunek 2D.';
      oznaczGotowe('3d-niedostepne');
    }
  }
  przycisk.onclick = wlacz3d;
  if (oszczedny()) {
    przycisk.hidden = false;
    oznaczGotowe('2d');
  } else {
    await wlacz3d();
  }
});
