// Teksty dla modelu o cenie orientacyjnej (MIX-4497): sam rodzaj projektu wystarcza do widełek.
// Sprawdzana jest treść instrukcji; zachowanie modelu rozstrzyga próba na żywo.
import { beforeAll, describe, expect, it } from 'vitest';
import USTAWIENIA, { REGULA_KRYZYSU } from './ustawienia';
import { BRAK_CENY, utworzPoliczWidelki } from './policzWidelki';

// Długości tekstów sprzed zmiany (a713feb) powiększone o dozwolony przyrost.
const MAKS_PROMPT = 3405 + 350;
const MAKS_OPIS = 386 + 200;

/** Baza bez pytań: opis narzędzia od niej nie zależy. */
const pustaBaza = {
  prepare: () => ({
    bind() {
      return this;
    },
    all: async () => ({ results: [] }),
    first: async () => null,
  }),
} as unknown as D1Database;

const prompt = USTAWIENIA.prompt;
/** Jedyna zasada o cenach w PROMPT (cała linia). */
const zasady = prompt.split('\n').filter((w) => w.startsWith('- Ceny '));
const zasada = zasady[0] ?? '';
let opis = '';

beforeAll(async () => {
  opis = (await utworzPoliczWidelki({ db: pustaBaza })).definicja.description;
});

describe('K1: opis narzędzia policz_widelki', () => {
  it('sam project_goal wystarcza do policzenia', () => {
    expect(opis).toContain('Do policzenia wystarczy sam project_goal');
  });

  it('rodzaj projektu z wiadomości: wywołanie od razu, pytanie tylko gdy nie wynika', () => {
    expect(opis).toContain(
      'gdy rodzaj projektu wynika z wiadomości rozmówcy, wywołaj narzędzie od razu.',
    );
    expect(opis).toContain('O project_goal zapytaj tylko, gdy nie wynika.');
  });

  it('nie ma już nakazu pytania na początku', () => {
    expect(opis).not.toContain('Najpierw zapytaj');
  });

  it('zostają: zakaz zgadywania, cytaty i zakaz innych cen', () => {
    expect(opis).toContain('Przekazuj tylko odpowiedzi podane przez rozmówcę, nie zgaduj.');
    expect(opis).toContain(
      'Do każdej odpowiedzi poza project_goal podaj w cytaty dosłowny fragment jego wiadomości',
    );
    expect(opis).toContain('bez takiego cytatu odpowiedź jest pomijana.');
    expect(opis).toContain('Nie podawaj innych cen niż z tego narzędzia.');
  });
});

describe('K2: zasada o cenach w PROMPT', () => {
  it('jest jedna', () => {
    expect(zasady).toHaveLength(1);
  });

  it('cena strony, sklepu lub aplikacji: wywołać oba narzędzia', () => {
    expect(zasada).toContain(
      'Na pytanie o cenę strony, sklepu lub aplikacji wywołaj szukaj_w_ofercie i policz_widelki.',
    );
  });

  it('kwota w odpowiedzi przed pytaniem, najwyżej jednym', () => {
    expect(zasada).toContain(
      'Gdy narzędzie poda kwotę, podaj ją w odpowiedzi, a dopiero po niej najwyżej jedno pytanie o szczegóły',
    );
    expect(zasada).toContain('nie odsyłaj po cenę do kart ani do kalkulatora.');
  });

  it('cena tylko z narzędzia, orientacyjna, bez wiążącej ceny i terminu', () => {
    expect(zasada).toContain('Ceny wyłącznie z narzędzia policz_widelki');
    expect(zasada).toContain('zawsze jako orientacyjne.');
    expect(zasada).toContain('Nie dawaj wiążącej ceny ani terminu.');
  });

  it('bez wyniku z kwotą zakaz z narzędzia zostaje', () => {
    expect(BRAK_CENY).toContain('Nie podawaj żadnej ceny');
  });

  it('reguła kryzysowa dalej stoi przed zasadą o cenach', () => {
    expect(prompt).toContain(`\nZasady:\n${REGULA_KRYZYSU}- `);
    expect(prompt.indexOf(REGULA_KRYZYSU)).toBeLessThan(prompt.indexOf(zasada));
  });
});

describe('K3: limity długości', () => {
  it('PROMPT urósł najwyżej o 350 znaków', () => {
    expect(prompt.length).toBeLessThanOrEqual(MAKS_PROMPT);
  });

  it('opis narzędzia urósł najwyżej o 200 znaków', () => {
    expect(opis.length).toBeGreaterThan(0);
    expect(opis.length).toBeLessThanOrEqual(MAKS_OPIS);
  });
});
