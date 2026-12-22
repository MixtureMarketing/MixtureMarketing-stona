import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as modul from './zapiszZgloszenie';
import { zapiszZgloszenie, type SrodowiskoZgloszenia } from './zapiszZgloszenie';
import * as narzedzieModul from './policzWidelki';
import { zglosLeadWTle, tytulZadania, opisZadania } from '../_linear';
import { leadDoCrm, type WierszLeada } from '../crm/leady';

vi.mock('../_linear', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_linear')>()),
  zglosLeadWTle: vi.fn(),
}));

const PROD = 'https://mixturemarketing.pl/api/asystent/zgloszenie';
const DEV = 'https://dev.mixturemarketing-stona.pages.dev/api/asystent/zgloszenie';
const TEST_SECRET = '1x0000000000000000000000000000000AA';

const DANE = {
  email: 'jan.kowalski@firma-test.pl',
  streszczenie: 'Potrzebujemy sklepu.\nDrugi wiersz opisu.',
  imie: 'Jan Kowalski',
  telefon: '+48 600 700 800',
  widelki: { min: 8000, max: 15000 },
  zgoda: true,
  adresStrony: 'https://mixturemarketing.pl/cennik/',
};

let zdarzenia: string[];
let logi: string[];
let maile: Record<string, unknown>[];
let resend: () => Promise<Response>;
const waitUntil = vi.fn();

function makeEnv(opts: { d1Awaria?: boolean; bez?: (keyof SrodowiskoZgloszenia)[] } = {}) {
  const zapisy: { sql: string; args: unknown[] }[] = [];
  const env = {
    DB: {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({
          run: async () => {
            if (opts.d1Awaria) throw new Error(`D1_ERROR: ${String(args.join(' '))}`);
            zdarzenia.push('d1');
            zapisy.push({ sql, args });
            return { meta: {} };
          },
        }),
      }),
    },
    TURNSTILE_SECRET: 'prawdziwy',
    RESEND_API_KEY: 'klucz-atrapa',
    NOTIFY_EMAIL: 'zespol@example.com',
  } as unknown as SrodowiskoZgloszenia;
  for (const k of opts.bez ?? []) delete env[k];
  return { env, zapisy };
}

const wyslij = (env: SrodowiskoZgloszenia, z: unknown = DANE, url = PROD) =>
  zapiszZgloszenie(env, waitUntil, z, url);

beforeEach(() => {
  zdarzenia = [];
  logi = [];
  maile = [];
  resend = async () => new Response('{}', { status: 200 });
  vi.mocked(zglosLeadWTle).mockReset();
  vi.mocked(zglosLeadWTle).mockImplementation(() => void zdarzenia.push('linear'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://api.resend.com/emails');
      zdarzenia.push('mail');
      maile.push(JSON.parse(String(init.body)));
      return resend();
    }),
  );
  for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logi.push(a.join(' ')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bezSkutkow = (zapisy: unknown[]) => {
  expect(zapisy).toHaveLength(0);
  expect(maile).toHaveLength(0);
  expect(zglosLeadWTle).not.toHaveBeenCalled();
};

describe('K5: zapis, Linear, powiadomienie', () => {
  it('D1 → Linear → mail; source chat, streszczenie w message, reply_to = użytkownik', async () => {
    const { env, zapisy } = makeEnv();
    const w = await wyslij(env);
    expect(w).toEqual({ ok: true, id: expect.stringMatching(/^[0-9a-f-]{36}$/), degraded: false });
    const id = (w as { id: string }).id;
    expect(zdarzenia).toEqual(['d1', 'linear', 'mail']);
    expect(zapisy).toHaveLength(1);
    expect(zapisy[0].sql.replace(/\s+/g, ' ')).toBe(
      "INSERT INTO leads (id, name, email, phone, budget, message, source_url, source, status, current_step) VALUES (?, ?, ?, ?, ?, ?, ?, 'chat', 'new', 3)",
    );
    expect(zapisy[0].args).toEqual([
      id,
      'Jan Kowalski',
      'jan.kowalski@firma-test.pl',
      '+48600700800',
      'orientacyjnie 8000 - 15000 PLN',
      DANE.streszczenie,
      DANE.adresStrony,
    ]);
    expect(zglosLeadWTle).toHaveBeenCalledWith(waitUntil, env, id);
    expect(maile).toHaveLength(1);
    expect(maile[0].to).toEqual(['zespol@example.com']);
    expect(maile[0].reply_to).toBe('jan.kowalski@firma-test.pl');
    expect(maile[0].from).toBe('Mixture Marketing <leads@mixturemarketing.pl>');
    expect(maile[0].subject).toBe('🆕 Nowy lead — Jan Kowalski (czat)');
    expect(maile[0].text).toContain('Drugi wiersz opisu.');
    expect(maile[0].text).toContain('orientacyjnie 8000 - 15000 PLN');
  });

  it('tylko wymagane pola (puste opcjonalne = brak)', async () => {
    const { env, zapisy } = makeEnv();
    const w = await wyslij(env, {
      email: ' a@b.pl ',
      streszczenie: ' opis ',
      zgoda: true,
      imie: '',
      telefon: '  ',
      adresStrony: '',
    });
    expect(w).toMatchObject({ ok: true, degraded: false });
    expect(zapisy[0].args.slice(1)).toEqual([null, 'a@b.pl', null, null, 'opis', null]);
  });

  it('granice długości: 2000 znaków opisu przechodzi', async () => {
    const { env } = makeEnv();
    const w = await wyslij(env, { ...DANE, streszczenie: 'a'.repeat(2000) });
    expect(w.ok).toBe(true);
  });

  const FORMAT = (k: string) => `Pole „${k}” ma nieprawidłowy format.`;
  const ADRES = 'Niepoprawny adres strony.';
  const EMAIL = 'Podaj poprawny adres e-mail.';
  const TEL = 'Podaj poprawny numer telefonu albo zostaw puste.';
  const OPIS = 'Opisz krótko, czego potrzebujesz.';
  const WID = 'Niepoprawne widełki.';
  const ZGODA = 'Zaznacz zgodę na kontakt.';
  const NIEZNANE = 'Zgłoszenie ma nieznane pole.';

  it.each<[string, unknown, string]>([
    ['nie obiekt: null', null, 'Niepoprawne zgłoszenie.'],
    ['nie obiekt: tablica', [DANE], 'Niepoprawne zgłoszenie.'],
    ['nie obiekt: tekst', 'x', 'Niepoprawne zgłoszenie.'],
    ['pole transcript', { ...DANE, transcript: 'x' }, NIEZNANE],
    ['pole transkrypt', { ...DANE, transkrypt: [] }, NIEZNANE],
    ['pole __proto__', { ...JSON.parse('{"__proto__":{}}'), ...DANE, x: 1 }, NIEZNANE],
    ['pole source', { ...DANE, source: 'website' }, NIEZNANE],
    ['zgoda brak', { ...DANE, zgoda: undefined }, ZGODA],
    ['zgoda false', { ...DANE, zgoda: false }, ZGODA],
    ['zgoda "true"', { ...DANE, zgoda: 'true' }, ZGODA],
    ['zgoda 1', { ...DANE, zgoda: 1 }, ZGODA],
    ['email brak', { ...DANE, email: undefined }, EMAIL],
    ['email pusty', { ...DANE, email: '  ' }, EMAIL],
    ['email liczba', { ...DANE, email: 5 }, FORMAT('E-mail')],
    ['email bez domeny', { ...DANE, email: 'jan@' }, EMAIL],
    ['dwa adresy', { ...DANE, email: 'a@b.pl,c@d.pl' }, EMAIL],
    ['nazwa i adres', { ...DANE, email: 'x<a@b.pl>' }, EMAIL],
    ['nowa linia w adresie', { ...DANE, email: 'a@b.pl\nBcc: c@d.pl' }, EMAIL],
    [
      'email 255',
      { ...DANE, email: `${'a'.repeat(249)}@bb.pl` },
      'Pole „E-mail” może mieć maks. 254 znaków.',
    ],
    ['opis brak', { ...DANE, streszczenie: undefined }, OPIS],
    ['opis spacje', { ...DANE, streszczenie: ' \n ' }, OPIS],
    ['opis liczba', { ...DANE, streszczenie: 1 }, OPIS],
    ['opis 2001', { ...DANE, streszczenie: 'a'.repeat(2001) }, 'Opis może mieć maks. 2000 znaków.'],
    ['opis NUL', { ...DANE, streszczenie: 'a\u0000b' }, 'Opis ma niedozwolone znaki.'],
    ['imię null', { ...DANE, imie: null }, FORMAT('name')],
    ['imię obiekt', { ...DANE, imie: {} }, FORMAT('Imię i nazwisko')],
    [
      'imię 201',
      { ...DANE, imie: 'a'.repeat(201) },
      'Pole „Imię i nazwisko” może mieć maks. 200 znaków.',
    ],
    ['imię z nową linią', { ...DANE, imie: 'a\r\nb' }, 'Imię ma niedozwolone znaki.'],
    ['telefon litery', { ...DANE, telefon: 'zadzwoń' }, TEL],
    [
      'telefon 41',
      { ...DANE, telefon: '1'.repeat(41) },
      'Pole „Telefon” może mieć maks. 40 znaków.',
    ],
    ['widełki tekst', { ...DANE, widelki: '1-2' }, WID],
    ['widełki null', { ...DANE, widelki: null }, WID],
    ['widełki odwrócone', { ...DANE, widelki: { min: 2, max: 1 } }, WID],
    ['widełki ujemne', { ...DANE, widelki: { min: -1, max: 1 } }, WID],
    ['widełki ułamek', { ...DANE, widelki: { min: 1.5, max: 2 } }, WID],
    ['widełki ogromne', { ...DANE, widelki: { min: 1, max: 1e12 } }, WID],
    ['widełki teksty', { ...DANE, widelki: { min: '1', max: '2' } }, WID],
    ['widełki z dodatkiem', { ...DANE, widelki: { min: 1, max: 2, opis: 'x' } }, WID],
    ['adres javascript', { ...DANE, adresStrony: 'javascript:alert(1)' }, ADRES],
    ['adres z hasłem', { ...DANE, adresStrony: 'https://u:p@x.pl/' }, ADRES],
    ['adres ze spacją', { ...DANE, adresStrony: 'https://x.pl/a b' }, ADRES],
    ['adres względny', { ...DANE, adresStrony: '/cennik/' }, ADRES],
    [
      'adres 2049',
      { ...DANE, adresStrony: `https://x.pl/${'a'.repeat(2036)}` },
      'Pole „Adres źródłowy” może mieć maks. 2048 znaków.',
    ],
  ])('odmowa: %s', async (_n, z, komunikat) => {
    const { env, zapisy } = makeEnv();
    expect(await wyslij(env, z)).toEqual({ ok: false, blad: 'dane', komunikat });
    bezSkutkow(zapisy);
    expect(logi).toEqual([]);
  });

  it('_linear i eksport do CRM przyjmują source chat (bez zmian w nich)', () => {
    const lead = {
      id: 'l1',
      email: DANE.email,
      name: DANE.imie,
      source: 'chat',
      message: DANE.streszczenie,
      current_step: 3,
    };
    expect(tytulZadania(lead)).toBe('Lead: firma-test.pl — kontakt');
    expect(opisZadania(lead)).toContain('> Drugi wiersz opisu.');
    expect(opisZadania(lead)).toContain('**Źródło:** formularz kontaktowy');
    const crm = leadDoCrm({
      ...lead,
      created_at: '2026-12-22 10:00:00',
      quote_ref: null,
    } as unknown as WierszLeada);
    // Ograniczenie do zgłoszenia liderowi: CRM nie zna 'chat' i widzi 'website'.
    expect(crm).toMatchObject({ source: 'website', form_step: 3, form_steps: 3 });
  });
});

describe('K6: awarie i tryb testowy Turnstile', () => {
  const udane = { ok: true, id: expect.any(String), degraded: true };

  it('D1 pada, mail działa: przyjęte, degraded, bez Lineara', async () => {
    const { env } = makeEnv({ d1Awaria: true });
    expect(await wyslij(env)).toEqual(udane);
    expect(maile).toHaveLength(1);
    expect(zglosLeadWTle).not.toHaveBeenCalled();
  });

  it.each<[string, () => Promise<Response>]>([
    ['HTTP 500', async () => new Response('x', { status: 500 })],
    [
      'wyjątek sieci',
      async () => {
        throw new Error('sieć');
      },
    ],
  ])('mail pada (%s), D1 działa: przyjęte, degraded', async (_n, r) => {
    resend = r;
    const { env, zapisy } = makeEnv();
    expect(await wyslij(env)).toEqual(udane);
    expect(zapisy).toHaveLength(1);
    expect(zglosLeadWTle).toHaveBeenCalledTimes(1);
  });

  it.each<keyof SrodowiskoZgloszenia>(['RESEND_API_KEY', 'NOTIFY_EMAIL'])(
    'brak %s: nie ma wysyłki, degraded',
    async (k) => {
      const { env } = makeEnv({ bez: [k] });
      expect(await wyslij(env)).toEqual(udane);
      expect(maile).toHaveLength(0);
    },
  );

  it('wyjątek przy zleceniu do Lineara nie psuje zapisu ani maila', async () => {
    vi.mocked(zglosLeadWTle).mockImplementation(() => {
      throw new TypeError('illegal invocation');
    });
    const { env } = makeEnv();
    expect(await wyslij(env)).toMatchObject({ ok: true, degraded: false });
    expect(maile).toHaveLength(1);
  });

  it('padają oba: błąd z prośbą o ponowienie', async () => {
    resend = async () => new Response('x', { status: 500 });
    const { env } = makeEnv({ d1Awaria: true });
    expect(await wyslij(env)).toEqual({
      ok: false,
      blad: 'niezapisane',
      komunikat: 'Nie udało się zapisać zgłoszenia. Spróbuj ponownie za chwilę lub zadzwoń.',
    });
    expect(logi.join('\n')).toContain('LEAD_NOT_SAVED');
  });

  it('tryb testowy na Preview: nic nie zapisane ani wysłane, wynik oznaczony', async () => {
    const { env, zapisy } = makeEnv();
    env.TURNSTILE_SECRET = TEST_SECRET;
    expect(await wyslij(env, DANE, DEV)).toEqual({
      ok: true,
      id: expect.any(String),
      degraded: false,
      testowe: true,
    });
    bezSkutkow(zapisy);
  });

  it('tryb testowy nadal sprawdza dane', async () => {
    const { env } = makeEnv();
    env.TURNSTILE_SECRET = TEST_SECRET;
    expect(await wyslij(env, { ...DANE, zgoda: false }, DEV)).toMatchObject({ ok: false });
  });

  it.each([
    ['produkcja', PROD],
    ['pusty adres żądania', ''],
  ])('sekret testowy poza Preview (%s): odmowa', async (_n, url) => {
    const { env, zapisy } = makeEnv();
    env.TURNSTILE_SECRET = TEST_SECRET;
    // adresStrony od użytkownika nie wpływa na tryb.
    expect(await wyslij(env, { ...DANE, adresStrony: DEV }, url)).toEqual({
      ok: false,
      blad: 'odmowa',
      komunikat: 'Usługa chwilowo niedostępna. Spróbuj później.',
    });
    bezSkutkow(zapisy);
    expect(logi).toEqual(['[czat-zgloszenie] odmowa: captcha: sekret testowy poza Preview']);
  });
});

describe('K7: escapowanie i logi bez danych osobowych', () => {
  it('HTML od użytkownika jest escapowany w mailu', async () => {
    const { env } = makeEnv();
    await wyslij(env, {
      ...DANE,
      imie: '<img src=x onerror=1>',
      streszczenie: '<script>alert(1)</script>"><a href="https://zle.pl">klik</a>',
    });
    const html = String(maile[0].html);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<a href="https://zle.pl"');
    expect(html).toContain('&lt;script&gt;');
  });

  const WRAZLIWE = /jan\.kowalski|Kowalski|600 ?700 ?800|sklepu|Drugi wiersz|zespol@|klucz-atrapa/;

  it.each<[string, boolean, () => Promise<Response>]>([
    ['sukces', false, async () => new Response('{}')],
    [
      'Resend oddaje dane w błędzie',
      false,
      async () => new Response(`Invalid reply_to ${DANE.email} ${DANE.imie}`, { status: 422 }),
    ],
    [
      'wyjątek z danymi i awaria D1 z danymi',
      true,
      async () => {
        throw new Error(`${DANE.email} ${DANE.streszczenie}`);
      },
    ],
  ])('logi: %s', async (_n, d1Awaria, r) => {
    resend = r;
    const { env } = makeEnv({ d1Awaria });
    await wyslij(env);
    expect(logi.join('\n')).not.toMatch(WRAZLIWE);
  });
});

describe('K8: adapter nie jest trasą ani narzędziem modelu', () => {
  it('moduły nie eksportują onRequest*', () => {
    for (const m of [modul, narzedzieModul])
      expect(Object.keys(m).filter((k) => k.startsWith('onRequest'))).toEqual([]);
  });
});

describe('zły telefon do opisu (opcja zlyTelefonDoOpisu)', () => {
  const zOpcja = (env: SrodowiskoZgloszenia, telefon: unknown, zlyTelefonDoOpisu = true) =>
    zapiszZgloszenie(env, waitUntil, { ...DANE, telefon }, PROD, { zlyTelefonDoOpisu });

  it.each<[string, unknown, string]>([
    ['znaki sterujące', '12\n3', 'Podaj poprawny numer telefonu albo zostaw puste.'],
    ['ponad 40 znaków', '1'.repeat(41), 'Pole „Telefon” może mieć maks. 40 znaków.'],
    ['nie tekst', 123, 'Pole „Telefon” ma nieprawidłowy format.'],
  ])('dalej odmowa: %s', async (_n, telefon, komunikat) => {
    const { env, zapisy } = makeEnv();
    expect(await zOpcja(env, telefon)).toEqual({ ok: false, blad: 'dane', komunikat });
    expect(zapisy).toEqual([]);
  });

  it('bez opcji zły numer jest odmową, z opcją trafia do opisu', async () => {
    const { env, zapisy } = makeEnv();
    expect(await zOpcja(env, '123', false)).toMatchObject({
      ok: false,
      komunikat: 'Podaj poprawny numer telefonu albo zostaw puste.',
    });
    expect(zapisy).toEqual([]);
    expect(await zOpcja(env, '123')).toMatchObject({ ok: true });
    expect(zapisy[0]!.args[3]).toBeNull();
    expect(zapisy[0]!.args[5]).toBe(
      `${DANE.streszczenie}\n\nTelefon wpisany w formularzu (niepoprawny numer): 123`,
    );
  });
});
