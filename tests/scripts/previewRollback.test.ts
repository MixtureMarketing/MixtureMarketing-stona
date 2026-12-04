// MIX-2726 (K3, K4): decyzja wycofania Preview i alarm (scripts/preview-rollback.mjs). Bez sieci.
// Zasada: wycofanie tylko do biegu success na dev (push/dispatch), innego SHA, z żywym dist-preview;
// brak pewnego kandydata albo błąd API = odmowa (nigdy zgadywanie). Alarm kończy bieg czerwono.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as mod from '../../scripts/preview-rollback.mjs';

type Bieg = Record<string, unknown>;
type Decyzja = { ok: boolean; runId?: string; sha?: string; powod?: string };
const wybierz = mod.wybierz as unknown as (o: {
  biegi: unknown;
  runId: unknown;
  sha: unknown;
  pobierzArtefakty: (id: unknown) => Promise<unknown>;
}) => Promise<Decyzja>;
const trescAlarmu = mod.trescAlarmu as unknown as (o: Record<string, unknown>) => string;
const wyslijAlarm = mod.wyslijAlarm as unknown as (o: Record<string, unknown>) => Promise<{
  akcja: string;
  numer: number;
}>;
const { ALARM_TYTUL, kandydaci, maArtefakt } = mod;
const cmdAlarm = mod.cmdAlarm as unknown as (
  env: Record<string, string>,
  fetchImpl: unknown,
) => Promise<number>;

const ROOT = path.resolve(__dirname, '../..');
const SHA = (c: string) => c.repeat(40);
const TERAZ = SHA('a');
const RUN = 900;

const bieg = (id: number, sha: string, dzien: number, extra: Bieg = {}): Bieg => ({
  id,
  head_sha: sha,
  head_branch: 'dev',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  created_at: `2026-12-0${dzien}T10:00:00Z`,
  ...extra,
});
const zyweArt = [{ name: 'dist-preview', expired: false }];
const art = (mapa: Record<number, unknown>) => async (id: unknown) => mapa[Number(id)] ?? zyweArt;

describe('preview-rollback: wybór ostatniej zielonej wersji', () => {
  it('ścieżka zielona: najnowszy bieg success na dev z artefaktem', async () => {
    const biegi = [bieg(1, SHA('1'), 1), bieg(3, SHA('3'), 3), bieg(2, SHA('2'), 2)];
    const r = await wybierz({ biegi, runId: RUN, sha: TERAZ, pobierzArtefakty: art({}) });
    expect(r).toEqual({ ok: true, runId: '3', sha: SHA('3') });
  });
  it('pomija bieg bieżący i bieg z tym samym SHA (re-run czerwonej wersji)', async () => {
    const biegi = [bieg(RUN, SHA('4'), 4), bieg(5, TERAZ, 5), bieg(2, SHA('2'), 2)];
    const r = await wybierz({ biegi, runId: RUN, sha: TERAZ, pobierzArtefakty: art({}) });
    expect(r.sha).toBe(SHA('2'));
  });
  it.each<[string, Bieg]>([
    ['failure', { conclusion: 'failure' }],
    ['cancelled', { conclusion: 'cancelled' }],
    ['w toku', { status: 'in_progress', conclusion: null }],
    ['inna gałąź', { head_branch: 'main' }],
    ['gałąź Dev (wielkość liter)', { head_branch: 'Dev' }],
    ['pull_request', { event: 'pull_request' }],
    ['schedule', { event: 'schedule' }],
    ['złe SHA', { head_sha: 'abc' }],
  ])('pomija bieg: %s', async (_n, zmiana) => {
    const biegi = [bieg(7, SHA('7'), 7, zmiana), bieg(2, SHA('2'), 2)];
    const r = await wybierz({ biegi, runId: RUN, sha: TERAZ, pobierzArtefakty: art({}) });
    expect(r.sha).toBe(SHA('2'));
  });
  it('pomija bieg z przeterminowanym albo innym artefaktem', async () => {
    const biegi = [bieg(4, SHA('4'), 4), bieg(3, SHA('3'), 3), bieg(2, SHA('2'), 2)];
    const r = await wybierz({
      biegi,
      runId: RUN,
      sha: TERAZ,
      pobierzArtefakty: art({
        4: [{ name: 'dist-preview', expired: true }],
        3: [{ name: 'dist-production', expired: false }],
      }),
    });
    expect(r.sha).toBe(SHA('2'));
  });
  it('brak zielonych biegów = odmowa z powodem', async () => {
    const r = await wybierz({
      biegi: [bieg(2, SHA('2'), 2, { conclusion: 'failure' })],
      runId: RUN,
      sha: TERAZ,
      pobierzArtefakty: art({}),
    });
    expect(r.ok).toBe(false);
    expect(r.powod).toContain('brak poprzedniej zielonej wersji');
  });
  it('żaden kandydat bez artefaktu = odmowa', async () => {
    const r = await wybierz({
      biegi: [bieg(2, SHA('2'), 2)],
      runId: RUN,
      sha: TERAZ,
      pobierzArtefakty: art({ 2: [] }),
    });
    expect(r.ok).toBe(false);
    expect(r.powod).toContain('żywego artefaktu');
  });
  it('błąd API artefaktów = odmowa (nie przeskakuje do starszej wersji)', async () => {
    const r = await wybierz({
      biegi: [bieg(3, SHA('3'), 3), bieg(2, SHA('2'), 2)],
      runId: RUN,
      sha: TERAZ,
      pobierzArtefakty: async (id) => {
        if (Number(id) === 3) throw new Error('HTTP 502');
        return zyweArt;
      },
    });
    expect(r.ok).toBe(false);
    expect(r.powod).toContain('HTTP 502');
  });
  it.each([
    ['brak SHA', { sha: '' }],
    ['złe SHA', { sha: 'xyz' }],
    ['brak id biegu', { runId: '' }],
  ])('%s = odmowa', async (_n, z) => {
    const r = await wybierz({
      biegi: [bieg(2, SHA('2'), 2)],
      runId: RUN,
      sha: TERAZ,
      pobierzArtefakty: art({}),
      ...z,
    });
    expect(r.ok).toBe(false);
  });
  it('biegi nie-tablica = brak kandydatów', () => {
    expect(kandydaci(null, { runId: RUN, sha: TERAZ })).toEqual([]);
    expect(maArtefakt(undefined)).toBe(false);
  });
});

describe('preview-rollback: treść alarmu', () => {
  const smoke = {
    ok: false,
    wyniki: [
      { nazwa: '/', ok: true },
      { nazwa: '/wycena/', ok: false, powod: 'HTTP 500' },
    ],
  };
  const baza = {
    sha: TERAZ,
    runUrl: 'https://github.com/o/r/actions/runs/1',
    smoke,
    wyborOutcome: 'success',
    wyborSha: SHA('2'),
    wycofanieOutcome: 'success',
    smokePoOutcome: 'success',
  };
  it('udane wycofanie: SHA, bieg, czerwona trasa i wynik wycofania', () => {
    const t = trescAlarmu(baza);
    expect(t).toContain('`aaaaaaa`');
    expect(t).toContain('https://github.com/o/r/actions/runs/1');
    expect(t).toContain('- CZERWONY `/wycena/`: HTTP 500');
    expect(t).toContain('OK: Preview wrócił do 2222222');
  });
  it.each([
    [{ wyborOutcome: 'failure' }, 'NIEUDANE: nie wybrano'],
    [{ wyborOutcome: 'cancelled' }, 'NIEUDANE: nie wybrano'],
    [{ wycofanieOutcome: 'failure' }, 'NIEUDANE: ponowne wgranie 2222222'],
    [{ wycofanieOutcome: 'skipped' }, 'NIEUDANE: ponowne wgranie'],
    [{ smokePoOutcome: 'failure' }, 'test dymny po wycofaniu NIE jest zielony'],
    [{ smokePoOutcome: '' }, 'test dymny po wycofaniu NIE jest zielony'],
  ])('wycofanie nieudane/niepełne %j', (z, oczek) => {
    const t = trescAlarmu({ ...baza, ...z });
    expect(t).toContain(oczek);
    expect(t).not.toContain('OK: Preview wrócił');
  });
  // MIX-2822 (K2): wycofanie nieuruchomione to nie „Wycofanie: NIEUDANE”.
  it.each([[''], ['skipped'], [undefined]])(
    'wybór wersji nieuruchomiony (%j): NIE URUCHOMIONE, bez NIEUDANE',
    (wyborOutcome) => {
      const t = trescAlarmu({ ...baza, wyborOutcome, wycofanieOutcome: '', smokePoOutcome: '' });
      expect(t).toContain('**Wycofanie:** NIE URUCHOMIONE');
      expect(t).not.toContain('NIEUDANE');
      expect(t).not.toContain('OK: Preview wrócił');
    },
  );
  it('brak raportu testu nie psuje alarmu', () => {
    expect(trescAlarmu({ ...baza, smoke: null })).toContain('(brak raportu testu dymnego)');
  });
});

describe('preview-rollback: wysyłka alarmu (GitHub Issues)', () => {
  const atrapa = (otwarte: unknown[], status = 200) => {
    const wyw: { url: string; method: string; body?: string }[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      wyw.push({ url, method: String(init.method), body: init.body as string | undefined });
      if (status !== 200) return new Response('x', { status });
      if (init.method === 'GET') return new Response(JSON.stringify(otwarte), { status: 200 });
      return new Response(JSON.stringify({ number: 77 }), { status: 201 });
    };
    return { fetchImpl, wyw };
  };
  it('otwarte zgłoszenie o tym tytule = komentarz', async () => {
    const a = atrapa([
      { number: 5, title: ALARM_TYTUL },
      { number: 6, title: ALARM_TYTUL, pull_request: {} },
    ]);
    const r = await wyslijAlarm({ repo: 'o/r', token: 't', tresc: 'x', fetchImpl: a.fetchImpl });
    expect(r).toEqual({ akcja: 'komentarz', numer: 5 });
    expect(a.wyw[1].url).toBe('https://api.github.com/repos/o/r/issues/5/comments');
  });
  it('brak otwartego = nowe zgłoszenie z tytułem alarmu', async () => {
    const a = atrapa([{ number: 1, title: 'inne' }]);
    const r = await wyslijAlarm({ repo: 'o/r', token: 't', tresc: 'x', fetchImpl: a.fetchImpl });
    expect(r).toEqual({ akcja: 'nowe', numer: 77 });
    expect(JSON.parse(a.wyw[1].body!).title).toBe(ALARM_TYTUL);
  });
  it('błąd API = wyjątek (wołający kończy rc 2)', async () => {
    const a = atrapa([], 403);
    await expect(
      wyslijAlarm({ repo: 'o/r', token: 't', tresc: 'x', fetchImpl: a.fetchImpl }),
    ).rejects.toThrow('HTTP 403');
  });
  const alarmEnv = { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: TERAZ };
  // MIX-2822 (K2): treść alarmu z testów nie trafia do logu kroku „Unit Tests” w CI (bieg 47394432911
  // drukował tam „**Wycofanie:** NIEUDANE” przy zielonym teście dymnym); wyjście przechwycone i sprawdzone.
  let log: string[] = [];
  beforeEach(() => {
    log = [];
    const zbierz = (...a: unknown[]) => void log.push(a.map(String).join(' '));
    vi.spyOn(console, 'log').mockImplementation(zbierz);
    vi.spyOn(console, 'error').mockImplementation(zbierz);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('alarm wysłany: rc 1 (bieg czerwony także po udanym wycofaniu)', async () => {
    const a = atrapa([]);
    expect(await cmdAlarm({ ...alarmEnv, WYBOR_OUTCOME: 'success' }, a.fetchImpl)).toBe(1);
    expect(a.wyw.map((w) => w.method)).toEqual(['GET', 'POST']);
    expect(log.join('\n')).toContain('alarm: wysłany (nowe, zgłoszenie #77)');
  });
  it('alarm niewysłany (błąd API): rc 2', async () => {
    expect(await cmdAlarm(alarmEnv, atrapa([], 500).fetchImpl)).toBe(2);
    const l = log.join('\n');
    expect(l).toContain('alarm: NIEWYSŁANY: GitHub API GET /repos/o/r/issues -> HTTP 500');
    expect(l).toContain('**Wycofanie:** NIE URUCHOMIONE');
    expect(l).not.toContain('NIEUDANE');
  });
});

describe('preview-rollback: CLI', () => {
  const uruchom = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, ['scripts/preview-rollback.mjs', ...args], {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? '', ...env },
      encoding: 'utf8',
      timeout: 20000,
    });
  it('bez polecenia: rc 64', () => {
    expect(uruchom([], {}).status).toBe(64);
  });
  it('wybierz bez tokenu: rc 1 (odmowa, bez wyjścia run_id)', () => {
    const r = uruchom(['wybierz'], {});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('rollback: ODMOWA');
    expect(r.stdout).not.toContain('run_id=');
  });
  it('alarm bez tokenu: rc 2 (alarm niewysłany), treść w logu', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'm2726-'));
    const p = path.join(d, 'smoke.json');
    fs.writeFileSync(
      p,
      JSON.stringify({ ok: false, wyniki: [{ nazwa: '/', ok: false, powod: 'HTTP 500' }] }),
    );
    const r = uruchom(['alarm'], { SMOKE_RAPORT: p, GITHUB_SHA: TERAZ, WYBOR_OUTCOME: 'failure' });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('- CZERWONY `/`: HTTP 500');
    expect(r.stderr).toContain('alarm: NIEWYSŁANY');
  });
});
