// MIX-3274: czat nie zasłania banera zgód, dolnego paska ani menu na telefonie. Rdzeń ma stały styl
// (16 px od dołu), więc dokładamy reguły do otwartego Shadow DOM i podajemy wartości zmiennymi CSS.
// Przycisk staje nad banerem albo paskiem; otwarte okno kończy się nad banerem (MIX-3842), a gdy nie ma
// na to miejsca, chowa się razem z przyciskiem do zamknięcia banera. Przy otwartym menu chowa się całość.
// Rozmowa zostaje, a fokus wraca do pola wiadomości, jeśli tam był i gość nie zajął się innym polem,
// ale tylko gdy na stronie nie ma banera: z banerem klawiatura ekranowa (niższa strona) chowałaby
// okno, a oddany fokus otwierałby ją znowu, bez końca.
const BANER = '[role="region"][aria-label="Baner plików cookies"]';
const PASEK = '[data-sticky-bar-panel]';
const OTWARTE_MENU = '#mobile-menu[aria-hidden="false"]';
/** Niższe okno nie mieści nagłówka, kawałka rozmowy i pola wiadomości. */
const NAJMNIEJSZE_OKNO = 240;
const WYSOKOSC_PRZYCISKU = 56;
/** Stały nagłówek strony (h-20): przycisk nie wjeżdża na niego. */
const NAGLOWEK = 80;
const POLA = 'input,textarea,select,[contenteditable]';
// `.starty` i `.pisanie`: w niskim oknie kurczą się przyciski startowe, nie pole wiadomości.
const STYL =
  '.uruchom{bottom:var(--mm-czat-dol,16px);visibility:var(--mm-czat-widok,visible)}' +
  '.okno{bottom:var(--mm-czat-okno-dol,16px);max-height:var(--mm-czat-okno-max,none);' +
  'visibility:var(--mm-czat-okno-widok,visible)}' +
  '.starty{flex:0 1 auto;min-height:0;overflow:auto}.pisanie{flex:none}';

export function pilnujMiejsca(kontener: HTMLElement): () => void {
  const korzen = kontener.querySelector('asystent-czat')?.shadowRoot;
  if (!korzen) return () => undefined;
  const styl = document.createElement('style');
  styl.textContent = STYL;
  korzen.appendChild(styl);

  const rozmiary = typeof ResizeObserver === 'function' ? new ResizeObserver(zaplanuj) : null;
  let klatka = 0;
  const pole = korzen.querySelector('textarea');
  let oknoByloWidac = true;
  let oddajFokus = false;

  /** Chowane okno traci fokus w przeglądarce, więc pamiętamy, czy był w polu wiadomości. */
  function pilnujFokusu(widac: boolean, baner: number): void {
    if (widac === oknoByloWidac) return;
    oknoByloWidac = widac;
    if (!widac) {
      oddajFokus = korzen!.activeElement === pole;
      return;
    }
    // Tylko bez banera (wtedy widoczność okna nie zależy od wysokości ekranu, więc fokus go znów nie
    // schowa) i gdy nic innego nie trzyma fokusu (także ramka z polem w środku).
    if (baner === 0 && oddajFokus && document.activeElement === document.body)
      pole?.focus({ preventScroll: true });
  }

  function innePole(zdarzenie: FocusEvent): void {
    const cel = zdarzenie.composedPath()[0];
    if (cel instanceof Element && cel.matches(POLA)) oddajFokus = false;
  }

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
    const baner = wysokosc(BANER);
    const zajete = Math.max(baner, pasek);
    // Menu na komputerze ma `lg:hidden` (wysokość 0), choćby zostało „otwarte” po zmianie rozmiaru.
    const menu = (document.querySelector<HTMLElement>(OTWARTE_MENU)?.offsetHeight ?? 0) > 0;
    const dol = zajete > 0 ? zajete + 8 : 16;
    const miesciSie = zajete === 0 || dol + WYSOKOSC_PRZYCISKU + NAGLOWEK <= window.innerHeight;
    kontener.style.setProperty('--mm-czat-dol', `${miesciSie ? dol : 16}px`);
    const oknoMax = window.innerHeight - baner - 8;
    // Bez banera okno NIE zależy od wysokości ekranu; na tym stoi oddawanie fokusu (pilnujFokusu).
    const oknoMiesciSie = baner === 0 || oknoMax >= NAJMNIEJSZE_OKNO;
    // Bez miejsca na okno nie ma też przycisku: stuknięcie nic by nie otworzyło.
    const przycisk = miesciSie && oknoMiesciSie && !menu;
    kontener.style.setProperty('--mm-czat-widok', przycisk ? 'visible' : 'hidden');
    const okno = oknoMiesciSie && !menu;
    kontener.style.setProperty('--mm-czat-okno-widok', okno ? 'visible' : 'hidden');
    if (baner > 0 && oknoMiesciSie) {
      kontener.style.setProperty('--mm-czat-okno-dol', `${baner + 8}px`);
      kontener.style.setProperty('--mm-czat-okno-max', `${oknoMax}px`);
    } else {
      kontener.style.removeProperty('--mm-czat-okno-dol');
      kontener.style.removeProperty('--mm-czat-okno-max');
    }
    // Po ustawieniu zmiennych: w schowane okno przeglądarka nie wpuści fokusu.
    pilnujFokusu(okno, baner);
  }

  function zaplanuj(): void {
    if (!klatka) klatka = requestAnimationFrame(mierz);
  }

  const zmiany = new MutationObserver(zaplanuj);
  zmiany.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-sticky-mobile-bar', 'aria-hidden'],
  });
  window.addEventListener('resize', zaplanuj);
  document.addEventListener('focusin', innePole, true);
  mierz();

  return () => {
    if (klatka) cancelAnimationFrame(klatka);
    zmiany.disconnect();
    rozmiary?.disconnect();
    window.removeEventListener('resize', zaplanuj);
    document.removeEventListener('focusin', innePole, true);
  };
}
