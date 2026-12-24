import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CookieBanner from '@/components/features/CookieBanner';
import MobileMenu from '@/components/layout/MobileMenu';
import MobileMenuB from '@/components/layout/MobileMenuB';
import { pilnujMiejsca } from '@/components/features/asystent/miejsce';
import { uruchomCzat, type Czat } from '@/components/features/asystent/uruchom';

vi.mock('@/utils/analytics', async (oryginal) => ({
  ...(await oryginal<typeof import('@/utils/analytics')>()),
  applyConsent: vi.fn(),
}));

/** jsdom nie liczy układu: wysokości banera i paska podajemy z atrybutu testowego. */
let wysokosci: { baner: number; pasek: number; menu: number };
let czat: Czat | undefined;

const kontener = () => document.querySelector<HTMLElement>('[data-mm-asystent]')!;
const dol = () => kontener().style.getPropertyValue('--mm-czat-dol');
const widok = () => kontener().style.getPropertyValue('--mm-czat-widok');
const styl = () =>
  [...kontener().querySelector('asystent-czat')!.shadowRoot!.querySelectorAll('style')]
    .map((s) => s.textContent)
    .join('\n');

const dodaj = (atrybuty: Record<string, string>) => {
  const e = document.createElement('div');
  for (const [n, v] of Object.entries(atrybuty)) e.setAttribute(n, v);
  document.body.appendChild(e);
  return e;
};
const baner = () => dodaj({ role: 'region', 'aria-label': 'Baner plików cookies' });
const pasek = () => dodaj({ 'data-sticky-bar-panel': '' });

beforeEach(() => {
  localStorage.clear();
  wysokosci = { baner: 300, pasek: 68, menu: 640 };
  vi.stubGlobal('innerHeight', 640);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.getAttribute('aria-label') === 'Baner plików cookies') return wysokosci.baner;
    if (this.hasAttribute('data-sticky-bar-panel')) return wysokosci.pasek;
    if (this.id === 'mobile-menu') return wysokosci.menu;
    return 0;
  });
});
afterEach(() => {
  czat?.zniszcz();
  czat = undefined;
  document.body.innerHTML = '';
  delete document.body.dataset.stickyMobileBar;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('przycisk czatu a dół ekranu', () => {
  it('reguła trafia w przycisk rdzenia i stoi po jego stylu', () => {
    czat = uruchomCzat();
    const korzen = kontener().querySelector('asystent-czat')!.shadowRoot!;
    expect(korzen.querySelector('button.uruchom')).not.toBeNull();
    const css = styl();
    expect(css).toContain(
      '.uruchom{bottom:var(--mm-czat-dol,16px);visibility:var(--mm-czat-widok,visible)}',
    );
    expect(css.indexOf('var(--mm-czat-dol')).toBeGreaterThan(css.indexOf('bottom:16px'));
    expect([dol(), widok()]).toEqual(['16px', 'visible']);
  });

  it('staje nad prawdziwym banerem zgód i wraca po jego zamknięciu', async () => {
    czat = uruchomCzat();
    render(
      <MemoryRouter>
        <CookieBanner />
      </MemoryRouter>,
    );
    const odrzuc = await screen.findByRole('button', { name: 'Odrzuć opcjonalne' });
    await vi.waitFor(() => expect(dol()).toBe('308px'));
    expect(widok()).toBe('visible');
    odrzuc.click();
    await vi.waitFor(() => expect(dol()).toBe('16px'));
  });

  it('staje nad paskiem tylko, gdy pasek jest pokazany', async () => {
    pasek();
    czat = uruchomCzat();
    expect(dol()).toBe('16px');
    document.body.dataset.stickyMobileBar = 'true';
    await vi.waitFor(() => expect(dol()).toBe('76px'));
    delete document.body.dataset.stickyMobileBar;
    await vi.waitFor(() => expect(dol()).toBe('16px'));
  });

  it('pasek ukryty na komputerze (wysokość 0) nie podnosi przycisku', () => {
    wysokosci.pasek = 0;
    pasek();
    document.body.dataset.stickyMobileBar = 'true';
    czat = uruchomCzat();
    expect(dol()).toBe('16px');
  });

  it('baner i pasek naraz: liczy wyższy', () => {
    baner();
    pasek();
    document.body.dataset.stickyMobileBar = 'true';
    czat = uruchomCzat();
    expect(dol()).toBe('308px');
  });

  it('bez miejsca przycisk się chowa; po zmianie rozmiaru okna wraca', async () => {
    // Sam pasek: przy banerze wcześniej działa ostrzejszy próg okna (MIX-3842 K1).
    wysokosci.pasek = 497; // 497 + 8 + 56 + 80 = 641 > 640
    pasek();
    document.body.dataset.stickyMobileBar = 'true';
    czat = uruchomCzat();
    expect(widok()).toBe('hidden');
    vi.stubGlobal('innerHeight', 641);
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(widok()).toBe('visible'));
    expect(dol()).toBe('505px');
  });

  it.each([
    [392, 'visible'],
    [393, 'hidden'],
    [497, 'hidden'],
  ])('baner %i px na ekranie 640: przycisk %s, tak jak okno', (wysokosc, oczekiwane) => {
    wysokosci.baner = wysokosc;
    baner();
    czat = uruchomCzat();
    expect([widok(), kontener().style.getPropertyValue('--mm-czat-okno-widok')]).toEqual([
      oczekiwane,
      oczekiwane,
    ]);
  });

  it('przycisk schowany przez baner wraca po jego zamknięciu albo powiększeniu ekranu', async () => {
    wysokosci.baner = 500;
    const b = baner();
    czat = uruchomCzat();
    expect(widok()).toBe('hidden');
    vi.stubGlobal('innerHeight', 748);
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(widok()).toBe('visible'));
    vi.stubGlobal('innerHeight', 640);
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(widok()).toBe('hidden'));
    b.remove();
    await vi.waitFor(() => expect([widok(), dol()]).toEqual(['visible', '16px']));
  });

  it('po zniszcz() nie mierzy dalej; kontener bez widżetu to pusta funkcja', async () => {
    czat = uruchomCzat();
    const stary = kontener();
    czat.zniszcz();
    czat = undefined;
    baner();
    window.dispatchEvent(new Event('resize'));
    await new Promise((r) => requestAnimationFrame(r));
    expect(stary.style.getPropertyValue('--mm-czat-dol')).toBe('16px');
    expect(() => pilnujMiejsca(document.createElement('div'))()).not.toThrow();
  });
});

const zmienna = (n: string) => kontener().style.getPropertyValue(`--mm-czat-${n}`);
const okno = () => [zmienna('okno-widok'), zmienna('okno-dol'), zmienna('okno-max')];
const menuProps = {
  setIsOpen: () => undefined,
  activeDropdown: null,
  toggleDropdownMobile: () => undefined,
  handleAnchorLink: () => undefined,
  location: { pathname: '/' },
  openModal: () => undefined,
};

describe('MIX-3842 K1: otwarte menu mobilne chowa czat', () => {
  it.each([
    ['menu A', MobileMenu],
    ['menu B', MobileMenuB],
  ])('%s: chowa przycisk i okno, po zamknięciu wracają', async (_n, Menu) => {
    const drzewo = (otwarte: boolean) => (
      <MemoryRouter>
        <Menu {...menuProps} isOpen={otwarte} />
      </MemoryRouter>
    );
    const widokMenu = render(drzewo(false));
    czat = uruchomCzat();
    expect([widok(), zmienna('okno-widok')]).toEqual(['visible', 'visible']);
    widokMenu.rerender(drzewo(true));
    await vi.waitFor(() => expect(widok()).toBe('hidden'));
    expect(zmienna('okno-widok')).toBe('hidden');
    widokMenu.rerender(drzewo(false));
    await vi.waitFor(() => expect(widok()).toBe('visible'));
    expect(zmienna('okno-widok')).toBe('visible');
  });

  it('sama zmiana aria-hidden wystarcza; menu niewidoczne na komputerze (wysokość 0) nie chowa', async () => {
    const menu = dodaj({ id: 'mobile-menu', 'aria-hidden': 'true' });
    czat = uruchomCzat();
    expect(widok()).toBe('visible');
    menu.setAttribute('aria-hidden', 'false');
    await vi.waitFor(() => expect(widok()).toBe('hidden'));
    wysokosci.menu = 0;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(widok()).toBe('visible'));
    expect(zmienna('okno-widok')).toBe('visible');
  });
});

describe('MIX-3842 K2: otwarte okno a baner zgód', () => {
  it('reguły okna stoją w Shadow DOM po stylu rdzenia', () => {
    czat = uruchomCzat();
    const css = styl();
    const regula =
      '.okno{bottom:var(--mm-czat-okno-dol,16px);max-height:var(--mm-czat-okno-max,none);' +
      'visibility:var(--mm-czat-okno-widok,visible)}';
    expect(css).toContain(regula);
    expect(css.indexOf(regula)).toBeGreaterThan(css.indexOf('height:100dvh'));
    expect(css).toContain('.starty{flex:0 1 auto;min-height:0;overflow:auto}.pisanie{flex:none}');
    expect(
      czat && kontener().querySelector('asystent-czat')!.shadowRoot!.querySelector('.okno'),
    ).not.toBeNull();
    expect(okno()).toEqual(['visible', '', '']);
  });

  it('z banerem okno kończy się nad nim; po zamknięciu banera wraca na miejsce', async () => {
    czat = uruchomCzat();
    const b = baner();
    await vi.waitFor(() => expect(okno()).toEqual(['visible', '308px', '332px']));
    b.remove();
    await vi.waitFor(() => expect(okno()).toEqual(['visible', '', '']));
  });

  it.each([
    [392, ['visible', '400px', '240px']],
    [393, ['hidden', '', '']],
  ])('baner %i px na ekranie 640: %j', (wysokosc, oczekiwane) => {
    wysokosci.baner = wysokosc;
    baner();
    czat = uruchomCzat();
    expect(okno()).toEqual(oczekiwane);
  });

  it('schowane okno wraca, gdy baner zmaleje; rozmowa i otwarte okno zostają', async () => {
    wysokosci.baner = 500;
    const b = baner();
    czat = uruchomCzat();
    const korzen = kontener().querySelector('asystent-czat')!.shadowRoot!;
    korzen.querySelector<HTMLButtonElement>('.uruchom')!.click();
    const pole = korzen.querySelector('textarea')!;
    pole.value = 'nie zgub mnie';
    expect(zmienna('okno-widok')).toBe('hidden');
    b.remove();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('visible'));
    expect(korzen.querySelector('.okno')!.hasAttribute('hidden')).toBe(false);
    expect(pole.value).toBe('nie zgub mnie');
  });

  it('sam pasek nie zmienia okna (na telefonie jest pełnoekranowe)', () => {
    pasek();
    document.body.dataset.stickyMobileBar = 'true';
    czat = uruchomCzat();
    expect(dol()).toBe('76px');
    expect(okno()).toEqual(['visible', '', '']);
  });
});

describe('MIX-3842 K2: fokus po powrocie okna', () => {
  const korzen = () => kontener().querySelector('asystent-czat')!.shadowRoot!;
  const pole = () => korzen().querySelector('textarea')!;
  const fokus = () => korzen().activeElement;

  /** Otwarte okno ze szkicem i fokusem w polu; baner chowa je, a jsdom sam nie zdejmuje fokusu. */
  async function schowane(przed: () => void = () => undefined) {
    czat = uruchomCzat();
    korzen().querySelector<HTMLButtonElement>('.uruchom')!.click();
    pole().value = 'szkic';
    expect(fokus()).toBe(pole());
    przed();
    wysokosci.baner = 500;
    const b = baner();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    pole().blur();
    expect(fokus()).toBeNull();
    return async () => {
      b.remove();
      await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('visible'));
    };
  }

  it('był w polu: wraca do pola, ze szkicem i bez przewijania strony', async () => {
    const pokaz = await schowane();
    // Przeglądarka nie wpuści fokusu w schowane okno: zmienna musi być ustawiona wcześniej.
    const widocznosc: string[] = [];
    const prawdziwy = pole().focus.bind(pole());
    const focus = vi.spyOn(pole(), 'focus').mockImplementation((opcje) => {
      widocznosc.push(zmienna('okno-widok'));
      prawdziwy(opcje);
    });
    await pokaz();
    expect(widocznosc).toEqual(['visible']);
    expect(fokus()).toBe(pole());
    expect(pole().value).toBe('szkic');
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it('wraca także po zamknięciu menu', async () => {
    czat = uruchomCzat();
    korzen().querySelector<HTMLButtonElement>('.uruchom')!.click();
    const menu = dodaj({ id: 'mobile-menu', 'aria-hidden': 'false' });
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    pole().blur();
    menu.setAttribute('aria-hidden', 'true');
    await vi.waitFor(() => expect(fokus()).toBe(pole()));
  });

  it('nie był w polu: nie wraca', async () => {
    const pokaz = await schowane(() => pole().blur());
    await pokaz();
    expect(fokus()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('pamięta stan z chwili schowania, nie z poprzedniego razu', async () => {
    const pokaz = await schowane();
    await pokaz();
    pole().blur();
    wysokosci.baner = 500;
    const b = baner();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    b.remove();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('visible'));
    expect(fokus()).toBeNull();
  });

  it('kolejny pomiar schowanego okna nie gubi pamięci o fokusie', async () => {
    const pokaz = await schowane();
    wysokosci.baner = 501;
    window.dispatchEvent(new Event('resize'));
    await new Promise((r) => requestAnimationFrame(r));
    await pokaz();
    expect(fokus()).toBe(pole());
  });

  it.each(['input', 'textarea', 'select', 'div[contenteditable]'])(
    'gość był w innym polu (%s), choć już je opuścił: nie wraca',
    async (rodzaj) => {
      const pokaz = await schowane();
      const inne = document.createElement(rodzaj.split('[')[0]!);
      if (rodzaj.includes('[')) {
        inne.setAttribute('contenteditable', 'true');
        inne.tabIndex = 0;
      }
      document.body.appendChild(inne);
      inne.focus();
      expect(document.activeElement).toBe(inne);
      inne.blur();
      await pokaz();
      expect(fokus()).toBeNull();
    },
  );

  it('pole w cudzym Shadow DOM też się liczy', async () => {
    const pokaz = await schowane();
    const gospodarz = dodaj({});
    const inne = document.createElement('input');
    gospodarz.attachShadow({ mode: 'open' }).appendChild(inne);
    inne.focus();
    inne.blur();
    await pokaz();
    expect(fokus()).toBeNull();
  });

  it('przycisk banera to nie pole: po jego zniknięciu fokus wraca', async () => {
    const pokaz = await schowane();
    const przycisk = document.body.appendChild(document.createElement('button'));
    przycisk.focus();
    przycisk.remove();
    await pokaz();
    expect(fokus()).toBe(pole());
  });

  it('nie zabiera fokusu z elementu strony, który go trzyma', async () => {
    const pokaz = await schowane();
    const link = document.body.appendChild(document.createElement('button'));
    link.focus();
    await pokaz();
    expect(document.activeElement).toBe(link);
  });

  /**
   * Przeglądarka, której klawiatura ekranowa zmniejsza układ strony: fokus w polu = ekran niższy
   * o 300 px, utrata = pełny. Schowane pole traci fokus (jsdom sam tego nie robi). Po 20 klatkach
   * oddaje liczbę zmian fokusu.
   */
  async function zKlawiatura(wysokoscBanera: number) {
    vi.stubGlobal('innerHeight', 800);
    if (wysokoscBanera) {
      wysokosci.baner = wysokoscBanera;
      baner();
    }
    czat = uruchomCzat();
    let zmian = 0;
    const ekran = (h: number) => {
      zmian++;
      vi.stubGlobal('innerHeight', h);
      window.dispatchEvent(new Event('resize'));
    };
    pole().addEventListener('focus', () => ekran(500));
    pole().addEventListener('blur', () => ekran(800));
    korzen().querySelector<HTMLButtonElement>('.uruchom')!.click();
    pole().value = 'szkic';
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      if (zmienna('okno-widok') === 'hidden' && fokus() === pole()) pole().blur();
    }
    return zmian;
  }

  it('MIX-3842 r3: klawiatura przy otwartym banerze nie zapętla okna', async () => {
    // Fokus, okno się chowa, utrata fokusu i koniec: okno wraca ze szkicem, bez fokusu.
    expect(await zKlawiatura(300)).toBe(2);
    expect(zmienna('okno-widok')).toBe('visible');
    expect(fokus()).toBeNull();
    expect(pole().value).toBe('szkic');
  });

  it('klawiatura bez banera: okno zostaje, fokus też', async () => {
    expect(await zKlawiatura(0)).toBe(1);
    expect(zmienna('okno-widok')).toBe('visible');
    expect(fokus()).toBe(pole());
  });

  it.each([400, 200, 0])('bez banera okno nie zależy od wysokości ekranu (%i px)', (h) => {
    vi.stubGlobal('innerHeight', h);
    czat = uruchomCzat();
    expect(zmienna('okno-widok')).toBe('visible');
  });

  it('okno wraca przy wciąż obecnym banerze: szkic zostaje, fokusu nie bierze, także po zamknięciu banera', async () => {
    czat = uruchomCzat();
    korzen().querySelector<HTMLButtonElement>('.uruchom')!.click();
    pole().value = 'szkic';
    const b = baner();
    wysokosci.baner = 500;
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    pole().blur();
    // Najniższy baner, jaki w ogóle da się zmierzyć.
    wysokosci.baner = 1;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('visible'));
    expect(fokus()).toBeNull();
    expect(pole().value).toBe('szkic');
    // Okno już stoi: późniejsze zamknięcie banera to nie jego powrót.
    b.remove();
    await vi.waitFor(() => expect(zmienna('okno-max')).toBe(''));
    expect(fokus()).toBeNull();
  });

  it('powrót przy banerze nie zostawia pamięci o fokusie na następne schowanie', async () => {
    const pokaz = await schowane();
    wysokosci.baner = 1;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('visible'));
    wysokosci.baner = 500;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    await pokaz();
    expect(fokus()).toBeNull();
  });

  it('sam dolny pasek to nie baner: fokus wraca po zamknięciu menu', async () => {
    pasek();
    document.body.dataset.stickyMobileBar = 'true';
    czat = uruchomCzat();
    korzen().querySelector<HTMLButtonElement>('.uruchom')!.click();
    const menu = dodaj({ id: 'mobile-menu', 'aria-hidden': 'false' });
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    pole().blur();
    menu.setAttribute('aria-hidden', 'true');
    await vi.waitFor(() => expect(fokus()).toBe(pole()));
    expect(dol()).toBe('76px');
  });

  it('fokus na przycisku w czacie to nie pole wiadomości: pole go nie dostaje (N4)', async () => {
    czat = uruchomCzat();
    korzen().querySelector<HTMLButtonElement>('.uruchom')!.click();
    const przycisk = korzen().querySelector<HTMLButtonElement>('.okno button')!;
    przycisk.focus();
    expect(fokus()).toBe(przycisk);
    wysokosci.baner = 500;
    const b = baner();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    przycisk.blur();
    b.remove();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('visible'));
    expect(fokus()).toBeNull();
  });

  it('fokus na przycisku startowym to nie pole wiadomości: pole go nie dostaje (MIX-4293)', async () => {
    czat = uruchomCzat();
    korzen().querySelector<HTMLButtonElement>('.uruchom')!.click();
    const start = korzen().querySelector<HTMLButtonElement>('.starty button')!;
    expect(start).not.toBeNull();
    start.focus();
    expect(fokus()).toBe(start);
    wysokosci.baner = 500;
    const b = baner();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('hidden'));
    start.blur();
    b.remove();
    await vi.waitFor(() => expect(zmienna('okno-widok')).toBe('visible'));
    expect(fokus()).toBeNull();
  });

  it('zniszcz() zdejmuje nasłuch fokusu', () => {
    const zdejmij = vi.spyOn(document, 'removeEventListener');
    const dodany = vi.spyOn(document, 'addEventListener');
    czat = uruchomCzat();
    const nasz = dodany.mock.calls.find(([typ]) => typ === 'focusin');
    expect(nasz?.[2]).toBe(true);
    czat.zniszcz();
    czat = undefined;
    expect(zdejmij).toHaveBeenCalledWith('focusin', nasz![1], true);
  });
});

describe('MIX-3842: luki w pilnowaniu miejsca wskazane przez weryfikatora', () => {
  it('sama zmiana wysokości banera przesuwa przycisk i okno (X8)', async () => {
    // Rdzeń ma własne obserwatory: liczy się tylko ten, który patrzy na baner.
    const obserwatorzy: { cele: Set<Element>; zmiana: () => void; rozlacz: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        cele = new Set<Element>();
        zmiana: () => void;
        rozlacz = vi.fn();
        constructor(wywolaj: () => void) {
          this.zmiana = wywolaj;
          obserwatorzy.push(this);
        }
        observe = (e: Element) => void this.cele.add(e);
        disconnect = () => void this.rozlacz();
      },
    );
    const b = baner();
    czat = uruchomCzat();
    expect(okno()).toEqual(['visible', '308px', '332px']);
    const banera = obserwatorzy.filter((o) => o.cele.has(b));
    expect(banera).toHaveLength(1);
    const [nasz] = banera;
    // Bez zmiany DOM i bez resize: o nowej wysokości mówi tylko ResizeObserver.
    wysokosci.baner = 200;
    nasz!.zmiana();
    await vi.waitFor(() => expect(okno()).toEqual(['visible', '208px', '432px']));
    expect(dol()).toBe('208px');
    expect(nasz!.rozlacz).not.toHaveBeenCalled();
    czat.zniszcz();
    czat = undefined;
    expect(nasz!.rozlacz).toHaveBeenCalledTimes(1);
  });

  it('inny element z aria-hidden="false" to nie menu (X9)', async () => {
    const inny = dodaj({ id: 'mobile-menu-podpowiedz', 'aria-hidden': 'false' });
    Object.defineProperty(inny, 'offsetHeight', { value: 640 });
    czat = uruchomCzat();
    expect([widok(), zmienna('okno-widok')]).toEqual(['visible', 'visible']);
  });
});
