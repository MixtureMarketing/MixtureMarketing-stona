// MIX-2195 (uwaga Jakuba LEA-17): odpowiedzi kalkulatora w opisie zadania LEA po polsku.
// Źródło etykiet: tabela est_questions z seeda migrations/seed/questions.sql (to samo co kalkulator).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  opisZadania,
  pytaniaZWierszy,
  wczytajPytania,
  zglosLead,
  type LeadRow,
  type LinearEnv,
  type PytaniaKalkulatora,
} from './_linear';
import { d1Sqlite } from '../../tests/helpers/d1Sqlite';
import { createFakeKV } from '../../tests/helpers/fakeD1';

type Json = Record<string, unknown>;
const MIGRACJE = [
  '0001_init.sql',
  '0002_leads_add_source_company.sql',
  '0009_leads_updated_at.sql',
  '0010_linear_leady.sql',
];
const PYTANIA_SQL = ['0003_estimation_core.sql', 'seed/questions.sql'];

/** Odpowiedzi jak w LEA-17 (klucze z publicznego kalkulatora). */
const ODPOWIEDZI_LEA17 = {
  project_goal: 'sklep',
  languages: 2,
  views_count: 12,
  users_type: 'klienci',
  downtime_tolerance: 'nic',
  sensitive_data: false,
  custom_logic: true,
  frontend_headless: false,
};

const lead = (answers: Json, over: Partial<LeadRow> = {}): LeadRow => ({
  id: 'id-2195',
  email: 'jan.kowalski@firma.pl',
  name: 'Jan Kowalski',
  phone: '+48 600 100 200',
  source: 'calculator',
  details: JSON.stringify({ priceRange: { min: 8000, max: 15000 }, answers }),
  ...over,
});

/** Linie sekcji „Odpowiedzi kalkulatora” (do pierwszej pustej linii). */
function sekcja(opis: string): string[] {
  const l = opis.split('\n');
  const i = l.indexOf('**Odpowiedzi kalkulatora:**');
  expect(i).toBeGreaterThanOrEqual(0);
  const out: string[] = [];
  for (const x of l.slice(i + 1)) {
    if (x === '') break;
    out.push(x);
  }
  return out;
}

async function pytaniaZSeeda(): Promise<PytaniaKalkulatora> {
  const { DB } = d1Sqlite(PYTANIA_SQL);
  return wczytajPytania({ DB } as unknown as LinearEnv, 'id-t');
}

let logi: string[] = [];
let opisy: string[] = [];
let komentarze: string[] = [];

beforeEach(() => {
  logi = [];
  opisy = [];
  komentarze = [];
  for (const k of ['log', 'warn', 'error', 'info'] as const) {
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => {
      logi.push(a.map((x) => String(x)).join(' '));
    });
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { operationName: string; variables: Json };
      const input = (body.variables.input ?? {}) as Json;
      const data: Record<string, unknown> = {
        Etykiety: {
          team: {
            id: 'team-1',
            key: 'LEA',
            labels: { nodes: [{ id: 'lab-k', name: 'kalkulator' }] },
          },
        },
        KlientUpsert: {
          customerUpsert: { success: true, customer: { id: 'c-1', name: 'firma.pl' } },
        },
        ZadanieUtworz: {
          issueCreate: {
            success: true,
            issue: { id: input.id, identifier: 'LEA-99', url: 'https://linear.app/x/issue/LEA-99' },
          },
        },
        ProsbaKlienta: { customerNeedCreate: { success: true, need: { id: 'n-1' } } },
        Komentarz: { commentCreate: { success: true, comment: { id: 'k-1' } } },
      };
      if (body.operationName === 'ZadanieUtworz') opisy.push(String(input.description));
      if (body.operationName === 'Komentarz') komentarze.push(String(input.body));
      return new Response(JSON.stringify({ data: data[body.operationName] ?? { issue: null } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('MIX-2195: odpowiedzi kalkulatora po polsku', () => {
  it('K3: odpowiedzi jak w LEA-17 — bez kluczy snake_case i bez true/false', async () => {
    const pytania = await pytaniaZSeeda();
    const s = sekcja(opisZadania(lead(ODPOWIEDZI_LEA17), pytania));
    expect(s).toHaveLength(8);
    const tekst = s.join('\n');
    for (const k of Object.keys(ODPOWIEDZI_LEA17)) expect(tekst).not.toContain(k);
    expect(tekst).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
    expect(tekst).not.toMatch(/\btrue\b|\bfalse\b/);
    expect(s).toContain('- Co się dzieje, gdy system stoi godzinę? Nic');
    expect(s).toContain('- Czy przetwarzamy dane wrażliwe/płatnicze poza bramką? nie');
    expect(s).toContain(
      '- Czy projekt wymaga nietypowej logiki biznesowej poza standardem platformy? tak',
    );
    expect(s).toContain(
      '- Czy zależy Wam na nowoczesnym, dopracowanym wrażeniu i bardzo płynnym działaniu strony? nie',
    );
    expect(s).toContain('- Co ma robić projekt? Sklep internetowy');
    expect(s).toContain('- Kto się loguje? Klienci sklepu');
    expect(s).toContain('- Ile wersji językowych? 2');
  });

  it('K2: lista = polskie etykiety po przecinku; „nie wiem” słowami', async () => {
    const pytania = await pytaniaZSeeda();
    const s = sekcja(
      opisZadania(
        lead({ stock_source: ['recznie', 'erp'], users_type: { unknown: true } }),
        pytania,
      ),
    );
    expect(s).toEqual([
      '- Skąd produkty i stany magazynowe? Ręcznie, ERP',
      '- Kto się loguje? nie wiem',
    ]);
  });

  it('(−) K2: nieznany klucz → linia surowa jak dziś; nieznana opcja → wartość surowa', async () => {
    const pytania = await pytaniaZSeeda();
    const s = sekcja(
      opisZadania(
        lead({
          stare_pytanie: 'cos',
          stara_flaga: true,
          downtime_tolerance: 'opcja_usunieta',
          stock_source: ['erp', 'stara'],
        }),
        pytania,
      ),
    );
    expect(s).toEqual([
      '- stare_pytanie: cos',
      '- stara_flaga: true',
      '- Co się dzieje, gdy system stoi godzinę? opcja_usunieta',
      '- Skąd produkty i stany magazynowe? ERP, stara',
    ]);
  });

  it('(−) bez definicji pytań (pusta mapa) opis jak przed zmianą', () => {
    const s = sekcja(opisZadania(lead({ sensitive_data: false, moduly: ['a', 'b'] })));
    expect(s).toEqual(['- sensitive_data: false', '- moduly: ["a","b"]']);
  });

  it('(−) K3: etykiety przechodzą przez czysc (|, <, znaki sterujące)', () => {
    const pytania = pytaniaZWierszy([
      {
        code: 'q',
        text: 'Pyt|anie <b>\nx?',
        answer_type: 'select',
        options_json: '[{"value":"a","label":"Opc|ja <script>"}]',
      },
    ]);
    const s = sekcja(opisZadania(lead({ q: 'a' }), pytania));
    expect(s).toEqual(['- Pyt\\|anie &lt;b&gt; x? Opc\\|ja &lt;script&gt;']);
  });

  it('(−) pytaniaZWierszy: zły JSON opcji i złe wiersze bez wyjątku', () => {
    const p = pytaniaZWierszy([
      null,
      { code: 1, text: 'x' },
      { code: 'pusty', text: '  ' },
      { code: 'zly', text: 'Zły JSON', answer_type: 'select', options_json: '{nie json' },
    ]);
    expect([...p.keys()]).toEqual(['zly']);
    expect(sekcja(opisZadania(lead({ zly: 'a' }), p))).toEqual(['- Zły JSON: a']);
  });

  it('zglosLead: zadanie z kalkulatora ma polskie odpowiedzi (D1 z seedem pytań)', async () => {
    const { DB, db } = d1Sqlite([...MIGRACJE, ...PYTANIA_SQL]);
    const env = {
      DB,
      CACHE: createFakeKV(),
      LINEAR_API_KEY: 'klucz-testowy',
      LINEAR_TEAM_LEADY_ID: 'team-1',
    } as unknown as LinearEnv;
    const l = lead(ODPOWIEDZI_LEA17, { id: '00000000-0000-4000-8000-000000002195' });
    db.prepare(
      'INSERT INTO leads (id, email, name, phone, details, source, current_step) VALUES (?,?,?,?,?,?,1)',
    ).run(l.id, l.email, l.name ?? null, l.phone ?? null, l.details ?? null, 'calculator');
    await zglosLead(env, l.id);
    expect(opisy).toHaveLength(1);
    const s = sekcja(opisy[0]);
    expect(s).toContain('- Co się dzieje, gdy system stoi godzinę? Nic');
    expect(s.join('\n')).not.toMatch(/\btrue\b|\bfalse\b|downtime_tolerance/);
  });

  it('zglosLead: drugi lead z tego adresu (komentarz w zadaniu) też po polsku', async () => {
    const { DB, db } = d1Sqlite([...MIGRACJE, ...PYTANIA_SQL]);
    const env = {
      DB,
      CACHE: createFakeKV(),
      LINEAR_API_KEY: 'klucz-testowy',
      LINEAR_TEAM_LEADY_ID: 'team-1',
    } as unknown as LinearEnv;
    for (const id of [
      '00000000-0000-4000-8000-000000002197',
      '00000000-0000-4000-8000-000000002198',
    ]) {
      const l = lead(ODPOWIEDZI_LEA17, { id });
      db.prepare(
        'INSERT INTO leads (id, email, name, phone, details, source, current_step) VALUES (?,?,?,?,?,?,1)',
      ).run(l.id, l.email, l.name ?? null, l.phone ?? null, l.details ?? null, 'calculator');
      await zglosLead(env, l.id);
    }
    expect(opisy).toHaveLength(1);
    expect(komentarze).toHaveLength(1);
    const s = sekcja(komentarze[0]);
    expect(s).toContain('- Czy przetwarzamy dane wrażliwe/płatnicze poza bramką? nie');
    expect(s.join('\n')).not.toMatch(/\btrue\b|\bfalse\b|sensitive_data/);
  });

  it('(−) zglosLead: brak tabeli pytań w D1 → lead wysłany z surowymi liniami, log bez treści', async () => {
    const { DB, db } = d1Sqlite(MIGRACJE);
    const env = {
      DB,
      CACHE: createFakeKV(),
      LINEAR_API_KEY: 'klucz-testowy',
      LINEAR_TEAM_LEADY_ID: 'team-1',
    } as unknown as LinearEnv;
    const l = lead({ sensitive_data: false }, { id: '00000000-0000-4000-8000-000000002196' });
    db.prepare(
      'INSERT INTO leads (id, email, name, phone, details, source, current_step) VALUES (?,?,?,?,?,?,1)',
    ).run(l.id, l.email, l.name ?? null, l.phone ?? null, l.details ?? null, 'calculator');
    await zglosLead(env, l.id);
    expect(opisy).toHaveLength(1);
    expect(sekcja(opisy[0])).toEqual(['- sensitive_data: false']);
    expect(logi.some((x) => x.includes('pytania-kalkulatora-niedostepne'))).toBe(true);
    expect(logi.join('\n')).not.toContain('jan.kowalski');
    const w = db.prepare('SELECT stan FROM linear_leady WHERE lead_id = ?').get(l.id) as {
      stan: string;
    };
    expect(w.stan).toBe('wyslany');
  });
});
