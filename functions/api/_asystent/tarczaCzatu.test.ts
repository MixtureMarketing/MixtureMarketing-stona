// MIX-3897: wybór klucza tarczy i dobowy licznik jej wywołań (jednostkowo).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BladTarczy, type TarczaPromptu } from 'asystent-rdzen';
import type { LicznikAtomowy } from './licznikD1';
import { LIMIT_TARCZY_DZIENNIE, kluczTarczy, tarczaZLimitem } from './tarczaCzatu';

// Wartości testowe o niskiej entropii, nie sekrety.
const MODEL = 'klucz-modelu-atrapa';
const WLASNY = 'klucz-tarczy-atrapa';
const TARCZA = 'https://kontoatrapa.cognitiveservices.azure.com/';
const MODELOWY = 'https://kontoatrapa.openai.azure.com/';

const logi: string[] = [];
beforeEach(() => {
  logi.length = 0;
  vi.spyOn(console, 'error').mockImplementation((...a) => void logi.push(a.join(' ')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const env = (zmiany: Record<string, unknown> = {}) => ({
  AZURE_OPENAI_KEY: MODEL,
  AZURE_OPENAI_ENDPOINT: MODELOWY,
  AZURE_CONTENT_SAFETY_ENDPOINT: TARCZA,
  ...zmiany,
});

describe('K1: klucz tarczy', () => {
  it('niepusty własny klucz wygrywa, adresy nie są sprawdzane', () => {
    const e = env({
      AZURE_CONTENT_SAFETY_KEY: WLASNY,
      AZURE_OPENAI_ENDPOINT: 'https://inne.example',
      AZURE_CONTENT_SAFETY_ENDPOINT: 'https://safety.example',
    });
    expect(kluczTarczy(e)).toBe(WLASNY);
  });

  it.each([undefined, '', '   ', '\n\t', 7])('własny klucz %j = klucz modelu', (v) => {
    expect(kluczTarczy(env({ AZURE_CONTENT_SAFETY_KEY: v }))).toBe(MODEL);
  });

  it.each([undefined, '', '   ', 7])('bez obu kluczy (model %j) = null', (v) => {
    expect(kluczTarczy(env({ AZURE_OPENAI_KEY: v }))).toBeNull();
  });

  it.each([
    ['cognitiveservices i openai', TARCZA, MODELOWY],
    ['services.ai', TARCZA, 'https://kontoatrapa.services.ai.azure.com/api/projects/czat'],
    ['bez ukośnika', TARCZA.slice(0, -1), MODELOWY.slice(0, -1)],
    ['wielkie litery', TARCZA.toUpperCase(), 'HTTPS://KontoAtrapa.OpenAI.Azure.COM/openai/v1/'],
    ['łącznik w nazwie', 'https://a-1.openai.azure.com', 'https://a-1.services.ai.azure.com'],
    ['jeden znak', 'https://a.openai.azure.com', 'https://a.openai.azure.com'],
  ])('to samo konto (%s) = klucz modelu', (_n, tarcza, model) => {
    const e = env({ AZURE_CONTENT_SAFETY_ENDPOINT: tarcza, AZURE_OPENAI_ENDPOINT: model });
    expect(kluczTarczy(e)).toBe(MODEL);
  });

  const H = 'kontoatrapa.cognitiveservices.azure.com';
  const ZLE: [string, unknown][] = [
    ['inne konto', 'https://innekonto.cognitiveservices.azure.com/'],
    ['dłuższa nazwa konta', 'https://kontoatrapa2.cognitiveservices.azure.com/'],
    ['podobna domena', 'https://kontoatrapa.cognitiveservices-azure.com/'],
    ['podobny sufiks', 'https://kontoatrapa.cognitiveservices.azure.co/'],
    ['kropka jako dowolny znak', 'https://kontoatrapa.cognitiveservicesxazure.com/'],
    ['sufiks spoza listy', 'https://kontoatrapa.search.azure.com/'],
    ['sam azure.com', 'https://kontoatrapa.azure.com/'],
    ['łącznik zamiast kropki', 'https://kontoatrapa-openai.azure.com/'],
    ['sufiks w dłuższej domenie', `https://${H}.zla.example/`],
    ['kropka na końcu', `https://${H}./`],
    ['dane logowania przed hostem', `https://osoba@${H}/`],
    ['host po @', `https://${H}@zla.example/`],
    ['ukośnik wsteczny przed @', `https://zla.example\\@${H}/`],
    ['ukośnik wsteczny po hoście', `https://${H}\\@zla.example/`],
    ['port domyślny', `https://${H}:443/`],
    ['inny port', `https://${H}:8443/`],
    ['pusty port', `https://${H}:/`],
    ['http', `http://${H}/`],
    ['bez schematu', H],
    ['jeden ukośnik', `https:/${H}/`],
    ['pusta etykieta', 'https://.cognitiveservices.azure.com/'],
    ['bez etykiety', 'https://cognitiveservices.azure.com/'],
    ['poddomena konta', `https://zla.${H}/`],
    ['łącznik na początku', `https://-${H}/`],
    ['kropka w %', 'https://kontoatrapa%2Ecognitiveservices.azure.com/'],
    ['znak Kelvina zamiast k', `https://K${H.slice(1)}/`],
    ['długie s', 'https://kontoatrapa.cognitiveſervices.azure.com/'],
    ['spacja na początku', ` https://${H}/`],
    ['nowa linia na końcu', `https://${H}\n`],
    ['host w zapytaniu', `https://zla.example/?a=https://${H}/`],
    ['zapytanie', `https://${H}/?a=1`],
    ['host w ścieżce', `https://zla.example/${H}`],
    ['pusty', ''],
    ['brak', undefined],
    ['nie tekst', { toString: () => `https://${H}/` }],
  ];

  it.each(ZLE)('zły adres tarczy (%s) = null', (_n, adres) => {
    expect(kluczTarczy(env({ AZURE_CONTENT_SAFETY_ENDPOINT: adres }))).toBeNull();
  });

  it.each(ZLE)('zły adres modelu (%s) = null', (_n, adres) => {
    expect(kluczTarczy(env({ AZURE_OPENAI_ENDPOINT: adres }))).toBeNull();
  });

  // „Inne konto” po obu stronach to poprawna para, więc tu odpada.
  const ZLY_KSZTALT = ZLE.filter(([n]) => n !== 'inne konto' && n !== 'dłuższa nazwa konta');

  it.each(ZLY_KSZTALT)('oba adresy takie same i złe (%s) = null', (_n, adres) => {
    const e = env({ AZURE_OPENAI_ENDPOINT: adres, AZURE_CONTENT_SAFETY_ENDPOINT: adres });
    expect(kluczTarczy(e)).toBeNull();
  });
});

/** Licznik w pamięci z zapisem wywołań. */
function licznik(start = 0) {
  const n = new Map<string, number>();
  const wywolania: [string, number][] = [];
  const l: LicznikAtomowy = {
    zwieksz: async (k, ttl) => {
      wywolania.push([k, ttl]);
      n.set(k, (n.get(k) ?? start) + 1);
      return n.get(k)!;
    },
    odczytaj: async (k) => n.get(k) ?? 0,
  };
  return { l, wywolania };
}

const tarczaAtrapa = (wynik: () => Promise<{ atak: boolean }> = async () => ({ atak: false })) => {
  const sprawdz = vi.fn(wynik);
  return { sprawdz } satisfies TarczaPromptu;
};

describe('K2: dobowy limit', () => {
  it('limit to 1000', () => {
    expect(LIMIT_TARCZY_DZIENNIE).toBe(1000);
  });

  it('1000. wywołanie przechodzi, 1001. nie woła tarczy', async () => {
    const { l } = licznik(999);
    const t = tarczaAtrapa();
    const z = tarczaZLimitem(t, l);
    await expect(z.sprawdz('a')).resolves.toEqual({ atak: false });
    await expect(z.sprawdz('b', ['d'])).rejects.toThrow('limit tarczy');
    expect(t.sprawdz.mock.calls).toEqual([['a', undefined]]);
    expect(logi).toEqual(['[asystent] tarcza: limit dobowy wyczerpany']);
  });

  it('klucz licznika na dobę UTC, TTL 48 h', async () => {
    const { l, wywolania } = licznik();
    const z = tarczaZLimitem(tarczaAtrapa(), l);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T23:59:59.999Z'));
    await z.sprawdz('a');
    vi.setSystemTime(new Date('2026-12-23T00:00:00.000Z'));
    await z.sprawdz('b');
    expect(wywolania).toEqual([
      ['tarcza:2026-12-22', 172800],
      ['tarcza:2026-12-23', 172800],
    ]);
  });

  it('błąd licznika = tarcza nie jest wołana', async () => {
    const t = tarczaAtrapa();
    const l: LicznikAtomowy = {
      zwieksz: async () => {
        throw new Error('TAJNE');
      },
      odczytaj: async () => 0,
    };
    await expect(tarczaZLimitem(t, l).sprawdz('a')).rejects.toThrow();
    expect(t.sprawdz).not.toHaveBeenCalled();
    expect(logi).toEqual(['[asystent] tarcza: błąd licznika']);
  });

  it.each([
    [new BladTarczy('http', 'x', 401), 'http 401'],
    [new BladTarczy('siec', 'x'), 'siec -'],
    [new Error('TAJNE'), 'nieznany'],
  ])('błąd tarczy przechodzi dalej, w logu tylko kod (%#)', async (blad, kod) => {
    const t = tarczaAtrapa(async () => {
      throw blad;
    });
    await expect(tarczaZLimitem(t, licznik().l).sprawdz('TREŚĆ')).rejects.toBe(blad);
    expect(logi).toEqual([`[asystent] tarcza: błąd ${kod}`]);
  });
});
