// MIX-2554 r2 (R2-2): która prośba jest wysyłką leada lejka `wycena`.
// Fikstury z zapisu biegu 3.12 14:1x (tests/scripts/fixtures/mix2554/): zielona ścieżka,
// brak naszego POST = czerwone, tylko RPC kalendarza Google = czerwone.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  CALENDAR_HOSTS,
  classifyPost,
  evaluateSubmission,
  isCalendarRpc,
} from '../../scripts/lib/wycenaSubmitGuard.mjs';

const DEV = 'https://dev.mixturemarketing-stona.pages.dev';
const PROD = 'https://mixturemarketing.pl';
const FIX = path.resolve(__dirname, 'fixtures/mix2554');
const load = (n: string) => JSON.parse(fs.readFileSync(path.join(FIX, n), 'utf8')).posts;
const CAL = 'https://calendar-pa.clients6.google.com/$rpc/x/ListAvailableSlots';

describe('fikstury z biegu 14:1x', () => {
  it('zielona: nasz POST public-quote 200 + X-MM-Turnstile-Test: 1, kalendarz nie wysyłką', () => {
    const r = evaluateSubmission(load('zielona.json'), DEV);
    expect(r.ok).toBe(true);
    expect(r.calendar).toBe(3);
    expect(r.other).toEqual([]);
    expect(r.submission?.url).toBe(`${DEV}/api/estimation/public-quote`);
    expect(r.reason).toBe(
      'POST /api/estimation/public-quote 200, X-MM-Turnstile-Test: 1 (kalendarz Google, nie wysyłka: 3)',
    );
  });
  it('brak naszego POST = czerwone (public-preview to nie wysyłka)', () => {
    const r = evaluateSubmission(load('bez-naszego-post.json'), DEV);
    expect(r.ok).toBe(false);
    expect(r.submission).toBeNull();
    expect(r.reason).toBe(
      'brak POST /api/estimation/public-quote (kalendarz Google, nie wysyłka: 3)',
    );
  });
  it('tylko POST kalendarza = czerwone', () => {
    const r = evaluateSubmission(load('tylko-kalendarz.json'), DEV);
    expect(r.ok).toBe(false);
    expect(r.calendar).toBe(3);
    expect(r.reason).toMatch(/^brak POST /);
  });
});

describe('evaluateSubmission: odpowiedź naszego POST', () => {
  const q = `${DEV}/api/estimation/public-quote`;
  it.each([
    [{ status: 200, testHeader: null }, 'X-MM-Turnstile-Test=brak'],
    [{ status: 200, testHeader: '0' }, 'X-MM-Turnstile-Test=0'],
    [{ status: 403, testHeader: '1' }, 'HTTP 403'],
    [{}, 'HTTP brak'],
  ])('%o = czerwone', (resp, frag) => {
    const r = evaluateSubmission([{ method: 'POST', url: q, ...resp }], DEV);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(frag);
    expect(r.reason).not.toContain('kalendarz');
  });
  it('POST na produkcję nie jest wysyłką testową', () => {
    const r = evaluateSubmission(
      [
        {
          method: 'POST',
          url: `${PROD}/api/estimation/public-quote`,
          status: 200,
          testHeader: '1',
        },
      ],
      PROD,
    );
    expect(r.ok).toBe(false);
    expect(r.other).toEqual([`${PROD}/api/estimation/public-quote`]);
  });
  it('GET public-quote i zapytanie w adresie nie liczą się', () => {
    expect(
      evaluateSubmission([{ method: 'GET', url: q, status: 200, testHeader: '1' }], DEV).ok,
    ).toBe(false);
    expect(
      evaluateSubmission([{ method: 'POST', url: `${q}?x=1`, status: 200, testHeader: '1' }], DEV)
        .ok,
    ).toBe(false);
  });
  it('method małymi literami i wiele prób: liczy się udana', () => {
    const r = evaluateSubmission(
      [
        { method: 'post', url: q, status: 500, testHeader: null },
        { method: 'POST', url: q, status: 200, testHeader: '1' },
      ],
      DEV,
    );
    expect(r.ok).toBe(true);
  });
  it('nieudana próba: powód z ostatniej', () => {
    const r = evaluateSubmission(
      [
        { method: 'POST', url: q, status: 500, testHeader: null },
        { method: 'POST', url: q, status: 429, testHeader: null },
      ],
      DEV,
    );
    expect(r.reason).toContain('HTTP 429');
  });
  it('wejście nie-tablica = brak wysyłki', () => {
    expect(evaluateSubmission(null as never, DEV)).toEqual({
      ok: false,
      reason: 'brak POST /api/estimation/public-quote',
      submission: null,
      calendar: 0,
      other: [],
    });
  });
});

describe('isCalendarRpc / classifyPost', () => {
  it('hosty kalendarza', () => {
    expect([...CALENDAR_HOSTS]).toEqual(['calendar-pa.clients6.google.com', 'calendar.google.com']);
    expect(Object.isFrozen(CALENDAR_HOSTS)).toBe(true);
  });
  it.each([
    [CAL, true],
    ['https://calendar.google.com/calendar/_/x/jserror', true],
    ['http://calendar.google.com/x', false],
    ['https://evilcalendar.google.com/x', false],
    ['https://calendar.google.com.evil.pl/x', false],
    ['https://google.com/x', false],
    ['nie-adres', false],
  ])('%s → %s', (u, exp) => expect(isCalendarRpc(u)).toBe(exp));
  it.each([
    [`${DEV}/api/estimation/public-quote`, DEV, 'submission'],
    [`${DEV}/api/estimation/public-preview`, DEV, 'preview'],
    [`${DEV}/api/estimation/public-quote?a=1`, DEV, 'other'],
    [`${DEV}/api/contact-submit`, DEV, 'other'],
    [`${PROD}/api/estimation/public-quote`, PROD, 'other'],
    [`${DEV}/api/estimation/public-quote`, PROD, 'other'],
    [CAL, DEV, 'calendar'],
    ['::', DEV, 'other'],
  ])('%s (baza %s) → %s', (u, b, exp) => expect(classifyPost(u, b)).toBe(exp));
});

// Klej w scripts/e2e-cta-prod.mjs (bieg na żywo tylko na Preview przez L-SYS): kontrakt źródła.
describe('e2e-cta-prod.mjs: użycie oceny wysyłki', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../scripts/e2e-cta-prod.mjs'), 'utf8');
  it('ownAborted odfiltrowuje kalendarz Google i jest używany w walidacjach i ostrzeżeniu', () => {
    expect(src).toContain('return s.abortedNonGet.filter((e) => !isCalendarRpc(');
    expect(src.match(/const own = ownAborted\(s\);/g)).toHaveLength(3);
    expect(src).toContain('if (own.length && !opts.expectAborts)');
    expect(src).not.toContain('if (s.abortedNonGet.length || s.quotePosts.length)');
  });
  it('krok końcowy: ocena z zapisu żądań, czerwony gdy nie ok', () => {
    expect(src).toContain('const r = evaluateSubmission(s.posts, BASE);');
    expect(src).toContain('if (!r.ok) throw new StepFail(r.reason);');
    expect(src).toContain(
      'session.posts.push({ method: req.method(), url: req.url().slice(0, 300), verdict: v });',
    );
  });
});
