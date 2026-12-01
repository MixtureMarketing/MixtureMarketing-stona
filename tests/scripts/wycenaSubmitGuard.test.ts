// MIX-2554: strażnik trybu `--wyslij-testowo` lejka `wycena` (scripts/e2e-cta-prod.mjs).
// Formy ataku (A1–A12), każda z dozwolonym bliźniakiem: wysyłka, prawdziwy Turnstile i nagłówki
// Cloudflare Access wyłącznie dla aliasu Preview dev; produkcja i każdy inny host = brak trybu.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
import {
  QUOTE_PATH,
  SUBMIT_POST_PATHS,
  TEST_SUBMIT_HOST,
  TEST_SUBMIT_ORIGIN,
  accessHeadersFromEnv,
  headersFor,
  isAllowedSubmitPost,
  isTestBase,
  isTurnstileAllowed,
} from '../../scripts/lib/wycenaSubmitGuard.mjs';

const DEV = 'https://dev.mixturemarketing-stona.pages.dev';
const ENV = { CF_ACCESS_CLIENT_ID: 'id-x', CF_ACCESS_CLIENT_SECRET: 'sek-y' };
const root = path.resolve(__dirname, '../..');

describe('stałe', () => {
  it('host i ścieżki', () => {
    expect(TEST_SUBMIT_HOST).toBe('dev.mixturemarketing-stona.pages.dev');
    expect(TEST_SUBMIT_ORIGIN).toBe(DEV);
    expect(QUOTE_PATH).toBe('/api/estimation/public-quote');
    expect([...SUBMIT_POST_PATHS]).toEqual([
      '/api/estimation/public-quote',
      '/api/estimation/public-preview',
    ]);
    expect(Object.isFrozen(SUBMIT_POST_PATHS)).toBe(true);
  });
});

describe('isTestBase: tylko dokładny alias dev', () => {
  it.each([
    ['bliźniak: alias dev', DEV, true],
    ['bliźniak: alias dev z ukośnikiem i ścieżką', `${DEV}/wycena/`, true],
    ['A1 produkcja', 'https://mixturemarketing.pl', false],
    ['A1b www', 'https://www.mixturemarketing.pl', false],
    ['A2 główny pages.dev (Production)', 'https://mixturemarketing-stona.pages.dev', false],
    ['A3 hashowy adres wdrożenia', 'https://abc123.mixturemarketing-stona.pages.dev', false],
    ['A4 http zamiast https', 'http://dev.mixturemarketing-stona.pages.dev', false],
    ['A5 inny port', 'https://dev.mixturemarketing-stona.pages.dev:8443', false],
    ['A6 domena-sufiks napastnika', 'https://dev.mixturemarketing-stona.pages.dev.evil.com', false],
    ['A6b subdomena aliasu', 'https://x.dev.mixturemarketing-stona.pages.dev', false],
    ['A7 dane logowania w adresie', 'https://u:p@dev.mixturemarketing-stona.pages.dev', false],
    ['A8 localhost', 'http://localhost:3000', false],
    ['A9 śmieci', 'nie-adres', false],
    ['A9b pusty', '', false],
  ])('%s', (_n, base, want) => {
    expect(isTestBase(base)).toBe(want);
  });
  it('wielkość liter hosta normalizowana przez URL (bliźniak)', () => {
    expect(isTestBase('https://DEV.mixturemarketing-stona.pages.dev')).toBe(true);
  });
});

describe('isAllowedSubmitPost: allowlista ścieżek na aliasie dev', () => {
  it.each([
    ['bliźniak: public-quote', `${DEV}/api/estimation/public-quote`, DEV, true],
    ['bliźniak: public-preview', `${DEV}/api/estimation/public-preview`, DEV, true],
    ['A10 contact-submit', `${DEV}/api/contact-submit`, DEV, false],
    ['A10b capture-lead audytu', `${DEV}/api/audit/capture-lead`, DEV, false],
    ['A10c ścieżka z ukośnikiem na końcu', `${DEV}/api/estimation/public-quote/`, DEV, false],
    ['A10d zapytanie w adresie', `${DEV}/api/estimation/public-quote?x=1`, DEV, false],
    ['A10e prefiks ścieżki', `${DEV}/api/estimation/public-quote-x`, DEV, false],
    ['A11 ta sama ścieżka na produkcji', 'https://mixturemarketing.pl/api/estimation/public-quote', DEV, false],
    ['A11b baza produkcyjna', 'https://mixturemarketing.pl/api/estimation/public-quote', 'https://mixturemarketing.pl', false],
    ['A11c baza hashowa, żądanie na hash', 'https://abc.mixturemarketing-stona.pages.dev/api/estimation/public-quote', 'https://abc.mixturemarketing-stona.pages.dev', false],
    ['A11d baza prod, żądanie na dev', `${DEV}/api/estimation/public-quote`, 'https://mixturemarketing.pl', false],
    ['A11e http na alias', 'http://dev.mixturemarketing-stona.pages.dev/api/estimation/public-quote', DEV, false],
    ['A9 śmieciowy adres', 'xx', DEV, false],
  ])('%s', (_n, url, base, want) => {
    expect(isAllowedSubmitPost(url, base)).toBe(want);
  });
});

describe('isTurnstileAllowed: prawdziwy Turnstile tylko w sesji wysyłki na dev', () => {
  const T = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
  it.each([
    ['bliźniak: dev + sesja wysyłki', T, DEV, true, true],
    ['A12 bez sesji wysyłki', T, DEV, false, false],
    ['A12b realSubmit nie-boolean (truthy)', T, DEV, 'tak', false],
    ['A12c baza produkcyjna', T, 'https://mixturemarketing.pl', true, false],
    ['A12d host podobny', 'https://challenges.cloudflare.com.evil.com/x', DEV, true, false],
    ['A12e subdomena napastnika', 'https://evilchallenges.cloudflare.com/x', DEV, true, false],
    ['A12f http', 'http://challenges.cloudflare.com/x', DEV, true, false],
    ['A9 śmieci', '::', DEV, true, false],
  ])('%s', (_n, url, base, rs, want) => {
    expect(isTurnstileAllowed(url, base, rs as boolean)).toBe(want);
  });
});

describe('nagłówki Access: tylko alias dev, tylko żądania na alias dev', () => {
  it('bliźniak: baza dev + oba pola', () => {
    expect(accessHeadersFromEnv(DEV, ENV)).toEqual({
      'cf-access-client-id': 'id-x',
      'cf-access-client-secret': 'sek-y',
    });
  });
  it.each([
    ['A13 baza produkcyjna', 'https://mixturemarketing.pl', ENV],
    ['A13b baza hashowa', 'https://abc.mixturemarketing-stona.pages.dev', ENV],
    ['A13c brak sekretu', DEV, { CF_ACCESS_CLIENT_ID: 'id-x' }],
    ['A13d brak id', DEV, { CF_ACCESS_CLIENT_SECRET: 'sek-y' }],
    ['A13e id z samych spacji', DEV, { CF_ACCESS_CLIENT_ID: ' ', CF_ACCESS_CLIENT_SECRET: 'sek-y' }],
    ['A13e2 sekret z samych spacji', DEV, { CF_ACCESS_CLIENT_ID: 'id-x', CF_ACCESS_CLIENT_SECRET: '  ' }],
    ['A13f brak env', DEV, undefined],
  ])('%s → null', (_n, base, env) => {
    expect(accessHeadersFromEnv(base, env as Record<string, string> | undefined)).toBeNull();
  });

  const acc = { 'cf-access-client-id': 'id-x', 'cf-access-client-secret': 'sek-y' };
  it('bliźniak: żądanie na alias dev dostaje nagłówki i zachowuje własne', () => {
    expect(headersFor(`${DEV}/wycena/`, { accept: 'text/html' }, acc)).toEqual({
      accept: 'text/html',
      ...acc,
    });
  });
  it.each([
    ['A14 Turnstile (strona trzecia)', 'https://challenges.cloudflare.com/x'],
    ['A14b produkcja', 'https://mixturemarketing.pl/wycena/'],
    ['A14c Sanity CDN', 'https://cdn.sanity.io/images/x.png'],
    ['A14d host-sufiks', 'https://dev.mixturemarketing-stona.pages.dev.evil.com/'],
    ['A14e http na alias', 'http://dev.mixturemarketing-stona.pages.dev/'],
    ['A9 śmieci', 'xx'],
  ])('%s → bez nagłówków', (_n, url) => {
    expect(headersFor(url, {}, acc)).toBeNull();
  });
  it('brak danych Access → bez nagłówków także na dev', () => {
    expect(headersFor(`${DEV}/`, {}, null)).toBeNull();
  });
});

describe('e2e-cta-prod.mjs --wyslij-testowo poza aliasem dev', () => {
  it.each([
    ['A1 produkcja', 'https://mixturemarketing.pl'],
    ['A3 hashowy pages.dev', 'https://abc123.mixturemarketing-stona.pages.dev'],
  ])(
    '%s → kod 2 z odmową, bez przeglądarki',
    (_n, base) => {
      // Sieć odcięta (proxy na martwy port): mutant bez odmowy nie dotknie produkcji.
      const dead = 'http://127.0.0.1:9';
      const r = spawnSync(
        process.execPath,
        ['scripts/e2e-cta-prod.mjs', base, '--wyslij-testowo', '--only=funnels', '--funnels=^wycena$'],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 20000,
          env: {
            ...process.env,
            ...ENV,
            HTTPS_PROXY: dead,
            HTTP_PROXY: dead,
            https_proxy: dead,
            http_proxy: dead,
            NO_PROXY: '',
            NODE_USE_ENV_PROXY: '1',
          },
        },
      );
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/--wyslij-testowo: odmowa/);
      expect(r.stdout).toBe('');
    },
    30000,
  );
});
