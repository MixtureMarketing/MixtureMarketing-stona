import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from './contact-submit';
import { d1Sqlite } from '../../tests/helpers/d1Sqlite';

// MIX-4275, testy odbioru: nazwa realizacji („Chcesz podobny projekt?”) musi przetrwać `update`.
// Prawdziwy handler `onRequestPost`, prawdziwy SQLite ze wszystkimi migracjami, bez mocka zapytań.
// Zaślepiona jest tylko sieć (Turnstile, Resend) i KV limitu.

const MIGRACJE = readdirSync(resolve(__dirname, '../../migrations'))
  .filter((p) => p.endsWith('.sql'))
  .sort();

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      String(url).includes('siteverify')
        ? new Response(JSON.stringify({ success: true }))
        : new Response('{}'),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

const NAZWA = 'Sklep Przykładowy';

type Pola = Record<string, unknown>;

function srodowisko(dodatkowe: Pola = {}) {
  const { DB, db } = d1Sqlite(MIGRACJE);
  const env = {
    DB,
    TURNSTILE_SECRET: 'ts',
    LEAD_TOKEN_SECRET: 'sekret-testowy',
    RESEND_API_KEY: 'r',
    NOTIFY_EMAIL: 'agencja@example.com',
    ...dodatkowe,
  };
  return { env, db };
}

async function wywolaj(env: unknown, body: unknown) {
  const request = new Request('https://mixturemarketing.pl/api/contact-submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const res = (await onRequestPost({ env, request } as never)) as Response;
  return { status: res.status, body: (await res.json()) as Pola };
}

async function przygotuj(polaCreate: Pola = {}, dodatkoweEnv: Pola = {}) {
  const { env, db } = srodowisko(dodatkoweEnv);
  const r = await wywolaj(env, {
    action: 'create',
    lead: {
      name: 'Jan Testowy',
      email: 'jan@example.com',
      captcha_token: 'tok',
      ...polaCreate,
    },
  });
  expect(r.status).toBe(200);
  const id = r.body.id as string;
  const token = r.body.edit_token as string;

  const wiersz = () => db.prepare('SELECT * FROM leads WHERE id = ?').get(id) as Pola;
  /** Surowa wartość kolumny details w D1. */
  const surowe = () => wiersz().details as string | null;
  const details = () => JSON.parse(surowe() as string) as Pola;
  const ustawDetails = (v: string | null) =>
    db.prepare('UPDATE leads SET details = ? WHERE id = ?').run(v, id);
  const update = (pola: Pola, step = 2, nadpisz: Pola = {}) =>
    wywolaj(env, { action: 'update', id, edit_token: token, step, details: pola, ...nadpisz });

  return { id, token, env, wiersz, surowe, details, ustawDetails, update };
}

const OK = { status: 200, body: { success: true } };

// Pola w kształcie z formularza (hooks/useContactForm.ts): kroki 1 i 2 nie niosą nazwy realizacji.
const KROK_1 = {
  name: 'Jan Testowy',
  email: 'jan@example.com',
  phone: '500000000',
  privacy: true,
};
const KROK_2 = { ...KROK_1, projectType: 'sklep', budget: '10k', website: 'https://example.com' };

describe('K1: nazwa realizacji przetrwa create i aktualizacje kroków 1 i 2', () => {
  it('kryterium 1: po create, po update kroku 1 i po update kroku 2 nazwa jest w D1', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    expect(l.details()).toEqual({ similar_project: NAZWA });

    expect(await l.update(KROK_1, 1)).toEqual(OK);
    expect(l.details()).toEqual({ similar_project: NAZWA });

    expect(await l.update(KROK_2, 2)).toEqual(OK);
    expect(l.details()).toEqual({ projectType: 'sklep', similar_project: NAZWA });
    expect(l.wiersz()).toMatchObject({ budget: '10k', current_step: 2 });
  });
});

describe('K2: serwer chroni i normalizuje nazwę realizacji', () => {
  it('kryterium 2: update z pustymi details nie kasuje nazwy', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    expect(await l.update({})).toEqual(OK);
    expect(l.details()).toEqual({ similar_project: NAZWA });
  });

  it('kryterium 2: update bez pola details w żądaniu nie kasuje nazwy', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    expect(await l.update({}, 2, { details: undefined })).toEqual(OK);
    expect(l.details()).toEqual({ similar_project: NAZWA });
  });

  it.each([
    ['liczba', 123],
    ['zero', 0],
    ['true', true],
    ['false', false],
    ['obiekt', { a: 'b' }],
    ['tablica', ['x']],
    ['null', null],
    ['pusty tekst', ''],
    ['same spacje', '   '],
    ['same białe znaki', ' \n\t '],
  ])('kryterium 2: zła wartość w update (%s) zostawia zapisaną nazwę', async (_opis, zla) => {
    const l = await przygotuj({ similar_project: NAZWA });
    expect(await l.update({ projectType: 'sklep', similar_project: zla })).toEqual(OK);
    expect(l.details()).toEqual({ projectType: 'sklep', similar_project: NAZWA });
  });

  it('kryterium 2: nowa poprawna nazwa w update zastępuje starą, ze ściśniętymi spacjami', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    expect(await l.update({ similar_project: '  Nowa \n\t  Realizacja  ' }, 3)).toEqual(OK);
    expect(l.details()).toEqual({ similar_project: 'Nowa Realizacja' });
    // Kolejny update bez nazwy zostawia już tę nową.
    expect(await l.update({}, 2)).toEqual(OK);
    expect(l.details()).toEqual({ similar_project: 'Nowa Realizacja' });
  });

  it('kryterium 2: nazwa z update jest przycięta do 100 znaków', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    expect(await l.update({ similar_project: 'a'.repeat(150) }, 3)).toEqual(OK);
    expect(l.details()).toEqual({ similar_project: 'a'.repeat(100) });
  });

  it('kryterium 2: lead bez nazwy dostaje z update nazwę znormalizowaną', async () => {
    const l = await przygotuj();
    expect(await l.update({ similar_project: '  Sklep   Przykładowy ' }, 3)).toEqual(OK);
    expect(l.details()).toEqual({ similar_project: NAZWA });
  });

  it.each([
    ['liczba', 123],
    ['true', true],
    ['obiekt', { a: 'b' }],
    ['tablica', ['x']],
    ['same spacje', '   '],
  ])(
    'kryterium 2: zła wartość (%s) u leada bez nazwy nie trafia do details',
    async (_opis, zla) => {
      const l = await przygotuj();
      expect(await l.update({ projectType: 'sklep', similar_project: zla })).toEqual(OK);
      expect(l.surowe()).toBe('{"projectType":"sklep"}');
    },
  );

  it.each([
    ['NULL', null],
    ['niepoprawny JSON', '{zepsute'],
    ['pusty tekst', ''],
    ['JSON null', 'null'],
  ])(
    'kryterium 2: kolumna details = %s, update z poprawną nazwą zapisuje ją znormalizowaną',
    async (_opis, kolumna) => {
      const l = await przygotuj();
      l.ustawDetails(kolumna);
      expect(await l.update({ similar_project: ' Sklep  Przykładowy ' }, 3)).toEqual(OK);
      expect(l.details()).toEqual({ similar_project: NAZWA });
    },
  );
});

describe('K3: reszta zachowania bez zmian', () => {
  it('kryterium 3: update zastępuje pozostałe pola details polami z bieżącego żądania', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    expect(await l.update({ projectType: 'sklep', deadline: 'maj' })).toEqual(OK);
    expect(await l.update({ goal: 'sprzedaż' })).toEqual(OK);
    expect(l.details()).toEqual({ goal: 'sprzedaż', similar_project: NAZWA });
  });

  it('kryterium 3: pola kolumnowe i pomijane nie trafiają do details', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    const r = await l.update({
      name: 'Anna Testowa',
      email: 'anna@example.com',
      phone: '500000001',
      website: 'https://example.com',
      budget: '20k',
      message: 'Treść',
      package_name: 'start',
      service_interest: 'web',
      captcha_token: 'tok',
      website_verify: 'x',
      privacy: true,
      id: 'obce-id',
      projectType: 'sklep',
      pusteTekst: '',
      puste: null,
    });
    expect(r).toEqual(OK);
    expect(l.details()).toEqual({ projectType: 'sklep', similar_project: NAZWA });
    expect(l.wiersz()).toMatchObject({
      name: 'Anna Testowa',
      email: 'anna@example.com',
      phone: '500000001',
      website: 'https://example.com',
      budget: '20k',
      message: 'Treść',
      package_name: 'start',
      current_step: 2,
    });
  });

  it('kryterium 3: lead bez realizacji ma po create NULL, po update tylko pola z żądania', async () => {
    const l = await przygotuj();
    expect(l.surowe()).toBeNull();
    expect(await l.update({})).toEqual(OK);
    expect(l.surowe()).toBe('{}');
    expect(await l.update(KROK_2)).toEqual(OK);
    expect(l.surowe()).toBe('{"projectType":"sklep"}');
    expect(await l.update({}, 2, { details: undefined })).toEqual(OK);
    expect(l.surowe()).toBe('{}');
  });

  it.each([
    ['NULL', null],
    ['niepoprawny JSON', '{zepsute'],
    ['pusty tekst', ''],
    ['JSON null', 'null'],
    ['JSON tablica', '["x"]'],
    ['JSON tekst', '"x"'],
  ])(
    'kryterium 3: kolumna details = %s, update bez nazwy działa jak dotąd',
    async (_opis, kolumna) => {
      const l = await przygotuj();
      l.ustawDetails(kolumna);
      expect(await l.update({ projectType: 'sklep' })).toEqual(OK);
      expect(l.surowe()).toBe('{"projectType":"sklep"}');
      expect(l.wiersz().current_step).toBe(2);
    },
  );

  it.each([
    ['bez tokenu', undefined],
    ['z cudzym tokenem', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
  ])('kryterium 3: update %s → 403, details nietknięte', async (_opis, edit_token) => {
    const l = await przygotuj({ similar_project: NAZWA });
    const r = await l.update({ similar_project: 'Obca' }, 2, { edit_token });
    expect(r).toEqual({ status: 403, body: { message: 'Brak lub niepoprawny token leada' } });
    expect(l.surowe()).toBe(JSON.stringify({ similar_project: NAZWA }));
  });

  it('kryterium 3: limit pola nadal odrzuca za długą nazwę (400), details nietknięte', async () => {
    const l = await przygotuj({ similar_project: NAZWA });
    const r = await l.update({ similar_project: 'a'.repeat(1001) });
    expect(r).toEqual({
      status: 400,
      body: { message: 'Pole „similar_project” może mieć maks. 1000 znaków.' },
    });
    expect(l.surowe()).toBe(JSON.stringify({ similar_project: NAZWA }));
  });

  it('kryterium 3: limit 30 żądań na godzinę — 30. przechodzi, 31. dostaje 429 i nic nie zmienia', async () => {
    const kv = new Map<string, string>();
    const CACHE = {
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: string) => void kv.set(k, v),
    };
    const l = await przygotuj({ similar_project: NAZWA }, { CACHE });
    for (let i = 1; i < 30; i++) expect((await l.update({})).status).toBe(200);
    expect(await l.update({ similar_project: 'Trzydziesta' })).toEqual(OK);
    const r = await l.update({ similar_project: 'Ponad limit' });
    expect(r).toEqual({ status: 429, body: { message: 'Zbyt wiele żądań' } });
    expect(l.details()).toEqual({ similar_project: 'Trzydziesta' });
  });
});

describe('K4: bez migracji', () => {
  it('kryterium 4: nazwa przetrwa update na schemacie z samych 0001 i 0002', async () => {
    const { DB, db } = d1Sqlite(['0001_init.sql', '0002_leads_add_source_company.sql']);
    const env = { ...srodowisko().env, DB };
    const c = await wywolaj(env, {
      action: 'create',
      lead: {
        name: 'Jan Testowy',
        email: 'jan@example.com',
        captcha_token: 'tok',
        similar_project: NAZWA,
      },
    });
    const id = c.body.id as string;
    const r = await wywolaj(env, {
      action: 'update',
      id,
      edit_token: c.body.edit_token,
      step: 2,
      details: {},
    });
    expect(r).toEqual(OK);
    expect(db.prepare('SELECT details FROM leads WHERE id = ?').get(id)).toEqual({
      details: JSON.stringify({ similar_project: NAZWA }),
    });
  });
});
