import { afterEach, describe, expect, it, vi } from 'vitest';
import { SREDNI_EKRAN, uruchomCzat, type Czat } from '@/components/features/asystent/uruchom';

// MIX-3921 K6: na średnim ekranie okno nie wraca samo na nagłówek otwartej strony.
const HISTORIA = 'asystent:historia:/api/asystent';
const widzet = vi.hoisted(() => ({ stan: [] as (string | null)[] }));
vi.mock('asystent-rdzen/widzet', () => ({
  gniazdoOceny: () => ({}),
  informacjaOPrywatnosci: () => ({}),
  utworzWidzet: () => {
    try {
      widzet.stan.push(window.sessionStorage.getItem('asystent:historia:/api/asystent'));
    } catch {
      widzet.stan.push(null);
    }
    return { zniszcz: vi.fn() };
  },
}));

const STAN = '{"wpisy":[{"tekst":"a \\"powrot\\":true","powrot":true}]}';
let czat: Czat | undefined;

function ekran(sredni: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: sredni && q === SREDNI_EKRAN }));
}
const uruchom = () => {
  window.sessionStorage.setItem(HISTORIA, STAN);
  czat = uruchomCzat();
  return JSON.parse(widzet.stan.at(-1)!) as { wpisy: { tekst: string; powrot: boolean }[] };
};

afterEach(() => {
  czat?.zniszcz();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('powrót okna po kliknięciu karty', () => {
  it('zakres to 900-1100 px', () => {
    expect(SREDNI_EKRAN).toBe('(min-width: 900px) and (max-width: 1100px)');
  });

  it('900-1100: znacznik zgaszony przed startem widżetu, rozmowa bez zmian', () => {
    ekran(true);
    const [w] = uruchom().wpisy;
    expect(w.powrot).toBe(false);
    expect(w.tekst).toBe('a "powrot":true');
  });

  it('poza zakresem (1280, telefon) nic się nie zmienia', () => {
    ekran(false);
    expect(uruchom().wpisy[0].powrot).toBe(true);
  });

  it('niedostępny magazyn = czat i tak startuje', () => {
    ekran(true);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('zablokowany');
    });
    expect(() => (czat = uruchomCzat())).not.toThrow();
  });
});
