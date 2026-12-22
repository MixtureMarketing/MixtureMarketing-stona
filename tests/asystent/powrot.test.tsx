import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AsystentCzat from '@/components/features/asystent/AsystentCzat';

// MIX-3903 K9: po kliknięciu karty czat ładuje się od razu, inaczej okno by nie wróciło.
const czat = vi.hoisted(() => ({ uruchom: vi.fn(() => ({ pokaz: vi.fn(), zniszcz: vi.fn() })) }));
vi.mock('@/hooks/useDeferUntilLoad', () => ({ useDeferUntilLoad: () => false }));
vi.mock('@/components/features/asystent/uruchom', () => ({ uruchomCzat: czat.uruchom }));

const KLUCZ = 'asystent:historia:/api/asystent';

async function zamontuj(stan: string | null, przelacznik = '1') {
  vi.stubEnv('VITE_MM_ASYSTENT', przelacznik);
  if (stan !== null) window.sessionStorage.setItem(KLUCZ, stan);
  render(
    <MemoryRouter initialEntries={['/portfolio/a/']}>
      <AsystentCzat />
    </MemoryRouter>,
  );
  await vi.dynamicImportSettled();
}

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  czat.uruchom.mockClear();
});

describe('AsystentCzat: powrót po kliknięciu karty', () => {
  it('historia z "powrot":true = czat od razu', async () => {
    await zamontuj('{"wpisy":[{"powrot":true}]}');
    expect(czat.uruchom).toHaveBeenCalledTimes(1);
  });

  it.each([null, '{"wpisy":[]}', '{"powrot":false}'])('%s = czeka na stronę', async (stan) => {
    await zamontuj(stan);
    expect(czat.uruchom).not.toHaveBeenCalled();
  });

  it('wyłączony przełącznik i niedostępny magazyn = bez czatu i bez błędu', async () => {
    await zamontuj('{"powrot":true}', '');
    cleanup();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('zablokowany');
    });
    await zamontuj(null);
    expect(czat.uruchom).not.toHaveBeenCalled();
  });
});
