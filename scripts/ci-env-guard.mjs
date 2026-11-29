#!/usr/bin/env node
// Strażnik środowiska produkcji (MIX-1976). Wołany z joba deploy-prod w .github/workflows/ci.yml
// PRZED wgraniem. Gdy środowisko `production` nie ma reguł (np. GitHub utworzył je samo przy
// pierwszym biegu, bo krok ręczny z docs/wdrozenie/srodowisko-production.md nie został zrobiony),
// akceptacja w ogóle nie była wymagana, więc wdrożenie trzeba odrzucić. Allowlista, fail-closed:
//   - can_admins_bypass === false,
//   - reguła required_reviewers z co najmniej jednym recenzentem,
//   - deployment_branch_policy = {protected_branches: false, custom_branch_policies: true},
//   - polityki gałęzi to dokładnie [{name: 'main', type: 'branch'}].
// Każdy brak, błąd HTTP albo nieznana postać = rc 1 z linią powodu.
import { pathToFileURL } from 'node:url';

export const SRODOWISKO = 'production';

/** Czysta ocena odpowiedzi API. Zwraca listę naruszeń (pusta = OK). */
export function ocena(srodowisko, polityki) {
  const b = [];
  if (!srodowisko || typeof srodowisko !== 'object') return ['brak danych środowiska'];
  if (srodowisko.name !== SRODOWISKO)
    b.push(`zła nazwa środowiska: ${JSON.stringify(srodowisko.name)}`);
  if (srodowisko.can_admins_bypass !== false)
    b.push('administratorzy mogą omijać reguły (can_admins_bypass)');
  const reguly = Array.isArray(srodowisko.protection_rules) ? srodowisko.protection_rules : [];
  const rec = reguly.find((r) => r?.type === 'required_reviewers');
  if (!rec || !Array.isArray(rec.reviewers) || rec.reviewers.length === 0)
    b.push('brak reguły required_reviewers z recenzentem');
  const p = srodowisko.deployment_branch_policy;
  if (!p || p.protected_branches !== false || p.custom_branch_policies !== true)
    b.push('wdrożenia nie są ograniczone do wybranych gałęzi');
  const lista = Array.isArray(polityki?.branch_policies) ? polityki.branch_policies : null;
  if (!lista) b.push('brak listy polityk gałęzi');
  else if (
    JSON.stringify(lista.map((x) => ({ name: x?.name, type: x?.type ?? 'branch' }))) !==
    JSON.stringify([{ name: 'main', type: 'branch' }])
  )
    b.push(`polityki gałęzi inne niż tylko main: ${JSON.stringify(lista.map((x) => x?.name))}`);
  return b;
}

export async function main({
  env = process.env,
  fetchFn = fetch,
  log = console.log,
  blad = console.error,
} = {}) {
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (!/^[A-Za-z0-9-]+\/(?!\.\.?$)[A-Za-z0-9_.-]+$/.test(repo)) {
    blad(`ci-env-guard: ODMOWA: złe GITHUB_REPOSITORY ${JSON.stringify(repo)}`);
    return 1;
  }
  const naglowki = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (env.GITHUB_TOKEN) naglowki.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const pobierz = async (sciezka) => {
    const r = await fetchFn(`${api}/repos/${repo}/environments/${SRODOWISKO}${sciezka}`, {
      headers: naglowki,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} dla environments/${SRODOWISKO}${sciezka}`);
    return r.json();
  };
  let bledy;
  try {
    bledy = ocena(await pobierz(''), await pobierz('/deployment-branch-policies'));
  } catch (e) {
    bledy = [`błąd odczytu: ${e.message}`];
  }
  if (bledy.length) {
    for (const x of bledy) blad(`ci-env-guard: ODMOWA: ${x}`);
    return 1;
  }
  log(`ci-env-guard: OK: środowisko ${SRODOWISKO} wymaga akceptacji, tylko main, bez omijania`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main();
}
