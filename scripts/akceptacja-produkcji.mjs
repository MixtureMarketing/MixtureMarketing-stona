#!/usr/bin/env node
// Akceptacja wdrożenia produkcji przez lidera (MIX-1976). Allowlista, fail-closed.
//
// Job `deploy-prod` w .github/workflows/ci.yml czeka w środowisku GitHub `production` na akceptację.
// Lider klika ją przez API (`pending_deployments`) WYŁĄCZNIE tym skryptem i tylko gdy:
//   - bieg to push na gałąź main workflow CI (.github/workflows/ci.yml) i czeka (status waiting),
//   - czekające wdrożenie dotyczy dokładnie środowiska `production` i konto może je zaakceptować,
//   - zadanie Linear ma tytuł „Wdrożenie: …” i należy do projektu strony (P-MIX-7),
//   - w zadaniu jest komentarz o treści dokładnie `TAK <SHA>` (pełne 40 znaków hex, małe litery)
//     od autora z allowlisty (id Linear Jakuba albo Karola, nie nazwa), a SHA = head_sha biegu,
//   - żaden komentarz z allowlisty nie mówi `NIE <to samo SHA>` (cofnięcie zgody).
// Każdy brak lub błąd = odmowa z linią powodu (rc 1). Bez --wykonaj tylko decyzja (próba na sucho).
//
// Użycie: node scripts/akceptacja-produkcji.mjs --bieg <run_id> --zadanie <MIX-nnn> [--wykonaj]
// Wymaga: `gh` z prawem do repo, zmienna LINEAR_API_KEY (nie jest wypisywana).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const REPO = 'MixtureMarketing/MixtureMarketing-stona';
export const SRODOWISKO = 'production';
export const WORKFLOW = '.github/workflows/ci.yml';
/** Projekt Linear „Strona mixturemarketing.pl i CRM” (P-MIX-7). */
export const PROJEKT_ID = '43787790-103d-4c86-9a4a-a0b6fc6bd0fa';
/** Autorzy, których `TAK <SHA>` zezwala na produkcję: id użytkowników Linear (nie nazwy). */
export const AUTORZY = Object.freeze({
  '75ee65b6-755d-4b6f-946f-d57f0dcb48ac': 'Jakub',
  '7c33b785-9cb1-446a-ac61-de5ac588ddb9': 'Karol',
});
export const PREFIKS_ZADANIA = 'Wdrożenie: ';

const SHA = /^[0-9a-f]{40}$/;
const TAK = /^TAK ([0-9a-f]{40})$/;
const NIE = /^NIE ([0-9a-f]{40})$/;
const maAutora = (id) =>
  typeof id === 'string' && Object.prototype.hasOwnProperty.call(AUTORZY, id);

/**
 * Czysta decyzja. Wejście: bieg (GET actions/runs/{id}), czekające wdrożenia
 * (GET actions/runs/{id}/pending_deployments), zadanie {identifier, title, projectId,
 * comments: [{body, userId}]}. Wynik: {ok: true, sha, srodowiska: [id], autor} albo
 * {ok: false, powod}.
 */
export function decyzja({ bieg, oczekujace, zadanie } = {}) {
  const odmowa = (powod) => ({ ok: false, powod });
  if (!bieg || typeof bieg !== 'object') return odmowa('brak danych biegu');
  const sha = bieg.head_sha;
  if (typeof sha !== 'string' || !SHA.test(sha))
    return odmowa(`head_sha biegu nie jest pełnym SHA (40 znaków hex): ${JSON.stringify(sha)}`);
  if (bieg.head_branch !== 'main')
    return odmowa(`bieg nie jest z gałęzi main: ${JSON.stringify(bieg.head_branch)}`);
  if (bieg.event !== 'push') return odmowa(`bieg nie jest pushem: ${JSON.stringify(bieg.event)}`);
  if (bieg.path !== WORKFLOW)
    return odmowa(`bieg nie jest workflow CI: ${JSON.stringify(bieg.path)}`);
  if (bieg.repository?.full_name !== REPO)
    return odmowa(`bieg z innego repo: ${JSON.stringify(bieg.repository?.full_name)}`);
  if (bieg.status !== 'waiting')
    return odmowa(`bieg nie czeka na akceptację (status ${JSON.stringify(bieg.status)})`);

  if (!Array.isArray(oczekujace) || oczekujace.length === 0)
    return odmowa('brak czekających wdrożeń w biegu');
  const srodowiska = [];
  for (const o of oczekujace) {
    if (o?.environment?.name !== SRODOWISKO)
      return odmowa(
        `czekające wdrożenie w innym środowisku: ${JSON.stringify(o?.environment?.name)}`,
      );
    if (o.current_user_can_approve !== true)
      return odmowa('konto nie może zaakceptować wdrożenia (current_user_can_approve)');
    if (!Number.isInteger(o.environment.id)) return odmowa('brak id środowiska');
    srodowiska.push(o.environment.id);
  }

  if (!zadanie || typeof zadanie !== 'object') return odmowa('brak danych zadania Linear');
  if (typeof zadanie.title !== 'string' || !zadanie.title.startsWith(PREFIKS_ZADANIA))
    return odmowa(`zadanie ${zadanie.identifier ?? '?'} nie jest zadaniem „Wdrożenie: …”`);
  if (zadanie.projectId !== PROJEKT_ID)
    return odmowa(`zadanie ${zadanie.identifier ?? '?'} spoza projektu strony (P-MIX-7)`);
  if (!Array.isArray(zadanie.comments)) return odmowa('brak komentarzy zadania');

  let autor = null;
  for (const k of zadanie.comments) {
    if (!k || typeof k.body !== 'string' || !maAutora(k.userId)) continue;
    const tresc = k.body.trim();
    const nie = NIE.exec(tresc);
    if (nie && nie[1] === sha) return odmowa(`cofnięcie zgody: NIE ${sha} od ${AUTORZY[k.userId]}`);
    const tak = TAK.exec(tresc);
    if (tak && tak[1] === sha) autor = AUTORZY[k.userId];
    // Fail-closed (MIX-1976 r2, F3): komentarz z allowlisty, który wspomina to SHA, a nie jest
    // dokładnie `TAK <SHA>` („nie <SHA>”, „NIE, wstrzymaj <SHA>”, TAK z dopiskiem) = odmowa.
    else if (tresc.toLowerCase().includes(sha))
      return odmowa(
        `niejednoznaczny komentarz ${AUTORZY[k.userId]} z SHA ${sha} (dozwolone tylko dokładnie „TAK ${sha}”)`,
      );
  }
  if (!autor)
    return odmowa(
      `brak komentarza „TAK ${sha}” od Jakuba albo Karola w zadaniu ${zadanie.identifier ?? '?'}`,
    );
  return { ok: true, sha, srodowiska, autor };
}

// ---------- warstwa zbierania danych (gh + Linear GraphQL); wstrzykiwalna w testach ----------

function ghApi(sciezka, { metoda = 'GET', wejscie } = {}) {
  const args = ['api', '-X', metoda, sciezka];
  if (wejscie !== undefined) args.push('--input', '-');
  const out = execFileSync('gh', args, {
    encoding: 'utf8',
    input: wejscie === undefined ? undefined : JSON.stringify(wejscie),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return JSON.parse(out);
}

export async function zadanieLinear(
  identyfikator,
  { klucz = process.env.LINEAR_API_KEY, fetchFn = fetch } = {},
) {
  if (!klucz) throw new Error('brak LINEAR_API_KEY');
  const zapytanie = `query($id: String!) { issue(id: $id) { identifier title project { id }
    comments(first: 250) { pageInfo { hasNextPage } nodes { body user { id } } } } }`;
  const r = await fetchFn('https://api.linear.app/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: klucz },
    body: JSON.stringify({ query: zapytanie, variables: { id: identyfikator } }),
  });
  if (!r.ok) throw new Error(`Linear HTTP ${r.status}`);
  const j = await r.json();
  const i = j?.data?.issue;
  if (!i) throw new Error(`brak zadania ${identyfikator} w Linear`);
  if (i.comments?.pageInfo?.hasNextPage) throw new Error('za dużo komentarzy (>250)');
  return {
    identifier: i.identifier,
    title: i.title,
    projectId: i.project?.id ?? null,
    comments: (i.comments?.nodes ?? []).map((n) => ({ body: n.body, userId: n.user?.id ?? null })),
  };
}

export function argumenty(argv) {
  const a = { wykonaj: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--wykonaj') a.wykonaj = true;
    else if (x === '--bieg') a.bieg = argv[++i];
    else if (x === '--zadanie') a.zadanie = argv[++i];
    else throw new Error(`nieznany argument ${JSON.stringify(x)}`);
  }
  if (!/^[0-9]{1,20}$/.test(a.bieg ?? '')) throw new Error('--bieg musi być liczbowym id biegu');
  if (!/^MIX-[0-9]{1,6}$/.test(a.zadanie ?? ''))
    throw new Error('--zadanie musi mieć postać MIX-nnn');
  return a;
}

/** Cały przebieg; zależności wstrzykiwalne (testy). Zwraca kod wyjścia. */
export async function main(
  argv,
  { gh = ghApi, linear = zadanieLinear, log = console.log, blad = console.error } = {},
) {
  let a;
  try {
    a = argumenty(argv);
  } catch (e) {
    blad(`akceptacja-produkcji: ODMOWA: ${e.message}`);
    return 1;
  }
  let d;
  try {
    const bieg = gh(`repos/${REPO}/actions/runs/${a.bieg}`);
    const oczekujace = gh(`repos/${REPO}/actions/runs/${a.bieg}/pending_deployments`);
    const zadanie = await linear(a.zadanie);
    d = decyzja({ bieg, oczekujace, zadanie });
  } catch (e) {
    d = { ok: false, powod: `błąd odczytu: ${e.message}` };
  }
  if (!d.ok) {
    blad(`akceptacja-produkcji: ODMOWA: ${d.powod}`);
    return 1;
  }
  if (!a.wykonaj) {
    log(
      `akceptacja-produkcji: ZGODA (na sucho): bieg ${a.bieg}, SHA ${d.sha}, TAK od ${d.autor} w ${a.zadanie}`,
    );
    return 0;
  }
  try {
    gh(`repos/${REPO}/actions/runs/${a.bieg}/pending_deployments`, {
      metoda: 'POST',
      wejscie: {
        environment_ids: d.srodowiska,
        state: 'approved',
        comment: `TAK ${d.sha} (${d.autor}, ${a.zadanie}); MIX-1976`,
      },
    });
  } catch (e) {
    blad(`akceptacja-produkcji: ODMOWA: akceptacja w GitHub nie powiodła się: ${e.message}`);
    return 1;
  }
  log(
    `akceptacja-produkcji: ZAAKCEPTOWANO: bieg ${a.bieg}, SHA ${d.sha}, TAK od ${d.autor} w ${a.zadanie}`,
  );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
