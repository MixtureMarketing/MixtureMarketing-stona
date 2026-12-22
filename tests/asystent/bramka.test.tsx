import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { act, render } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import AsystentCzat from '@/components/features/asystent/AsystentCzat';
import { isAsystentEnabled } from '@/config/flags';

const czat = vi.hoisted(() => ({
  pokaz: vi.fn(),
  zniszcz: vi.fn(),
  uruchomCzat: vi.fn(),
}));
vi.mock('@/components/features/asystent/uruchom', () => ({ uruchomCzat: czat.uruchomCzat }));

const nawigacja: { idz: (adres: string) => void } = { idz: () => undefined };
const idz = (adres: string) => nawigacja.idz(adres);
const Nawigator = () => {
  const nawiguj = useNavigate();
  useEffect(() => {
    nawigacja.idz = (adres) => act(() => void nawiguj(adres));
  }, [nawiguj]);
  return null;
};
const drzewo = (start: string, ukryty = false) => (
  <MemoryRouter initialEntries={[start]}>
    <Nawigator />
    <AsystentCzat ukryty={ukryty} />
  </MemoryRouter>
);
/** Dynamiczny import i jego `then` po commicie Reacta. */
const poImporcie = () => act(() => vi.dynamicImportSettled());

beforeEach(() => {
  czat.pokaz.mockReset();
  czat.zniszcz.mockReset();
  czat.uruchomCzat.mockReset();
  czat.uruchomCzat.mockReturnValue({ pokaz: czat.pokaz, zniszcz: czat.zniszcz });
  vi.stubEnv('VITE_MM_ASYSTENT', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete window.isPrerendering;
});

describe('przełącznik VITE_MM_ASYSTENT', () => {
  it.each(['', '0', 'true', ' 1', '1 ', 'on'])('wartość %j nie uruchamia czatu', async (v) => {
    vi.stubEnv('VITE_MM_ASYSTENT', v);
    expect(isAsystentEnabled()).toBe(false);
    render(drzewo('/'));
    await poImporcie();
    expect(czat.uruchomCzat).not.toHaveBeenCalled();
  });

  it('dokładnie "1" uruchamia jedną instancję i ją pokazuje', async () => {
    expect(isAsystentEnabled()).toBe(true);
    render(drzewo('/'));
    await poImporcie();
    expect(czat.uruchomCzat).toHaveBeenCalledTimes(1);
    expect(czat.pokaz).toHaveBeenLastCalledWith(true);
  });
});

describe('kiedy', () => {
  it('nigdy w prerenderze', async () => {
    window.isPrerendering = true;
    render(drzewo('/'));
    await poImporcie();
    expect(czat.uruchomCzat).not.toHaveBeenCalled();
  });

  it('dopiero po załadowaniu strony', async () => {
    const stan = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    vi.stubGlobal('requestIdleCallback', (f: () => void) => (f(), 1));
    render(drzewo('/'));
    await poImporcie();
    expect(czat.uruchomCzat).not.toHaveBeenCalled();
    stan.mockReturnValue('complete');
    act(() => void window.dispatchEvent(new Event('load')));
    await poImporcie();
    expect(czat.uruchomCzat).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('jedna instancja i trasy', () => {
  it('zmiana trasy nie tworzy ani nie niszczy, /portal i /admin chowają', async () => {
    const { unmount } = render(drzewo('/'));
    await poImporcie();
    for (const [adres, widoczny] of [
      ['/wycena/', true],
      ['/portal', false],
      ['/portal/dashboard', false],
      ['/', true],
      ['/admin', false],
      ['/kontakt/', true],
      ['/PORTAL/admin', false],
      ['/admin/x', false],
      ['/portalowe-strony/', true],
    ] as const) {
      idz(adres);
      await poImporcie();
      expect(czat.pokaz, adres).toHaveBeenLastCalledWith(widoczny);
    }
    expect(czat.uruchomCzat).toHaveBeenCalledTimes(1);
    expect(czat.zniszcz).not.toHaveBeenCalled();
    unmount();
    expect(czat.zniszcz).toHaveBeenCalledTimes(1);
  });

  it('wejście na /portal w trakcie doładowania: czat powstaje od razu schowany', async () => {
    render(drzewo('/'));
    idz('/portal');
    await poImporcie();
    expect(czat.pokaz.mock.calls).toEqual([[false]]);
  });

  it.each(['/portal', '/portal/admin', '/admin', '//portal/verify'])(
    'wejście na %s nie doładowuje czatu; po wyjściu już tak',
    async (adres) => {
      render(drzewo(adres));
      await poImporcie();
      expect(czat.uruchomCzat).not.toHaveBeenCalled();
      idz('/');
      await poImporcie();
      expect(czat.uruchomCzat).toHaveBeenCalledTimes(1);
    },
  );

  it('formularz kontaktowy (ukryty) chowa czat bez niszczenia', async () => {
    const widok = render(drzewo('/'));
    await poImporcie();
    widok.rerender(drzewo('/', true));
    expect(czat.pokaz).toHaveBeenLastCalledWith(false);
    widok.rerender(drzewo('/'));
    expect(czat.pokaz).toHaveBeenLastCalledWith(true);
    expect(czat.uruchomCzat).toHaveBeenCalledTimes(1);
    expect(czat.zniszcz).not.toHaveBeenCalled();
  });

  it('odmontowanie przed końcem importu nie tworzy czatu', async () => {
    const { unmount } = render(drzewo('/'));
    unmount();
    await poImporcie();
    expect(czat.uruchomCzat).not.toHaveBeenCalled();
  });
});
