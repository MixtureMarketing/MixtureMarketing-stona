import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from '../estimation/public-quote';
import { BRAK_CENY, NAZWA_NARZEDZIA, utworzPoliczWidelki } from './policzWidelki';

// ── Biblioteka atrapa: odpowiedzi realnie zmieniają poziomy, więc i cenę. ────────────────
const opcje = (...v: string[]) =>
  JSON.stringify(v.map((value) => ({ value, label: `Etykieta ${value}` })));

const DEFS = [
  { code: 'project_goal', answer_type: 'select', options_json: opcje('x', 'sklep'), text: 'Cel?' },
  { code: 'views_count', answer_type: 'number', options_json: null, text: 'Ile widoków?' },
  { code: 'languages', answer_type: 'number', options_json: null, text: 'Ile języków?' },
  { code: 'custom_logic', answer_type: 'bool', options_json: null, text: 'Logika?' },
  {
    code: 'features',
    answer_type: 'multiselect',
    options_json: opcje('blog', 'konta'),
    text: 'Funkcje?',
  },
  { code: 'note', answer_type: 'text', options_json: null, text: 'Uwagi?' },
  { code: 'zepsute', answer_type: 'select', options_json: 'nie-json', text: 'Zepsute?' },
  { code: 'bez_zakresu', answer_type: 'number', options_json: null, text: 'Bez zakresu?' },
];

const regula = (id: number, warunek: unknown, akcja: unknown) => ({
  id,
  name: `r${id}`,
  condition_json: JSON.stringify(warunek),
  actions_json: JSON.stringify([akcja]),
  reason_template: '',
  priority: 0,
});
const poziom = (level: number) => ({ type: 'min_level', aspect: 'frontend', level });

const FIX = {
  levels: [0, 1, 2, 3, 4].map((level) => ({
    aspect_code: 'frontend',
    level,
    hours_min: level * level * 10,
    hours_max: level * level * 20,
  })),
  defaults: [{ archetype_code: 'x', aspect_code: 'frontend', default_level: 1, is_locked: 0 }],
  archetypes: [{ code: 'x', name: 'X', integration_mode: 'platform' }],
  rules: [
    regula(
      1,
      { q: 'project_goal', op: 'eq', val: 'x' },
      {
        type: 'recommend_archetype',
        code: 'x',
        reason: 'TAJNY-POWOD',
      },
    ),
    regula(2, { q: 'custom_logic', op: 'eq', val: true }, poziom(2)),
    regula(3, { q: 'views_count', op: 'gt', val: 100 }, poziom(3)),
    regula(4, { q: 'features', op: 'contains', val: 'konta' }, poziom(4)),
  ],
  aspects: [{ code: 'frontend', name: 'Frontend', category: 'A' }],
  params: [
    { key: 'hourly_rate', value: '173' },
    { key: 'buffer', value: '0' },
    { key: 'multiplier_cap', value: '0.4' },
    { key: 'offer_low_k', value: '0.2' },
    { key: 'offer_high_k', value: '0.3' },
    { key: 'rounding_pln', value: '100' },
    { key: 'public_widen_k', value: '0.15' },
    { key: 'public_round_pln', value: '500' },
    { key: 'public_rate_per_hour', value: '50' },
  ],
};

function route(sql: string): unknown[] {
  if (sql.includes('FROM est_levels')) return FIX.levels;
  if (sql.includes('FROM est_archetype_defaults')) return FIX.defaults;
  if (sql.includes('FROM est_archetypes')) return FIX.archetypes;
  if (sql.includes("visibility = 'public'")) return DEFS;
  if (sql.includes('FROM est_questions'))
    return DEFS.map((d) => ({ code: d.code, text: d.text, unknown_weight: 1 }));
  if (sql.includes('FROM est_rules')) return FIX.rules;
  if (sql.includes('FROM est_params')) return FIX.params;
  if (sql.includes('FROM est_aspects')) return FIX.aspects;
  return [];
}

/** Atrapa D1: notuje każde SQL; `awaria` = każdy odczyt rzuca. */
function makeDB(opts: { awaria?: () => boolean; dane?: (sql: string) => unknown[] } = {}) {
  const sqle: string[] = [];
  const dane = opts.dane ?? route;
  const odczyt = (sql: string) => {
    if (opts.awaria?.()) throw new Error('D1_ERROR: SEKRETNY-SZCZEGOL');
    return dane(sql);
  };
  const stmt = (sql: string) => ({
    all: async () => ({ results: odczyt(sql) }),
    first: async () => odczyt(sql)[0] ?? null,
    run: async () => ({ meta: { last_row_id: 1 } }),
    bind: () => stmt(sql),
  });
  const batch = vi.fn(async () => []);
  return {
    sqle,
    batch,
    db: {
      prepare: (sql: string) => {
        sqle.push(sql);
        return stmt(sql);
      },
      batch,
    } as unknown as D1Database,
  };
}

const kontekst = { dane: undefined, signal: new AbortController().signal };

// MIX-4479: odpowiedź liczy się tylko z cytatem z wiadomości gościa, więc testy sprzed tej zmiany
// dostają jedną wiadomość i cytat z niej przy każdym pytaniu (z cyfrą, dla pytań liczbowych).
const CYTAT = 'mam 3 takie';
const WIADOMOSCI = [{ role: 'user', content: CYTAT }];
const zCytatami = (arg: object) => ({
  ...arg,
  cytaty: Object.fromEntries(DEFS.map((d) => [d.code, CYTAT])),
});

async function narzedzie(db = makeDB().db) {
  return utworzPoliczWidelki({ db, wiadomosci: WIADOMOSCI });
}
async function powiedz(arg: object, db?: D1Database) {
  const n = await narzedzie(db);
  return (await n.wykonaj(n.waliduj(zCytatami(arg)), kontekst)).dlaModelu;
}

/** Ta sama atrapa przez endpoint public-quote. */
async function zEndpointu(answers: unknown, db = makeDB().db) {
  const env = {
    DB: db,
    CACHE: { get: async () => null, put: async () => undefined },
    TURNSTILE_SECRET: 'sekret',
  };
  const request = new Request('https://mixturemarketing.pl/api/estimation/public-quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '9.9.9.9' },
    body: JSON.stringify({ email: 'a@example.com', captcha_token: 't', answers }),
  });
  const res = await onRequestPost({ env, request } as unknown as Parameters<
    typeof onRequestPost
  >[0]);
  return {
    status: res.status,
    body: (await res.json()) as { priceRange?: { min: number; max: number } },
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
let logi: string[];

beforeEach(() => {
  logi = [];
  fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: 'mixturemarketing.pl',
          action: 'public_quote',
        }),
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  for (const m of ['log', 'warn', 'error', 'info'] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logi.push(a.join(' ')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ZESTAWY: [string, Record<string, unknown>][] = [
  ['sam cel', { project_goal: 'x' }],
  ['logika', { project_goal: 'x', custom_logic: true }],
  ['dużo widoków', { project_goal: 'x', views_count: 101, languages: 2 }],
  ['konta', { project_goal: 'x', features: ['blog', 'konta'], note: 'prosze o kontakt' }],
  [
    'brzegi zakresów i null',
    { project_goal: 'sklep', views_count: 500, languages: 20, custom_logic: null, features: [] },
  ],
  ['dół zakresów', { project_goal: 'x', views_count: 1, languages: 1, custom_logic: false }],
];

describe('K1: te same widełki co POST /api/estimation/public-quote', () => {
  it.each(ZESTAWY)('%s', async (_nazwa, answers) => {
    const http = await zEndpointu(answers);
    expect(http.status).toBe(200);
    const { min, max } = http.body.priceRange!;
    expect(max).toBeGreaterThan(0);
    expect(await powiedz(answers)).toBe(
      `Widełki orientacyjnie: od ${min} do ${max} zł (PLN). To nie jest oferta; dokładną wycenę przygotowuje zespół.`,
    );
  });

  it('zestawy dają różne ceny (test nie porównuje stałej)', async () => {
    const teksty = new Set<string>();
    for (const [, a] of ZESTAWY) teksty.add(await powiedz(a));
    expect(teksty.size).toBeGreaterThanOrEqual(4);
  });

  it('nazwa i kształt narzędzia', async () => {
    const n = await narzedzie();
    expect(n.definicja.name).toBe('policz_widelki');
    expect(NAZWA_NARZEDZIA).toBe('policz_widelki');
    expect(typeof n.definicja.description).toBe('string');
  });
});

describe('K2: parametry z aktywnych pytań publicznych i odmowy', () => {
  it('schemat: kody, opcje, zakresy; bez pytań, których walidacja nie przyjmie', async () => {
    const n = await narzedzie();
    const p = n.definicja.parameters as {
      additionalProperties: boolean;
      properties: Record<string, Record<string, unknown>>;
    };
    expect(p.additionalProperties).toBe(false);
    expect(Object.keys(p.properties)).toEqual([
      'project_goal',
      'views_count',
      'languages',
      'custom_logic',
      'features',
      'note',
      'cytaty',
    ]);
    expect(p.properties.project_goal).toMatchObject({ type: 'string', enum: ['x', 'sklep'] });
    expect(p.properties.project_goal.description).toContain('sklep = Etykieta sklep');
    expect(p.properties.views_count).toMatchObject({ type: 'integer', minimum: 1, maximum: 500 });
    expect(p.properties.languages).toMatchObject({ minimum: 1, maximum: 20 });
    expect(p.properties.custom_logic).toMatchObject({ type: 'boolean' });
    expect(p.properties.features).toMatchObject({
      type: 'array',
      items: { type: 'string', enum: ['blog', 'konta'] },
      maxItems: 2,
      uniqueItems: true,
    });
    expect(p.properties.note).toMatchObject({ type: 'string', maxLength: 200 });
  });

  const P = 'Brak widełek, nie da się jeszcze policzyć ceny orientacyjnie.';
  const OBCE = 'Używaj wyłącznie pól z parametrów narzędzia.';
  it.each([
    ['nieznany kod', { project_goal: 'x', '<script>ZLY</script>': 1 }, `${P} ${OBCE}`],
    ['klucz __proto__', JSON.parse('{"project_goal":"x","__proto__":1}'), `${P} ${OBCE}`],
    ['archetype od modelu', { project_goal: 'x', archetype: 'x' }, `${P} ${OBCE}`],
    ['zła opcja', { project_goal: 'ZLA-WARTOSC' }, `${P} Zapytaj o: project_goal.`],
    ['poza zakresem', { project_goal: 'x', views_count: 501 }, `${P} Zapytaj o: views_count.`],
    ['poniżej zakresu', { project_goal: 'x', languages: 0 }, `${P} Zapytaj o: languages.`],
    ['liczba jako tekst', { project_goal: 'x', languages: '2' }, `${P} Zapytaj o: languages.`],
    ['obca pozycja listy', { project_goal: 'x', features: ['z'] }, `${P} Zapytaj o: features.`],
    ['brak celu', {}, `${P} Zapytaj o: project_goal.`],
    ['cel null', { project_goal: null, languages: 2 }, `${P} Zapytaj o: project_goal.`],
    ['brak celu i zła liczba', { languages: 99 }, `${P} Zapytaj o: project_goal, languages.`],
  ])('%s', async (_n, arg, oczekiwane) => {
    const t = await powiedz(arg);
    expect(t).toBe(oczekiwane);
    expect(t).not.toMatch(/\d|zł|ZLY|ZLA/);
    // Ta sama odpowiedź nie daje ceny także w endpoincie.
    expect((await zEndpointu(arg)).status).toBe(400);
  });

  it('argumenty niebędące obiektem = wyjątek z waliduj', async () => {
    const n = await narzedzie();
    for (const zle of [null, [], 'x', 1, undefined]) expect(() => n.waliduj(zle)).toThrow();
  });

  it('pusta baza pytań = neutralnie, bez ceny', async () => {
    const { db } = makeDB({ dane: () => [] });
    expect(await powiedz({ project_goal: 'x' }, db)).toBe(BRAK_CENY);
  });
});

describe('K3: nic wewnętrznego, awaria = neutralnie', () => {
  it('tekst z ceną nie zawiera stawki, godzin, powodu archetypu ani parametrów', async () => {
    const t = await powiedz({ project_goal: 'x', custom_logic: true });
    expect(t).toContain('orientacyjnie');
    expect(t).not.toMatch(/TAJNY-POWOD|173|hourly|godzin|frontend|archetyp/i);
  });

  it('awaria D1 przy wycenie i przy budowie parametrów', async () => {
    let awaria = false;
    const { db } = makeDB({ awaria: () => awaria });
    const n = await narzedzie(db);
    awaria = true;
    const w = await n.wykonaj({ project_goal: 'x' }, kontekst);
    expect(w).toEqual({ dlaModelu: BRAK_CENY });
    const n2 = await narzedzie(db);
    expect(n2.definicja.parameters).toMatchObject({ properties: {} });
    expect((await n2.wykonaj({ project_goal: 'x' }, kontekst)).dlaModelu).toBe(BRAK_CENY);
    expect(BRAK_CENY).toContain('orientacyjnie');
    expect(logi.join('\n')).not.toContain('SEKRETNY');
    expect(logi.join('\n')).toContain('błąd Error');
  });

  it('awaria silnika (zepsuty wiersz reguły) = neutralnie, bez treści wyjątku', async () => {
    const { db } = makeDB({
      dane: (sql) => (sql.includes('FROM est_rules') ? [null] : route(sql)),
    });
    expect(await powiedz({ project_goal: 'x' }, db)).toBe(BRAK_CENY);
    expect(logi).toContain('[czat-widelki] wycena: błąd TypeError');
  });

  it.each([
    ['zero', []],
    ['NaN', [1, 2, 3, 4].map((level) => ({ aspect_code: 'frontend', level, hours_min: 'x' }))],
  ])('bezsensowny wynik silnika (%s) = bez ceny', async (_n, levels) => {
    const { db } = makeDB({
      dane: (sql) => (sql.includes('FROM est_levels') ? levels : route(sql)),
    });
    expect(await powiedz({ project_goal: 'x' }, db)).toBe(BRAK_CENY);
  });
});

describe('K4: tylko odczyt biblioteki', () => {
  it('każde SQL to SELECT z est_*, bez batch, bez sieci (A10)', async () => {
    const { db, sqle, batch } = makeDB();
    const n = await narzedzie(db);
    await n.wykonaj({ project_goal: 'x' }, kontekst);
    await n.wykonaj({ project_goal: 'zle', leads: 'DELETE FROM leads' }, kontekst);
    expect(sqle.length).toBeGreaterThan(10);
    for (const s of sqle) {
      expect(s.trim()).toMatch(/^SELECT\s/);
      expect(s).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
      for (const [, tabela] of s.matchAll(/\b(?:FROM|JOIN)\s+(\w+)/g))
        expect(tabela).toMatch(/^est_/);
    }
    expect(batch).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('MIX-4145: biblioteka cen czytana raz na żądanie', () => {
  const WIECEJ = zCytatami({ project_goal: 'x', custom_logic: true });
  const powiedzNa = async (
    n: Awaited<ReturnType<typeof narzedzie>>,
    arg: Record<string, unknown>,
  ) => (await n.wykonaj(n.waliduj(arg), kontekst)).dlaModelu;

  it('wywołania jednego żądania dzielą odczyt, a wyniki są jak przy osobnych', async () => {
    const { db, sqle } = makeDB();
    const n = await narzedzie(db);
    const przed = sqle.length;
    const razem = await Promise.all([powiedzNa(n, { project_goal: 'x' }), powiedzNa(n, WIECEJ)]);
    razem.push(await powiedzNa(n, { project_goal: 'x' }));
    expect(sqle.length - przed).toBe(12);
    expect(razem).toEqual([
      await powiedz({ project_goal: 'x' }),
      await powiedz({ project_goal: 'x', custom_logic: true }),
      await powiedz({ project_goal: 'x' }),
    ]);
  });

  it('nowe żądanie czyta od nowa', async () => {
    const { db, sqle } = makeDB();
    await powiedz({ project_goal: 'x' }, db);
    const po = sqle.length;
    await powiedz({ project_goal: 'x' }, db);
    expect(sqle.length).toBe(po * 2);
  });

  it('nieudany odczyt nie jest ponawiany w tym samym żądaniu', async () => {
    const { db } = makeDB();
    let proby = 0;
    const zla = {
      prepare: (sql: string) => {
        if (!sql.includes('est_params')) return db.prepare(sql);
        proby++;
        throw new Error('D1');
      },
    } as unknown as D1Database;
    const n = await narzedzie(zla);
    expect(await powiedzNa(n, { project_goal: 'x' })).toBe(BRAK_CENY);
    expect(await powiedzNa(n, { project_goal: 'x' })).toBe(BRAK_CENY);
    expect(proby).toBe(1);
  });
});

describe('MIX-4479: liczone tylko odpowiedzi poparte słowami gościa', () => {
  type Wiadomosci = Parameters<typeof utworzPoliczWidelki>[0]['wiadomosci'];
  const P = 'Brak widełek, nie da się jeszcze policzyć ceny orientacyjnie.';
  const pominiete = (...kody: string[]) =>
    ` Pominięte, bo gość tego nie podał: ${kody.join(', ')}.`;
  const gosc = (...tresci: string[]) => tresci.map((content) => ({ role: 'user', content }));

  /** Cel `sklep` ma w tej bibliotece własną cenę, więc wynik „sam cel” to widełki, nie odmowa. */
  const zeSklepem = () =>
    makeDB({
      dane: (sql) =>
        sql.includes('FROM est_rules')
          ? [...FIX.rules, regula(5, { q: 'project_goal', op: 'eq', val: 'sklep' }, poziom(1))]
          : route(sql),
    }).db;

  /** Bez dokładania cytatów i wiadomości: dokładnie to, co dostaje narzędzie. */
  async function surowo(arg: object, wiadomosci?: Wiadomosci, db = zeSklepem()) {
    const n = await utworzPoliczWidelki({ db, wiadomosci });
    return (await n.wykonaj(n.waliduj(arg), kontekst)).dlaModelu;
  }

  async function cena(answers: object) {
    const http = await zEndpointu(answers, zeSklepem());
    expect(http.status).toBe(200);
    const { min, max } = http.body.priceRange!;
    expect(max).toBeGreaterThan(0);
    return `Widełki orientacyjnie: od ${min} do ${max} zł (PLN). To nie jest oferta; dokładną wycenę przygotowuje zespół.`;
  }

  const SKLEP = { project_goal: 'sklep' };
  const LOGIKA = { project_goal: 'sklep', custom_logic: true };
  const zLogika = (cytat: unknown) => ({ ...LOGIKA, cytaty: { custom_logic: cytat } });

  /** Czy cytat przy `custom_logic` przeszedł; wynik to zawsze pełna cena z odpowiedzią albo bez. */
  async function przeszedl(cytat: unknown, wiadomosci: Wiadomosci) {
    const t = await surowo(zLogika(cytat), wiadomosci);
    const tak = await cena(LOGIKA);
    if (t === tak) return true;
    expect(t).toBe((await cena(SKLEP)) + pominiete('custom_logic'));
    return false;
  }

  it('odpowiedź zmienia cenę (inaczej testy niżej nic nie mierzą)', async () => {
    expect(await cena(LOGIKA)).not.toBe(await cena(SKLEP));
  });

  it('K1: parametr `cytaty` jest w schemacie i nie trafia do walidacji wyceny', async () => {
    const n = await utworzPoliczWidelki({ db: makeDB().db });
    const { properties } = n.definicja.parameters as { properties: Record<string, unknown> };
    expect(properties.cytaty).toMatchObject({
      type: 'object',
      additionalProperties: { type: 'string' },
    });
    expect(n.definicja.description).toContain('cytaty');
    expect(await surowo({ ...SKLEP, cytaty: { custom_logic: 'x' } })).toBe(await cena(SKLEP));
  });

  it.each([
    ['dosłownie', 'własna logika', 'Potrzebna własna logika rabatów'],
    ['inna wielkość liter', 'Własna LOGIKA', 'potrzebna WŁASNA logika'],
    ['inna liczba odstępów', ' własna   logika ', 'potrzebna własna \n\t logika'],
    ['przed przecinkiem', 'logika', 'logika, rabaty'],
    ['w nawiasie', 'logika', '(logika)'],
    ['drugie wystąpienie jest całym słowem', 'b2', 'sklep b2b, a potem b2'],
    ['wystąpienia zachodzące na siebie', 'a a', 'xa a a'],
    ['cytat od znaku interpunkcji', '+ logika', 'sklep+ logika'],
  ])('K2: cytat przyjęty: %s', async (_n, cytat, tresc) => {
    expect(await przeszedl(cytat, gosc(tresc))).toBe(true);
  });

  it('K2: cytat z wcześniejszej wiadomości gościa też się liczy', async () => {
    expect(await przeszedl('własna logika', gosc('własna logika', 'ile to kosztuje?'))).toBe(true);
  });

  it.each([
    ['nie padł', 'własna logika', ['Ile kosztuje sklep internetowy?']],
    ['złożony z dwóch wiadomości', 'własna logika', ['własna', 'logika']],
    ['bez polskiej litery', 'wlasna logika', ['własna logika']],
    ['dłuższy niż wiadomość', 'własna logika rabatów', ['własna logika']],
  ])('K2: cytat odrzucony: %s', async (_n, cytat, tresci) => {
    expect(await przeszedl(cytat, gosc(...tresci))).toBe(false);
  });

  it('K2: bez cytatu wypada tylko ta odpowiedź, reszta liczy się dalej', async () => {
    const arg = {
      ...LOGIKA,
      features: ['konta'],
      cytaty: { custom_logic: 'własna logika' },
    };
    expect(await surowo(arg, gosc('własna logika'))).toBe(
      (await cena(LOGIKA)) + pominiete('features'),
    );
  });

  it.each([
    ['3 języki', true],
    ['trzy języki', true],
    ['w trzech językach', true],
    ['obu językach', true],
    ['three languages', true],
    ['po polsku i angielsku', false],
    ['ten sklep w językach', false],
    ['kilka języków', false],
    ['języki stopniowo', false],
  ])('K3: languages z cytatem „%s”: liczone = %s', async (cytat, liczone) => {
    const arg = { ...SKLEP, languages: 3, cytaty: { languages: cytat } };
    const t = await surowo(arg, gosc(`Sklep: ${cytat}.`));
    expect(t).toContain('Widełki orientacyjnie');
    expect(t.endsWith(pominiete('languages'))).toBe(!liczone);
  });

  it.each([
    ['150 podstron', true],
    ['sto pięćdziesiąt podstron', true],
    ['dużo podstron', false],
  ])('K3: views_count z cytatem „%s”: liczone = %s', async (cytat, liczone) => {
    const z = { ...SKLEP, views_count: 150 };
    expect(await cena(z)).not.toBe(await cena(SKLEP));
    expect(await surowo({ ...z, cytaty: { views_count: cytat } }, gosc(cytat))).toBe(
      liczone ? await cena(z) : (await cena(SKLEP)) + pominiete('views_count'),
    );
  });

  it('K4: dopisek ma same kody pytań, w kolejności z bazy', async () => {
    const t = await surowo(
      {
        note: 'ZMYSLONA-UWAGA',
        features: ['konta'],
        ...LOGIKA,
        cytaty: { note: 'ZMYSLONY-CYTAT', features: 'INNY-ZMYSLONY' },
      },
      gosc('Ile kosztuje sklep internetowy?'),
    );
    expect(t).toBe((await cena(SKLEP)) + pominiete('custom_logic', 'features', 'note'));
    expect(t).not.toMatch(/ZMYSLON|konta/);
  });

  it('K4: `null` to brak odpowiedzi, nie odpowiedź pominięta', async () => {
    expect(await surowo({ ...SKLEP, custom_logic: null }, gosc('x'))).toBe(await cena(SKLEP));
  });

  const PYTANIE = 'Ile kosztuje sklep internetowy?';
  const ZGADYWANE: object[] = [
    { custom_logic: true },
    { custom_logic: false },
    { views_count: 20 },
    { views_count: 50 },
    { views_count: 150 },
    { views_count: 500 },
    { views_count: 999 },
    { views_count: '50' },
    { languages: 1 },
    { languages: 3 },
    { languages: 0 },
    { features: ['konta'] },
    { features: ['blog', 'konta'] },
    { features: [] },
    { features: ['obca'] },
    { note: 'dane wrażliwe' },
    { custom_logic: true, views_count: 150 },
    { custom_logic: true, features: ['konta'] },
    { views_count: 150, languages: 2, features: ['konta'] },
    { custom_logic: true, views_count: 500, languages: 20, features: ['konta'], note: 'x' },
    { custom_logic: true, cytaty: { custom_logic: 'logują się klienci' } },
    { views_count: 150, cytaty: { views_count: '150 podstron' } },
    { views_count: 150, cytaty: { views_count: 'sklep internetowy' } },
    { features: ['konta'], cytaty: { custom_logic: PYTANIE } },
  ];

  it('K5: pytanie bez szczegółów daje zawsze wynik samego celu', async () => {
    expect(ZGADYWANE.length).toBeGreaterThanOrEqual(20);
    const sam = await surowo(SKLEP, gosc(PYTANIE));
    expect(sam).toBe(await cena(SKLEP));
    for (const zgadywane of ZGADYWANE) {
      const t = await surowo({ ...SKLEP, ...zgadywane }, gosc(PYTANIE));
      expect(t.startsWith(`${sam} Pominięte, bo gość tego nie podał: `)).toBe(true);
    }
  });

  it.each([
    [50, 3],
    [150, 3],
  ])('K6: „sklep, %i podstron, %i języki” liczy się jak dotąd', async (views, languages) => {
    const answers = { ...SKLEP, views_count: views, languages };
    const cytaty = { views_count: `${views} podstron`, languages: `${languages} języki` };
    const t = await surowo(
      { ...answers, cytaty },
      gosc(`sklep, ${views} podstron, ${languages} języki`),
    );
    expect(t).toBe(await cena(answers));
  });

  it.each(['assistant', 'tool', 'system'])('K7: rola %s nie jest źródłem cytatów', async (role) => {
    const wiadomosci = [{ role, content: 'własna logika' }, ...gosc(PYTANIE)];
    expect(await przeszedl('własna logika', wiadomosci)).toBe(false);
  });

  it('K7: bez listy wiadomości wypadają wszystkie odpowiedzi poza celem', async () => {
    const arg = { ...zLogika('własna logika'), languages: 3 };
    expect(await surowo(arg)).toBe((await cena(SKLEP)) + pominiete('languages', 'custom_logic'));
    expect(await przeszedl('własna logika', [{ role: 'user', content: null }])).toBe(false);
  });

  it.each(['', '   \n ', '?!...', '-'])('atak 1: cytat bez litery i cyfry %j', async (cytat) => {
    expect(await przeszedl(cytat, gosc(`tak ${cytat} nie ?!... - `))).toBe(false);
  });

  it('atak 2: cytat z odpowiedzi asystenta', async () => {
    const wiadomosci = [
      ...gosc(PYTANIE),
      { role: 'assistant', content: 'Czy potrzebna jest własna logika?' },
      ...gosc('nie wiem'),
    ];
    expect(await przeszedl('własna logika', wiadomosci)).toBe(false);
  });

  it.each([
    ['b2', 'sklep b2b'],
    ['2b', 'sklep b2b'],
    ['logik', 'własną logikę'],
    ['ogika', 'logika'],
    ['konta', 'kontakt'],
    ['5', 'mam 50 pozycji'],
    ['a', 'ą'],
    ['ab', '\u{1D400}ab'],
    ['ab', 'ab\u{1D400}'],
  ])('atak 3: „%s” to tylko kawałek słowa w „%s”', async (cytat, tresc) => {
    expect(await przeszedl(cytat, gosc(tresc))).toBe(false);
  });

  it.each([
    ['tablica', ['własna logika']],
    ['napis', 'własna logika'],
    ['null', null],
    ['liczba', 7],
    ['brak', undefined],
    ['wartość liczbowa', { custom_logic: 1 }],
    ['wartość null', { custom_logic: null }],
    ['wartość tablica', { custom_logic: ['własna logika'] }],
    ['wartość obiekt', { custom_logic: { toString: 'własna logika' } }],
  ])('atak 4: cytaty jako %s: bez wyjątku, odpowiedź pominięta', async (_n, cytaty) => {
    const oczekiwane = (await cena(SKLEP)) + pominiete('custom_logic');
    logi.length = 0; // endpoint wzorcowy loguje swoje; liczą się tylko logi narzędzia
    expect(await surowo({ ...LOGIKA, cytaty }, gosc('własna logika 1'))).toBe(oczekiwane);
    expect(logi).toEqual([]);
  });

  it('atak 5: klucze __proto__ i constructor w cytatach', async () => {
    const cytaty = JSON.parse(
      '{"__proto__":{"custom_logic":"własna logika"},"constructor":"własna logika"}',
    );
    const t = await surowo({ ...LOGIKA, cytaty }, gosc('własna logika'));
    expect(t).toBe((await cena(SKLEP)) + pominiete('custom_logic'));
    expect(({} as Record<string, unknown>).custom_logic).toBeUndefined();
  });

  it.each(['w.*a', 'w.asna logika', '(własna|cudza)', '[a-z]+', '\\w+'])(
    'atak 6: znaki wyrażeń regularnych %s to zwykły tekst',
    async (cytat) => {
      expect(await przeszedl(cytat, gosc('własna logika'))).toBe(false);
      expect(await przeszedl(cytat, gosc(`piszę: ${cytat} i tyle`))).toBe(true);
    },
  );

  it.each([
    ['powtarzane słowo', 'a '.repeat(100_000), 'a '.repeat(50_000) + 'b'],
    ['powtarzana litera', 'a'.repeat(200_000), 'a'.repeat(100_000)],
    ['cytat krótszy o znak', 'a'.repeat(200_000), 'a'.repeat(199_999)],
  ])('atak 7: 200 kB (%s) poniżej 100 ms', async (_n, tresc, cytat) => {
    const db = zeSklepem();
    await surowo(SKLEP, [], db);
    const start = performance.now();
    const t = await surowo(zLogika(cytat), gosc(tresc), db);
    expect(performance.now() - start).toBeLessThan(100);
    expect(t).toContain(pominiete('custom_logic'));
  });

  it('atak 8: obcy kod w cytatach nie wraca do modelu ani do logu', async () => {
    const oczekiwane = (await cena(SKLEP)) + pominiete('custom_logic');
    const cytaty = { '<script>ZLY</script>': 'ZLY', custom_logic: 'ZLY-CYTAT', cytaty: 'ZLY' };
    logi.length = 0;
    expect(await surowo({ ...LOGIKA, cytaty }, gosc(PYTANIE))).toBe(oczekiwane);
    expect(logi).toEqual([]);
  });

  it.each([
    ['views_count', '50', '50 podstron'],
    ['languages', 99, '99 języków'],
    ['custom_logic', 'tak', 'własna logika'],
    ['features', ['obca'], 'konta klientów'],
  ])('atak 9: zła odpowiedź %s z dobrym cytatem = odmowa jak dotąd', async (kod, zla, cytat) => {
    const arg = { ...SKLEP, [kod]: zla, cytaty: { [kod]: cytat } };
    expect(await surowo(arg, gosc(cytat))).toBe(`${P} Zapytaj o: ${kod}.`);
  });

  it('atak 10: brak celu = prośba o cel jak dotąd', async () => {
    const cytaty = { custom_logic: 'własna logika' };
    const arg = { custom_logic: true, cytaty };
    expect(await surowo(arg, gosc('własna logika'))).toBe(`${P} Zapytaj o: project_goal.`);
    expect(await surowo(arg, gosc(PYTANIE))).toBe(
      `${P} Zapytaj o: project_goal.` + pominiete('custom_logic'),
    );
  });
});
