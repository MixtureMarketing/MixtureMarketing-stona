// Strażnik środowiska produkcji (scripts/ci-env-guard.mjs, MIX-1976): wgranie tylko gdy środowisko
// `production` wymaga akceptacji (recenzent), tylko z main, bez omijania przez adminów.
// Każda negatywna noga ma bliźniaka (dobre dane przechodzą).
import { describe, expect, it } from 'vitest';
import { main, ocena } from '../../scripts/ci-env-guard.mjs';

type Env = Record<string, unknown> & {
  protection_rules: Record<string, unknown>[];
  deployment_branch_policy: Record<string, unknown> | null;
};
const dobreEnv = (): Env => ({
  name: 'production',
  can_admins_bypass: false,
  protection_rules: [
    {
      type: 'required_reviewers',
      prevent_self_review: false,
      reviewers: [{ type: 'User', reviewer: { login: 'MixtureMarketing' } }],
    },
    { type: 'branch_policy' },
  ],
  deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
});
const dobrePolityki = () => ({
  total_count: 1,
  branch_policies: [{ name: 'main', type: 'branch' }],
});

describe('ci-env-guard: ocena', () => {
  it('poprawne ustawienia = brak naruszeń', () => {
    expect(ocena(dobreEnv(), dobrePolityki())).toEqual([]);
  });
  it.each<[string, (e: Env, p: { branch_policies: unknown[] }) => void, string]>([
    [
      'środowisko utworzone samo (bez reguł, admin omija)',
      (e, p) => {
        e.can_admins_bypass = true;
        e.protection_rules = [];
        e.deployment_branch_policy = null;
        p.branch_policies = [];
      },
      'brak reguły required_reviewers z recenzentem',
    ],
    [
      'admin omija regułę',
      (e) => (e.can_admins_bypass = true),
      'administratorzy mogą omijać reguły (can_admins_bypass)',
    ],
    [
      'brak can_admins_bypass w odpowiedzi',
      (e) => delete e.can_admins_bypass,
      'administratorzy mogą omijać reguły (can_admins_bypass)',
    ],
    [
      'reguła recenzentów bez recenzenta',
      (e) => (e.protection_rules[0].reviewers = []),
      'brak reguły required_reviewers z recenzentem',
    ],
    [
      'tylko wait_timer zamiast recenzenta',
      (e) => (e.protection_rules = [{ type: 'wait_timer', wait_timer: 5 }]),
      'brak reguły required_reviewers z recenzentem',
    ],
    [
      'wszystkie gałęzie',
      (e) => (e.deployment_branch_policy = null),
      'wdrożenia nie są ograniczone do wybranych gałęzi',
    ],
    [
      'gałęzie chronione zamiast listy',
      (e) =>
        (e.deployment_branch_policy = { protected_branches: true, custom_branch_policies: false }),
      'wdrożenia nie są ograniczone do wybranych gałęzi',
    ],
    [
      'polityka gałęzi z dev',
      (_e, p) => p.branch_policies.push({ name: 'dev', type: 'branch' }),
      'polityki gałęzi inne niż tylko main: ["main","dev"]',
    ],
    [
      'polityka gałęzi wzorzec *',
      (_e, p) => (p.branch_policies = [{ name: '*', type: 'branch' }]),
      'polityki gałęzi inne niż tylko main: ["*"]',
    ],
    [
      'polityka tagu main',
      (_e, p) => (p.branch_policies = [{ name: 'main', type: 'tag' }]),
      'polityki gałęzi inne niż tylko main: ["main"]',
    ],
    ['inna nazwa środowiska', (e) => (e.name = 'Production'), 'zła nazwa środowiska: "Production"'],
  ])('naruszenie: %s', (_n, f, oczekiwane) => {
    const e = dobreEnv();
    const p = dobrePolityki();
    f(e, p);
    expect(ocena(e, p)).toContain(oczekiwane);
  });
  it('brak danych = naruszenie', () => {
    expect(ocena(null, dobrePolityki())).toEqual(['brak danych środowiska']);
    expect(ocena(dobreEnv(), null)).toEqual(['brak listy polityk gałęzi']);
  });
});

describe('ci-env-guard: main (fetch wstrzyknięty)', () => {
  const odp = (mapa: Record<string, { ok: boolean; status: number; body: unknown }>) => {
    const adresy: string[] = [];
    const naglowki: Record<string, string>[] = [];
    const fetchFn = (async (url: string, o: { headers: Record<string, string> }) => {
      adresy.push(url);
      naglowki.push(o.headers);
      const k = url.endsWith('/deployment-branch-policies') ? 'pol' : 'env';
      const r = mapa[k];
      return { ok: r.ok, status: r.status, json: async () => r.body };
    }) as never;
    return { fetchFn, adresy, naglowki };
  };
  const uruchom = async (
    mapa: Parameters<typeof odp>[0],
    env: Record<string, string> = {
      GITHUB_REPOSITORY: 'MixtureMarketing/MixtureMarketing-stona',
      GITHUB_TOKEN: 't',
    },
  ) => {
    const o = odp(mapa);
    const log: string[] = [];
    const rc = await main({
      env,
      fetchFn: o.fetchFn,
      log: (s: string) => log.push(s),
      blad: (s: string) => log.push(s),
    });
    return { rc, log: log.join('\n'), ...o };
  };
  const ok = {
    env: { ok: true, status: 200, body: dobreEnv() },
    pol: { ok: true, status: 200, body: dobrePolityki() },
  };

  it('dobre ustawienia = rc 0, właściwe adresy i token', async () => {
    const r = await uruchom(ok);
    expect(r.rc).toBe(0);
    expect(r.adresy).toEqual([
      'https://api.github.com/repos/MixtureMarketing/MixtureMarketing-stona/environments/production',
      'https://api.github.com/repos/MixtureMarketing/MixtureMarketing-stona/environments/production/deployment-branch-policies',
    ]);
    expect(r.naglowki[0].Authorization).toBe('Bearer t');
  });
  it('środowiska brak (404) = rc 1', async () => {
    const r = await uruchom({ ...ok, env: { ok: false, status: 404, body: {} } });
    expect(r.rc).toBe(1);
    expect(r.log).toMatch(/ODMOWA: błąd odczytu: HTTP 404/);
  });
  it('polityki niedostępne (403) = rc 1', async () => {
    const r = await uruchom({ ...ok, pol: { ok: false, status: 403, body: {} } });
    expect(r.rc).toBe(1);
  });
  it('admin omija = rc 1 z linią powodu', async () => {
    const e = dobreEnv();
    e.can_admins_bypass = true;
    const r = await uruchom({ ...ok, env: { ok: true, status: 200, body: e } });
    expect(r.rc).toBe(1);
    expect(r.log).toMatch(/can_admins_bypass/);
  });
  it.each(['', 'a/b/c', 'x y/z', '../x', 'a/..', 'a/.'])(
    'złe GITHUB_REPOSITORY %j = rc 1 bez zapytań',
    async (repo) => {
      const r = await uruchom(ok, { GITHUB_REPOSITORY: repo });
      expect(r.rc).toBe(1);
      expect(r.adresy).toEqual([]);
    },
  );
});
