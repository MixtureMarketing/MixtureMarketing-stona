#!/usr/bin/env node
// MIX-2726 (K3): decyzja wycofania Preview i alarm (job smoke-preview w .github/workflows/ci.yml).
//
//   node scripts/preview-rollback.mjs wybierz   -> do $GITHUB_OUTPUT: run_id=<id> i sha=<pełne SHA>
//       Poprzednia ZIELONA wersja Preview = najnowszy bieg workflow CI na gałęzi `dev` (push albo
//       workflow_dispatch) z wynikiem `success`, innym SHA niż bieżące i nieprzeterminowanym
//       artefaktem `dist-preview`. Bieg z czerwonym testem dymnym kończy się czerwono, więc nigdy
//       nie jest kandydatem. Brak kandydata albo błąd API = rc 1 z linią powodu (bez zgadywania).
//   node scripts/preview-rollback.mjs alarm     -> otwiera albo uzupełnia (komentarz) jedno otwarte
//       zgłoszenie GitHub o tytule ALARM_TYTUL. Kanał alarmu = GitHub Issues tego repo (token biegu
//       GITHUB_TOKEN z uprawnieniem issues: write; bez nowego sekretu). Zawsze kończy rc 1 po wysłaniu
//       (bieg ma być czerwony), rc 2 gdy alarmu nie udało się wysłać.
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SHA, GITHUB_SERVER_URL; dla alarmu też
// SMOKE_RAPORT, SMOKE_PO_RAPORT (pliki JSON z preview-smoke.mjs --raport), WYBOR_OUTCOME, WYBOR_SHA,
// WYCOFANIE_OUTCOME, SMOKE_PO_OUTCOME. Żaden sekret Cloudflare nie trafia do tego skryptu.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const GALAZ = 'dev';
export const ARTEFAKT = 'dist-preview';
export const WORKFLOW = 'ci.yml';
export const ZDARZENIA = new Set(['push', 'workflow_dispatch']);
export const ALARM_TYTUL = 'Alarm: Preview dev — czerwony test dymny po wgraniu';
export const MAX_KANDYDATOW = 10;
const SHA_RE = /^[0-9a-f]{40}$/;

/**
 * Kandydaci do wycofania (czysta funkcja). `biegi` = workflow_runs z API (dowolna kolejność).
 * Zwraca listę biegów od najnowszego, spełniających wszystkie warunki poza artefaktem.
 */
export function kandydaci(biegi, { runId, sha }) {
  return (Array.isArray(biegi) ? biegi : [])
    .filter(
      (b) =>
        b &&
        b.head_branch === GALAZ &&
        ZDARZENIA.has(b.event) &&
        b.status === 'completed' &&
        b.conclusion === 'success' &&
        String(b.id) !== String(runId) &&
        typeof b.head_sha === 'string' &&
        SHA_RE.test(b.head_sha) &&
        b.head_sha !== sha,
    )
    .sort(
      (a, b) =>
        Date.parse(b.created_at ?? 0) - Date.parse(a.created_at ?? 0) ||
        Number(b.id) - Number(a.id),
    );
}

/** Czy bieg ma żywy artefakt dist-preview (czysta funkcja; `artefakty` = lista z API). */
export function maArtefakt(artefakty) {
  return (Array.isArray(artefakty) ? artefakty : []).some(
    (a) => a && a.name === ARTEFAKT && a.expired === false,
  );
}

/**
 * Decyzja wycofania. `pobierzArtefakty(id)` zwraca listę artefaktów biegu (może rzucić = odmowa).
 * Zwraca {ok:true, runId, sha} albo {ok:false, powod}.
 */
export async function wybierz({ biegi, runId, sha, pobierzArtefakty }) {
  if (!SHA_RE.test(String(sha ?? ''))) return { ok: false, powod: 'brak albo złe bieżące SHA' };
  if (!runId) return { ok: false, powod: 'brak identyfikatora bieżącego biegu' };
  const lista = kandydaci(biegi, { runId, sha }).slice(0, MAX_KANDYDATOW);
  if (lista.length === 0)
    return { ok: false, powod: 'brak poprzedniej zielonej wersji Preview (bieg success na dev)' };
  for (const b of lista) {
    let art;
    try {
      art = await pobierzArtefakty(b.id);
    } catch (e) {
      return {
        ok: false,
        powod: `API artefaktów biegu ${b.id}: ${String(e?.message ?? e).slice(0, 120)}`,
      };
    }
    if (maArtefakt(art)) return { ok: true, runId: String(b.id), sha: b.head_sha };
  }
  return {
    ok: false,
    powod: `żaden z ${lista.length} zielonych biegów nie ma żywego artefaktu ${ARTEFAKT}`,
  };
}

const krotkie = (s) => (SHA_RE.test(String(s ?? '')) ? String(s).slice(0, 7) : '?');
const linijka = (s) =>
  String(s ?? '')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 200);

function opisSmoke(r) {
  if (!r) return '- (brak raportu testu dymnego)';
  const linie = [];
  if (r.powod) linie.push(`- CZERWONY: ${linijka(r.powod)}`);
  for (const w of Array.isArray(r.wyniki) ? r.wyniki : [])
    linie.push(
      `- ${w.ok === true ? 'OK' : 'CZERWONY'} \`${linijka(w.nazwa)}\`${w.ok === true ? '' : `: ${linijka(w.powod)}`}`,
    );
  return linie.length ? linie.join('\n') : '- (raport bez kontroli)';
}

/** Treść alarmu (czysta funkcja). Wynik wycofania liczony wprost z wyników kroków. */
export function trescAlarmu({
  sha,
  runUrl,
  smoke,
  wyborOutcome,
  wyborSha,
  wycofanieOutcome,
  smokePoOutcome,
  smokePo,
}) {
  let wycofanie;
  // MIX-2822 (K2): krok wyboru nieuruchomiony (pominięty albo brak wyniku) to nie „nieudane wycofanie”.
  if (!wyborOutcome || wyborOutcome === 'skipped')
    wycofanie = `NIE URUCHOMIONE: krok „Wybór wersji” nie był uruchamiany (wynik: ${wyborOutcome || 'brak'}); Preview nie został wycofany.`;
  else if (wyborOutcome !== 'success')
    wycofanie =
      'NIEUDANE: nie wybrano poprzedniej zielonej wersji (szczegóły w logu kroku „Wybór wersji”).';
  else if (wycofanieOutcome !== 'success')
    wycofanie = `NIEUDANE: ponowne wgranie ${krotkie(wyborSha)} nie powiodło się.`;
  else if (smokePoOutcome !== 'success')
    wycofanie = `WGRANO ${krotkie(wyborSha)}, ale test dymny po wycofaniu NIE jest zielony.`;
  else wycofanie = `OK: Preview wrócił do ${krotkie(wyborSha)}, test dymny po wycofaniu zielony.`;
  return [
    `Test dymny Preview (dev) był czerwony po wgraniu \`${krotkie(sha)}\`.`,
    '',
    `Bieg: ${runUrl}`,
    '',
    '**Wynik testu nowej wersji**',
    opisSmoke(smoke),
    '',
    `**Wycofanie:** ${wycofanie}`,
    ...(smokePo ? ['', '**Test dymny po wycofaniu**', opisSmoke(smokePo)] : []),
    '',
    'Zasada 6b (MIX-2724, MIX-2726). Procedura: docs/wdrozenie/preview-auto.md.',
  ].join('\n');
}

async function api(sciezka, { metoda = 'GET', cialo, token, fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(`https://api.github.com${sciezka}`, {
    method: metoda,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'mixture-ci-preview-rollback',
      ...(cialo ? { 'Content-Type': 'application/json' } : {}),
    },
    body: cialo ? JSON.stringify(cialo) : undefined,
  });
  if (!res.ok)
    throw new Error(`GitHub API ${metoda} ${sciezka.split('?')[0]} -> HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

function czytajJson(plik) {
  if (!plik) return null;
  try {
    return JSON.parse(fs.readFileSync(plik, 'utf8'));
  } catch {
    return null;
  }
}

/** Alarm: jedno otwarte zgłoszenie o stałym tytule; kolejne alarmy = komentarze. */
export async function wyslijAlarm({ repo, token, tresc, fetchImpl }) {
  const otwarte = await api(`/repos/${repo}/issues?state=open&per_page=100`, { token, fetchImpl });
  const jest = (Array.isArray(otwarte) ? otwarte : []).find(
    (i) => i && !i.pull_request && i.title === ALARM_TYTUL,
  );
  if (jest) {
    await api(`/repos/${repo}/issues/${jest.number}/comments`, {
      metoda: 'POST',
      cialo: { body: tresc },
      token,
      fetchImpl,
    });
    return { akcja: 'komentarz', numer: jest.number };
  }
  const nowe = await api(`/repos/${repo}/issues`, {
    metoda: 'POST',
    cialo: { title: ALARM_TYTUL, body: tresc },
    token,
    fetchImpl,
  });
  return { akcja: 'nowe', numer: nowe?.number };
}

async function cmdWybierz(env) {
  const {
    GITHUB_TOKEN: token,
    GITHUB_REPOSITORY: repo,
    GITHUB_RUN_ID: runId,
    GITHUB_SHA: sha,
  } = env;
  if (!token || !repo) throw new Error('brak GITHUB_TOKEN albo GITHUB_REPOSITORY');
  const dane = await api(
    `/repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=${GALAZ}&status=success&per_page=50`,
    { token },
  );
  const r = await wybierz({
    biegi: dane?.workflow_runs,
    runId,
    sha,
    pobierzArtefakty: async (id) =>
      (await api(`/repos/${repo}/actions/runs/${id}/artifacts?per_page=100`, { token }))?.artifacts,
  });
  if (!r.ok) {
    console.error(`rollback: ODMOWA: ${r.powod}`);
    return 1;
  }
  const out = `run_id=${r.runId}\nsha=${r.sha}\n`;
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, out);
  else process.stdout.write(out);
  console.log(`rollback: wybrano bieg ${r.runId} (SHA ${r.sha})`);
  return 0;
}

export async function cmdAlarm(env, fetchImpl = globalThis.fetch) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = env;
  const runUrl = `${env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  const tresc = trescAlarmu({
    sha: env.GITHUB_SHA,
    runUrl,
    smoke: czytajJson(env.SMOKE_RAPORT),
    wyborOutcome: env.WYBOR_OUTCOME,
    wyborSha: env.WYBOR_SHA,
    wycofanieOutcome: env.WYCOFANIE_OUTCOME,
    smokePoOutcome: env.SMOKE_PO_OUTCOME,
    smokePo: czytajJson(env.SMOKE_PO_RAPORT),
  });
  console.log(tresc);
  if (!token || !repo) {
    console.error('alarm: NIEWYSŁANY: brak GITHUB_TOKEN albo GITHUB_REPOSITORY');
    return 2;
  }
  try {
    const w = await wyslijAlarm({ repo, token, tresc, fetchImpl });
    console.log(`alarm: wysłany (${w.akcja}, zgłoszenie #${w.numer})`);
  } catch (e) {
    console.error(`alarm: NIEWYSŁANY: ${String(e?.message ?? e).slice(0, 160)}`);
    return 2;
  }
  return 1; // bieg z czerwonym testem dymnym kończy się czerwono także po udanym wycofaniu
}

async function main() {
  const cmd = process.argv[2];
  let rc;
  try {
    if (cmd === 'wybierz') rc = await cmdWybierz(process.env);
    else if (cmd === 'alarm') rc = await cmdAlarm(process.env);
    else {
      console.error('użycie: node scripts/preview-rollback.mjs wybierz|alarm');
      rc = 64;
    }
  } catch (e) {
    console.error(`rollback: ODMOWA: ${String(e?.message ?? e).slice(0, 160)}`);
    rc = cmd === 'alarm' ? 2 : 1;
  }
  process.exit(rc);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
