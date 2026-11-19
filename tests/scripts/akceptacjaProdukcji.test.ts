// Skrypt akceptacji wdrożenia produkcji przez lidera (scripts/akceptacja-produkcji.mjs, MIX-1976).
// Formy ataku z karty (kryteria 3, 6, 7): każda ma bliźniaka, który przy tej samej zmianie
// z poprawnymi danymi przechodzi (zgoda), więc odmowa wynika z ataku, a nie z zepsutego wzorca.
import { describe, expect, it } from 'vitest';
import {
  AUTORZY,
  PROJEKT_ID,
  argumenty,
  decyzja,
  main,
  zadanieLinear,
} from '../../scripts/akceptacja-produkcji.mjs';

const SHA = 'a'.repeat(39) + 'b';
const INNE_SHA = 'c'.repeat(40);
const JAKUB = '75ee65b6-755d-4b6f-946f-d57f0dcb48ac';
const KAROL = '7c33b785-9cb1-446a-ac61-de5ac588ddb9';
const OBCY = '00000000-0000-4000-8000-000000000000';

type Dane = {
  bieg: Record<string, unknown>;
  oczekujace: Record<string, unknown>[];
  zadanie: {
    identifier: string;
    title: string;
    projectId: string;
    comments: { body: string; userId: string | null }[];
  };
};

const dobre = (): Dane => ({
  bieg: {
    head_sha: SHA,
    head_branch: 'main',
    event: 'push',
    path: '.github/workflows/ci.yml',
    status: 'waiting',
    repository: { full_name: 'MixtureMarketing/MixtureMarketing-stona' },
  },
  oczekujace: [{ environment: { id: 77, name: 'production' }, current_user_can_approve: true }],
  zadanie: {
    identifier: 'MIX-2000',
    title: 'Wdrożenie: paczka 19.11',
    projectId: PROJEKT_ID,
    comments: [{ body: `TAK ${SHA}`, userId: JAKUB }],
  },
});

const z = (f: (d: Dane) => void) => {
  const d = dobre();
  f(d);
  return decyzja(d);
};

describe('akceptacja-produkcji: zgoda tylko przy komplecie warunków', () => {
  it('poprawne dane = zgoda z id środowiska i autorem', () => {
    expect(decyzja(dobre())).toEqual({ ok: true, sha: SHA, srodowiska: [77], autor: 'Jakub' });
  });
  it('allowlista autorów to dokładnie Jakub i Karol (id Linear)', () => {
    expect(AUTORZY).toEqual({ [JAKUB]: 'Jakub', [KAROL]: 'Karol' });
  });
  it('TAK od Karola też jest zgodą', () => {
    expect(z((d) => (d.zadanie.comments = [{ body: `TAK ${SHA}`, userId: KAROL }])).ok).toBe(true);
  });
  it('brak danych = odmowa', () => {
    expect(decyzja().ok).toBe(false);
    expect(decyzja({} as never).ok).toBe(false);
  });
});

// [nazwa formy, atak (odmowa), bliźniak (zgoda), fragment powodu]
const FORMY: [string, (d: Dane) => void, (d: Dane) => void, RegExp][] = [
  [
    'A1 re-run starego biegu main: SHA biegu ≠ SHA z TAK (TAK dotyczy nowego końca main)',
    (d) => (d.bieg.head_sha = INNE_SHA),
    (d) => {
      d.bieg.head_sha = INNE_SHA;
      d.zadanie.comments.push({ body: `TAK ${INNE_SHA}`, userId: JAKUB });
    },
    /brak komentarza „TAK c{40}”/,
  ],
  [
    'A2 workflow_dispatch na main',
    (d) => (d.bieg.event = 'workflow_dispatch'),
    (d) => (d.bieg.event = 'push'),
    /nie jest pushem/,
  ],
  [
    'A3 gałąź inna niż main',
    (d) => (d.bieg.head_branch = 'dev'),
    (d) => (d.bieg.head_branch = 'main'),
    /gałęzi main/,
  ],
  [
    'A3b gałąź MAIN (wielkość liter)',
    (d) => (d.bieg.head_branch = 'MAIN'),
    () => {},
    /gałęzi main/,
  ],
  [
    'A4 PR z forka (zdarzenie pull_request, inne repo)',
    (d) => {
      d.bieg.event = 'pull_request';
      d.bieg.repository = { full_name: 'obcy/MixtureMarketing-stona' };
    },
    () => {},
    /nie jest pushem/,
  ],
  [
    'A4b bieg z innego repo',
    (d) => (d.bieg.repository = { full_name: 'obcy/MixtureMarketing-stona' }),
    () => {},
    /innego repo/,
  ],
  [
    'A5 zmiana environment w PR: czekające wdrożenie w innym środowisku',
    (d) => (d.oczekujace[0].environment = { id: 78, name: 'Production-bez-regul' }),
    (d) => (d.oczekujace[0].environment = { id: 78, name: 'production' }),
    /innym środowisku/,
  ],
  [
    'A5b inny workflow (zmieniony plik workflow)',
    (d) => (d.bieg.path = '.github/workflows/obejscie.yml'),
    () => {},
    /nie jest workflow CI/,
  ],
  [
    'A6 akceptacja bez TAK (brak komentarza)',
    (d) => (d.zadanie.comments = []),
    () => {},
    /brak komentarza „TAK/,
  ],
  [
    'A6b komentarz z TAK wewnątrz zdania',
    (d) => (d.zadanie.comments = [{ body: `Chyba TAK ${SHA} jutro`, userId: JAKUB }]),
    (d) => (d.zadanie.comments = [{ body: `  TAK ${SHA}\n`, userId: JAKUB }]),
    /niejednoznaczny komentarz/,
  ],
  [
    'A6c tekst przed TAK (cytat albo zdanie kończące się SHA)',
    (d) => (d.zadanie.comments = [{ body: `Nie piszę TAK ${SHA}`, userId: JAKUB }]),
    () => {},
    /niejednoznaczny komentarz/,
  ],
  [
    'A6d „tak” małymi literami (forma inna niż dokładnie TAK)',
    (d) => (d.zadanie.comments = [{ body: `tak ${SHA}`, userId: JAKUB }]),
    () => {},
    /niejednoznaczny komentarz/,
  ],
  [
    'A7 TAK z innym SHA',
    (d) => (d.zadanie.comments = [{ body: `TAK ${INNE_SHA}`, userId: JAKUB }]),
    () => {},
    /brak komentarza/,
  ],
  [
    'A8 puste SHA w TAK',
    (d) => (d.zadanie.comments = [{ body: 'TAK ', userId: JAKUB }]),
    () => {},
    /brak komentarza/,
  ],
  ['A8b puste head_sha biegu', (d) => (d.bieg.head_sha = ''), () => {}, /nie jest pełnym SHA/],
  [
    'A9 skrócone SHA (7 znaków) w TAK',
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA.slice(0, 7)}`, userId: JAKUB }]),
    () => {},
    /brak komentarza/,
  ],
  [
    'A9b SHA wielkimi literami (inna postać)',
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA.toUpperCase()}`, userId: JAKUB }]),
    () => {},
    /niejednoznaczny komentarz/,
  ],
  [
    'A9c SHA dłuższe (41 znaków, prefiks)',
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA}0`, userId: JAKUB }]),
    () => {},
    /niejednoznaczny komentarz/,
  ],
  [
    'A10 TAK od autora spoza listy',
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA}`, userId: OBCY }]),
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA}`, userId: KAROL }]),
    /brak komentarza/,
  ],
  [
    'A11 TAK od innego autora o tej samej nazwie (id ≠ allowlista; nazwa nie jest sprawdzana)',
    (d) =>
      (d.zadanie.comments = [
        { body: `TAK ${SHA}`, userId: OBCY, ...{ userName: 'Jakub' } } as never,
      ]),
    () => {},
    /brak komentarza/,
  ],
  [
    'A11b TAK bez autora (integracja, null)',
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA}`, userId: null }]),
    () => {},
    /brak komentarza/,
  ],
  [
    'A11c autor "__proto__" / "constructor" (pułapka obiektu)',
    (d) =>
      (d.zadanie.comments = [
        { body: `TAK ${SHA}`, userId: 'constructor' },
        { body: `TAK ${SHA}`, userId: '__proto__' },
      ]),
    () => {},
    /brak komentarza/,
  ],
  [
    'A12 TAK spoza zadania „Wdrożenie” (inny tytuł)',
    (d) => (d.zadanie.title = 'CI: wdrożenie produkcji tylko po akceptacji'),
    (d) => (d.zadanie.title = 'Wdrożenie: inna paczka'),
    /nie jest zadaniem „Wdrożenie/,
  ],
  [
    'A12b zadanie „Wdrożenie: …” z innego projektu',
    (d) => (d.zadanie.projectId = '11111111-1111-4111-8111-111111111111'),
    () => {},
    /spoza projektu strony/,
  ],
  [
    'A12c tytuł „Wdrożenie:” bez spacji i dalszej treści w innym miejscu („Re: Wdrożenie: …”)',
    (d) => (d.zadanie.title = 'Re: Wdrożenie: paczka'),
    () => {},
    /nie jest zadaniem „Wdrożenie/,
  ],
  [
    'A13 admin omija regułę / bieg nie czeka (wdrożenie już ruszyło albo bez środowiska)',
    (d) => (d.bieg.status = 'in_progress'),
    (d) => (d.bieg.status = 'waiting'),
    /nie czeka na akceptację/,
  ],
  [
    'A13b brak czekających wdrożeń (job bez environment)',
    (d) => (d.oczekujace = []),
    () => {},
    /brak czekających wdrożeń/,
  ],
  [
    'A14 samoakceptacja zablokowana przez GitHub (konto nie może zaakceptować)',
    (d) => (d.oczekujace[0].current_user_can_approve = false),
    (d) => (d.oczekujace[0].current_user_can_approve = true),
    /nie może zaakceptować/,
  ],
  [
    'A14b samoakceptacja bez TAK: konto zespołu może kliknąć, ale bez TAK skrypt odmawia',
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA}`, userId: OBCY }]),
    () => {},
    /brak komentarza/,
  ],
  [
    'A15 cofnięcie zgody: NIE <SHA> od Karola po TAK Jakuba',
    (d) => d.zadanie.comments.push({ body: `NIE ${SHA}`, userId: KAROL }),
    (d) => d.zadanie.comments.push({ body: `NIE ${SHA}`, userId: OBCY }),
    /cofnięcie zgody/,
  ],
  [
    'A15b cofnięcie innymi słowami: „nie <SHA>” od Jakuba po jego TAK',
    (d) => d.zadanie.comments.push({ body: `nie ${SHA}`, userId: JAKUB }),
    (d) => d.zadanie.comments.push({ body: 'dzięki, czekam', userId: JAKUB }),
    /niejednoznaczny komentarz/,
  ],
  [
    'A15c „NIE, wstrzymaj <SHA>” od Karola',
    (d) => d.zadanie.comments.push({ body: `NIE, wstrzymaj ${SHA}`, userId: KAROL }),
    (d) => d.zadanie.comments.push({ body: `NIE, wstrzymaj ${INNE_SHA}`, userId: KAROL }),
    /niejednoznaczny komentarz/,
  ],
  [
    'A15d TAK w pierwszej linii, zastrzeżenie w drugiej',
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA}\nale dopiero po 18:00`, userId: JAKUB }]),
    (d) => (d.zadanie.comments = [{ body: `TAK ${SHA}\n`, userId: JAKUB }]),
    /niejednoznaczny komentarz/,
  ],
  [
    'A16b czekające wdrożenie bez liczbowego id środowiska',
    (d) => (d.oczekujace[0].environment = { id: '77', name: 'production' }),
    () => {},
    /brak id środowiska/,
  ],
  [
    'A16 drugie czekające wdrożenie w innym środowisku (akceptacja paczką)',
    (d) =>
      d.oczekujace.push({
        environment: { id: 9, name: 'preview' },
        current_user_can_approve: true,
      }),
    (d) =>
      d.oczekujace.push({
        environment: { id: 9, name: 'production' },
        current_user_can_approve: true,
      }),
    /innym środowisku/,
  ],
];

describe('akceptacja-produkcji: formy ataku z bliźniakami', () => {
  it('jest co najmniej 13 form ataku', () => {
    expect(FORMY.length).toBeGreaterThanOrEqual(13);
  });
  it.each(FORMY)('%s', (_n, atak, blizniak, powod) => {
    const a = z(atak);
    expect(a.ok).toBe(false);
    expect((a as { powod?: string }).powod).toMatch(powod);
    const b = z(blizniak);
    expect(b).toMatchObject({ ok: true });
  });
});

describe('akceptacja-produkcji: przebieg main (gh i Linear wstrzyknięte)', () => {
  const uruchom = async (argv: string[], d: Dane = dobre()) => {
    const wywolania: { sciezka: string; opcje?: { metoda?: string; wejscie?: unknown } }[] = [];
    const log: string[] = [];
    const gh = (sciezka: string, opcje?: { metoda?: string; wejscie?: unknown }) => {
      wywolania.push({ sciezka, opcje });
      if (opcje?.metoda === 'POST') return [];
      return sciezka.endsWith('/pending_deployments') ? d.oczekujace : d.bieg;
    };
    const rc = await main(argv, {
      gh,
      linear: async () => d.zadanie,
      log: (s: string) => log.push(s),
      blad: (s: string) => log.push(s),
    });
    return { rc, wywolania, log };
  };

  it('na sucho: zgoda bez POST', async () => {
    const r = await uruchom(['--bieg', '123', '--zadanie', 'MIX-2000']);
    expect(r.rc).toBe(0);
    expect(r.wywolania.some((w) => w.opcje?.metoda === 'POST')).toBe(false);
    expect(r.log.join('\n')).toMatch(/ZGODA \(na sucho\)/);
  });
  it('--wykonaj: POST approved tylko do środowisk production z decyzji', async () => {
    const r = await uruchom(['--bieg', '123', '--zadanie', 'MIX-2000', '--wykonaj']);
    expect(r.rc).toBe(0);
    const post = r.wywolania.find((w) => w.opcje?.metoda === 'POST')!;
    expect(post.sciezka).toBe(
      'repos/MixtureMarketing/MixtureMarketing-stona/actions/runs/123/pending_deployments',
    );
    expect(post.opcje?.wejscie).toMatchObject({ environment_ids: [77], state: 'approved' });
  });
  it('--wykonaj przy odmowie: brak POST, rc 1, linia powodu', async () => {
    const d = dobre();
    d.zadanie.comments = [{ body: `TAK ${INNE_SHA}`, userId: JAKUB }];
    const r = await uruchom(['--bieg', '123', '--zadanie', 'MIX-2000', '--wykonaj'], d);
    expect(r.rc).toBe(1);
    expect(r.wywolania.some((w) => w.opcje?.metoda === 'POST')).toBe(false);
    expect(r.log.join('\n')).toMatch(/ODMOWA: brak komentarza/);
  });
  it('błąd odczytu (gh rzuca) = odmowa rc 1 bez POST', async () => {
    const log: string[] = [];
    const rc = await main(['--bieg', '1', '--zadanie', 'MIX-1', '--wykonaj'], {
      gh: () => {
        throw new Error('HTTP 502');
      },
      linear: async () => dobre().zadanie,
      log: (s: string) => log.push(s),
      blad: (s: string) => log.push(s),
    });
    expect(rc).toBe(1);
    expect(log.join('\n')).toMatch(/ODMOWA: błąd odczytu: HTTP 502/);
  });
  it('błąd POST = rc 1', async () => {
    const log: string[] = [];
    const d = dobre();
    const rc = await main(['--bieg', '1', '--zadanie', 'MIX-1', '--wykonaj'], {
      gh: (s: string, o?: { metoda?: string }) => {
        if (o?.metoda === 'POST') throw new Error('422');
        return s.endsWith('/pending_deployments') ? d.oczekujace : d.bieg;
      },
      linear: async () => d.zadanie,
      log: (s: string) => log.push(s),
      blad: (s: string) => log.push(s),
    });
    expect(rc).toBe(1);
    expect(log.join('\n')).toMatch(/akceptacja w GitHub nie powiodła się/);
  });
  it.each([
    [[]],
    [['--bieg', 'abc', '--zadanie', 'MIX-1']],
    [['--bieg', '1', '--zadanie', 'XYZ-1']],
    [['--bieg', '1', '--zadanie', 'MIX-1', '--force']],
    [['--bieg', '1;rm', '--zadanie', 'MIX-1']],
  ])('złe argumenty %j = odmowa rc 1', async (argv) => {
    const r = await uruchom(argv as string[]);
    expect(r.rc).toBe(1);
    expect(r.wywolania).toEqual([]);
  });
  it('bliźniak argumentów: poprawne', () => {
    expect(argumenty(['--bieg', '1', '--zadanie', 'MIX-1'])).toEqual({
      wykonaj: false,
      bieg: '1',
      zadanie: 'MIX-1',
    });
  });
});

describe('akceptacja-produkcji: odczyt Linear (fetch wstrzyknięty)', () => {
  const odp = (issue: unknown, ok = true, status = 200) =>
    (async () => ({ ok, status, json: async () => ({ data: { issue } }) })) as never;
  it('projekt pochodzi z odpowiedzi Linear (inny projekt nie zamienia się w P-MIX-7)', async () => {
    const INNY = '11111111-1111-4111-8111-111111111111';
    const z = await zadanieLinear('MIX-1', {
      klucz: 'x',
      fetchFn: odp({
        identifier: 'MIX-1',
        title: 'Wdrożenie: a',
        project: { id: INNY },
        comments: { pageInfo: { hasNextPage: false }, nodes: [] },
      }),
    });
    expect(z.projectId).toBe(INNY);
    const bez = await zadanieLinear('MIX-1', {
      klucz: 'x',
      fetchFn: odp({
        identifier: 'MIX-1',
        title: 'Wdrożenie: a',
        project: null,
        comments: { nodes: [] },
      }),
    });
    expect(bez.projectId).toBeNull();
  });
  it('mapuje zadanie i autorów komentarzy po id', async () => {
    const z = await zadanieLinear('MIX-2000', {
      klucz: 'x',
      fetchFn: odp({
        identifier: 'MIX-2000',
        title: 'Wdrożenie: a',
        project: { id: PROJEKT_ID },
        comments: {
          pageInfo: { hasNextPage: false },
          nodes: [
            { body: 'TAK', user: { id: JAKUB } },
            { body: 'x', user: null },
          ],
        },
      }),
    });
    expect(z).toEqual({
      identifier: 'MIX-2000',
      title: 'Wdrożenie: a',
      projectId: PROJEKT_ID,
      comments: [
        { body: 'TAK', userId: JAKUB },
        { body: 'x', userId: null },
      ],
    });
  });
  it('brak klucza, HTTP błąd, brak zadania, >250 komentarzy = wyjątek (odmowa)', async () => {
    await expect(zadanieLinear('MIX-1', { klucz: '', fetchFn: odp({}) })).rejects.toThrow(
      /LINEAR_API_KEY/,
    );
    await expect(
      zadanieLinear('MIX-1', { klucz: 'x', fetchFn: odp({}, false, 500) }),
    ).rejects.toThrow(/HTTP 500/);
    await expect(zadanieLinear('MIX-1', { klucz: 'x', fetchFn: odp(null) })).rejects.toThrow(
      /brak zadania/,
    );
    await expect(
      zadanieLinear('MIX-1', {
        klucz: 'x',
        fetchFn: odp({
          identifier: 'MIX-1',
          title: 't',
          comments: { pageInfo: { hasNextPage: true }, nodes: [] },
        }),
      }),
    ).rejects.toThrow(/za dużo/);
  });
});
