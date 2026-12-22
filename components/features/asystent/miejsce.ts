// MIX-3274: przycisk czatu nie zasłania banera zgód ani dolnego paska na telefonie. Rdzeń ma stały styl
// (16 px od dołu), więc dokładamy regułę do otwartego Shadow DOM i podajemy odstęp zmienną CSS.
// Przesuwa się tylko przycisk; otwarte okno zostaje tam, gdzie stawia je rdzeń.
const BANER = '[role="region"][aria-label="Baner plików cookies"]';
const PASEK = '[data-sticky-bar-panel]';
const WYSOKOSC_PRZYCISKU = 56;
/** Stały nagłówek strony (h-20): przycisk nie wjeżdża na niego. */
const NAGLOWEK = 80;
const STYL = '.uruchom{bottom:var(--mm-czat-dol,16px);visibility:var(--mm-czat-widok,visible)}';

export function pilnujMiejsca(kontener: HTMLElement): () => void {
  const korzen = kontener.querySelector('asystent-czat')?.shadowRoot;
  if (!korzen) return () => undefined;
  const styl = document.createElement('style');
  styl.textContent = STYL;
  korzen.appendChild(styl);

  const rozmiary = typeof ResizeObserver === 'function' ? new ResizeObserver(zaplanuj) : null;
  let klatka = 0;

  function wysokosc(selektor: string): number {
    const element = document.querySelector<HTMLElement>(selektor);
    if (!element) return 0;
    rozmiary?.observe(element);
    return element.offsetHeight;
  }

  function mierz(): void {
    klatka = 0;
    const pasek = document.body.dataset.stickyMobileBar === 'true' ? wysokosc(PASEK) : 0;
    // offsetHeight nie zależy od animacji wjazdu (translate); na komputerze pasek ma 0.
    const zajete = Math.max(wysokosc(BANER), pasek);
    const dol = zajete > 0 ? zajete + 8 : 16;
    const miesciSie = zajete === 0 || dol + WYSOKOSC_PRZYCISKU + NAGLOWEK <= window.innerHeight;
    kontener.style.setProperty('--mm-czat-dol', `${miesciSie ? dol : 16}px`);
    kontener.style.setProperty('--mm-czat-widok', miesciSie ? 'visible' : 'hidden');
  }

  function zaplanuj(): void {
    if (!klatka) klatka = requestAnimationFrame(mierz);
  }

  const zmiany = new MutationObserver(zaplanuj);
  zmiany.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-sticky-mobile-bar'],
  });
  window.addEventListener('resize', zaplanuj);
  mierz();

  return () => {
    if (klatka) cancelAnimationFrame(klatka);
    zmiany.disconnect();
    rozmiary?.disconnect();
    window.removeEventListener('resize', zaplanuj);
  };
}
