#!/usr/bin/env node
// Akceptacja wdrożenia produkcji przez lidera (MIX-1976). Allowlista, fail-closed.
//
// Job `deploy-prod` w .github/workflows/ci.yml czeka w środowisku GitHub `production` na akceptację.
// Lider klika ją przez API (`pending_deployments`) WYŁĄCZNIE tym skryptem i tylko gdy:
//   - bieg to push na gałąź main workflow CI (.github/workflows/ci.yml) i czeka (status waiting),
//   - czekające wdrożenie dotyczy dokładnie środowiska `production` i konto może je zaakceptować,
//   - zadanie Linear ma tytuł „Wdrożenie: …” i należy do projektu strony (P-MIX-7),
//   - OSTATNI komentarz właściciela (id Linear Jakuba albo Karola, nie nazwa; kolejność po
//     createdAt) ma treść dokładnie `TAK <SHA>` (pełne 40 znaków hex, małe litery), SHA = head_sha
//     biegu, i nie był edytowany. Każdy późniejszy komentarz właściciela (dowolna treść: „nie”,
//     „stop”, skrócone SHA) unieważnia TAK; komentarze spoza allowlisty nie mają znaczenia,
//   - żaden wcześniejszy komentarz właściciela z prefiksem tego SHA (≥ 7 znaków) nie jest czymś
//     innym niż dokładnie `TAK <SHA>` (np. „NIE <sha>” przed TAK = odmowa, niejednoznaczne).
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
/** Najkrótszy prefiks SHA, który uznajemy za wzmiankę o tym SHA (jak skrót w git). */
export const MIN_PREFIKS = 7;

const SHA = /^[0-9a-f]{40}$/;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const maAutora = (id) =>
  typeof id === 'string' && Object.prototype.hasOwnProperty.call(AUTORZY, id);

/** Data ISO 8601 (UTC, jak w API Linear) -> ms; cokolwiek innego = null (fail-closed). */
function czas(x) {
  if (typeof x !== 'string' || !DATA_ISO.test(x)) return null;
  const t = Date.parse(x);
  return Number.isFinite(t) ? t : null;
}

/**
 * Czysta decyzja. Wejście: bieg (GET actions/runs/{id}), czekające wdrożenia
 * (GET actions/runs/{id}/pending_deployments), zadanie {identifier, title, projectId,
 * comments: [{body, userId, createdAt, updatedAt, editedAt}]}. Wynik:
 * {ok: true, sha, srodowiska: [id], autor} albo {ok: false, powod}.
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

  // MIX-1976 r3: allowlista zamiast wzorca odwołań. Liczą się wyłącznie komentarze właścicieli,
  // ułożone po createdAt (nie po kolejności w odpowiedzi API).
  const wlasciciele = [];
  for (const k of zadanie.comments) {
    if (!k || !maAutora(k.userId)) continue;
    const kto = AUTORZY[k.userId];
    if (typeof k.body !== 'string') return odmowa(`komentarz ${kto} bez treści`);
    const utworzono = czas(k.createdAt);
    const zmieniono = czas(k.updatedAt);
    if (utworzono === null || zmieniono === null)
      return odmowa(`komentarz ${kto} bez poprawnej daty (createdAt/updatedAt)`);
    wlasciciele.push({ kto, tresc: k.body.trim(), utworzono, zmieniono, edytowano: k.editedAt });
  }
  const brakTak = `brak komentarza „TAK ${sha}” od Jakuba albo Karola w zadaniu ${zadanie.identifier ?? '?'}`;
  if (wlasciciele.length === 0) return odmowa(brakTak);
  wlasciciele.sort((a, b) => a.utworzono - b.utworzono);
  const ostatni = wlasciciele[wlasciciele.length - 1];
  if (wlasciciele.length > 1 && wlasciciele[wlasciciele.length - 2].utworzono === ostatni.utworzono)
    return odmowa('dwa ostatnie komentarze właścicieli mają tę samą datę (kolejność niepewna)');

  const tak = `TAK ${sha}`;
  const prefiks = sha.slice(0, MIN_PREFIKS);
  const wspominaSha = (w) => w.tresc.toLowerCase().includes(prefiks);
  if (ostatni.tresc !== tak) {
    if (wlasciciele.some((w) => w.tresc === tak))
      return odmowa(
        `po TAK jest nowszy komentarz właściciela (${ostatni.kto}); potrzebny nowy TAK ${sha}`,
      );
    if (wspominaSha(ostatni))
      return odmowa(
        `niejednoznaczny komentarz ${ostatni.kto} z SHA ${prefiks}… (dozwolone tylko dokładnie „${tak}”)`,
      );
    return odmowa(`${brakTak} (ostatni komentarz właściciela nie jest TAK)`);
  }
  if (ostatni.zmieniono > ostatni.utworzono || (ostatni.edytowano ?? null) !== null)
    return odmowa(`komentarz TAK od ${ostatni.kto} był edytowany; potrzebny nowy TAK ${sha}`);
  for (const w of wlasciciele) {
    if (w.tresc !== tak && wspominaSha(w))
      return odmowa(
        `niejednoznaczny komentarz ${w.kto} z SHA ${prefiks}… (dozwolone tylko dokładnie „${tak}”)`,
      );
  }
  return { ok: true, sha, srodowiska, autor: ostatni.kto };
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
    comments(first: 250) { pageInfo { hasNextPage }
      nodes { body createdAt updatedAt editedAt user { id } } } } }`;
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
    comments: (i.comments?.nodes ?? []).map((n) => ({
      body: n.body,
      userId: n.user?.id ?? null,
      createdAt: n.createdAt ?? null,
      updatedAt: n.updatedAt ?? null,
      editedAt: n.editedAt ?? null,
    })),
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
