import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { onRequestPost, RETENCJA_ADRESU_DNI } from './capture-lead';
import { kluczSzczegolow, nowyIdAudytu } from './_szczegolyAudytu';
import { TRESC_ZGODY_MARKETINGOWEJ } from '../../../lib/audit/zgodaMarketingowa';
import { createFakeKV } from '../../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';
import { wykonajRetencje } from './_retencja';
import { kluczCacheAudytu } from './_skrotAudytu';
import { safeHttpUrl } from '../_shared/security';
import { MIGRACJE_WEJSC } from '../../../tests/helpers/wejsciaLinear';
import {
  TURNSTILE_TEST_HEADER,
  TURNSTILE_TEST_HOST,
  TURNSTILE_TEST_SECRET,
} from '../_shared/turnstileMode';

/**
 * MIX-2447 (Z2, P1 = C, P2 = 90 dni, P4 = A): capture-lead jako bramka szczegółów audytu.
 * Prawdziwy SQLite z łańcuchem migracji (w tym 0011), KV z atrapy jak w run_audit.
 */

type Ctx = Parameters<typeof onRequestPost>[0];

const TERAZ = Date.parse('2026-11-30T12:00:00.000Z');
// Treść zgody wpisana tu dosłownie (spec E4): zmiana stałej bez zmiany testu = czerwony test.
const TRESC = 'Chcę dostawać porady o stronach i marketingu';
const SKROT_TRESCI = createHash('sha256').update(TRESC, 'utf8').digest('hex');

const SZCZEGOLY = {
  client: {
    url: 'https://firma.pl/',
    generated_at: '2026-11-30T11:59:00.000Z',
    total_score: 70,
    metrics: { speed_score: 55, scores: { performance: 55, seo: 90 }, opportunities: [] },
    security_headers: { hsts: 'brak' },
    audit_results: { NO_PIXEL: true },
  },
};

let emaile: string[];
beforeEach(() => {
  emaile = [];
  vi.spyOn(Date, 'now').mockReturnValue(TERAZ);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('turnstile') || u.includes('siteverify')) {
        const token = new URLSearchParams(String(init?.body)).get('response');
        return new Response(JSON.stringify({ success: token === 'good' }));
      }
      if (u.includes('resend')) {
        emaile.push(String(init?.body));
        return new Response('{}');
      }
      return new Response('{}', { status: 404 });
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** R2: domyślnie flaga serwerowa AUDIT_NA_ZYWO=1 (Preview); `flaga` podmienia wartość (undefined = brak). */
function srodowisko(
  opcje: { secret?: string; flaga?: string | undefined; bez0011?: boolean } = {},
) {
  const migracje = opcje.bez0011
    ? MIGRACJE_WEJSC.filter((m) => !m.startsWith('0011'))
    : MIGRACJE_WEJSC;
  const { DB, db } = d1Sqlite(migracje);
  const kv = createFakeKV();
  const env = {
    DB,
    CACHE: kv,
    RESEND_API_KEY: 're_test',
    NOTIFY_EMAIL: 'agencja@example.com',
    AUDIT_IP_SALT: 'sol-testowa-skrotu-ip-0123456789abcdef',
    TURNSTILE_SECRET: opcje.secret ?? 'secret',
    AUDIT_NA_ZYWO: 'flaga' in opcje ? opcje.flaga : '1',
  };
  return { env, db, kv };
}

async function audyt(kv: ReturnType<typeof createFakeKV>, szczegoly: unknown = SZCZEGOLY) {
  const id = nowyIdAudytu();
  kv.store.set(kluczSzczegolow(id), JSON.stringify(szczegoly));
  return id;
}

function zgloszenie(pola: Record<string, string>): FormData {
  const fd = new FormData();
  const wszystkie = {
    email: 'jan@firma.pl',
    url: 'https://firma.pl',
    captcha_token: 'good',
    ...pola,
  };
  for (const [k, v] of Object.entries(wszystkie)) fd.append(k, v);
  return fd;
}

async function wyslij(env: unknown, fd: FormData, opcje: { ip?: string; base?: string } = {}) {
  const request = new Request(`${opcje.base ?? 'https://x'}/api/audit/capture-lead`, {
    method: 'POST',
    body: fd,
    headers: { 'cf-connecting-ip': opcje.ip ?? '1.2.3.4' },
  });
  const res = (await onRequestPost({
    request,
    env,
    waitUntil: () => undefined,
  } as unknown as Ctx)) as Response;
  return { res, cialo: (await res.json()) as Record<string, unknown> };
}

type Wiersz = {
  email: string;
  phone: string | null;
  website: string | null;
  source_url: string | null;
  marketing_consent: number;
  marketing_consent_at: string | null;
  marketing_consent_text_hash: string | null;
  website_retain_until: string | null;
};
const wiersze = (db: ReturnType<typeof d1Sqlite>['db']) =>
  db
    .prepare(
      `SELECT email, phone, website, source_url, marketing_consent, marketing_consent_at,
              marketing_consent_text_hash, website_retain_until FROM leads`,
    )
    .all() as Wiersz[];

describe('capture-lead Z2 — szczegóły tylko po e-mailu i Turnstile (MIX-2447)', () => {
  it('poprawny e-mail + Turnstile + audit_id → 200 i pełne szczegóły z KV w `data`', async () => {
    const { env, kv } = srodowisko();
    const id = await audyt(kv);
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: id }));
    expect(res.status).toBe(200);
    expect(cialo.status).toBe('success');
    expect(cialo.data).toEqual(SZCZEGOLY);
  });

  it('bez audit_id (dawny przepływ) → 200 bez `data` (zero szczegółów)', async () => {
    const { env, db } = srodowisko();
    const { res, cialo } = await wyslij(env, zgloszenie({}));
    expect(res.status).toBe(200);
    expect(cialo.data).toBeUndefined();
    expect(wiersze(db)).toHaveLength(1);
  });

  it('(m3, −) zły token Turnstile z poprawnym audit_id → 403 z komunikatem, bez szczegółów i zapisu', async () => {
    const { env, kv, db } = srodowisko();
    const id = await audyt(kv);
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: id, captcha_token: 'zly' }));
    expect(res.status).toBe(403);
    expect(cialo.message).toBe('Weryfikacja captcha nieudana');
    expect(cialo.data).toBeUndefined();
    expect(JSON.stringify(cialo)).not.toContain('security_headers');
    expect(wiersze(db)).toHaveLength(0);
    expect(emaile).toHaveLength(0);
  });

  it('(m3, −) brak tokenu Turnstile → 403 bez szczegółów; bliźniak z tokenem → 200 ze szczegółami', async () => {
    const { env, kv, db } = srodowisko();
    const id = await audyt(kv);
    const fd = zgloszenie({ audit_id: id });
    fd.delete('captcha_token');
    const bez = await wyslij(env, fd);
    expect(bez.res.status).toBe(403);
    expect(bez.cialo.data).toBeUndefined();
    expect(wiersze(db)).toHaveLength(0);
    const z = await wyslij(env, zgloszenie({ audit_id: id }), { ip: '5.6.7.8' });
    expect(z.res.status).toBe(200);
    expect(z.cialo.data).toEqual(SZCZEGOLY);
  });

  it('(−) zły e-mail z poprawnym audit_id → 400, bez szczegółów', async () => {
    const { env, kv } = srodowisko();
    const id = await audyt(kv);
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: id, email: 'nie-email' }));
    expect(res.status).toBe(400);
    expect(cialo.data).toBeUndefined();
  });

  it('(−) honeypot z poprawnym audit_id → 403 „Spam detected”, bez szczegółów', async () => {
    const { env, kv } = srodowisko();
    const id = await audyt(kv);
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: id, website_verify: 'bot' }));
    expect(res.status).toBe(403);
    expect(cialo.message).toBe('Spam detected');
    expect(cialo.data).toBeUndefined();
  });

  it('(−) nieznany audit_id → 404 z komunikatem, bez szczegółów, bez wiersza i maili', async () => {
    const { env, db } = srodowisko();
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: nowyIdAudytu() }));
    expect(res.status).toBe(404);
    expect(cialo.message).toBe(
      'Wynik audytu wygasł albo nie istnieje. Sprawdź stronę jeszcze raz.',
    );
    expect(cialo.data).toBeUndefined();
    expect(wiersze(db)).toHaveLength(0);
    expect(emaile).toHaveLength(0);
  });

  it('(−) wygasły wpis (KV usunął go po 24 h) → 404; bliźniak przed wygaśnięciem → 200', async () => {
    const { env, kv } = srodowisko();
    const id = await audyt(kv);
    expect((await wyslij(env, zgloszenie({ audit_id: id }))).res.status).toBe(200);
    kv.store.delete(kluczSzczegolow(id));
    const po = await wyslij(env, zgloszenie({ audit_id: id }), { ip: '5.6.7.8' });
    expect(po.res.status).toBe(404);
    expect(po.cialo.data).toBeUndefined();
  });

  it('(−) nieznany audit_id ze złym tokenem → 403 (Turnstile przed sprawdzeniem id, bez wyroczni)', async () => {
    const { env } = srodowisko();
    const { res } = await wyslij(
      env,
      zgloszenie({ audit_id: nowyIdAudytu(), captcha_token: 'zly' }),
    );
    expect(res.status).toBe(403);
  });

  it.each([
    ['za krótki', 'abc'],
    ['wielkie litery', 'A'.repeat(64)],
    ['UUID', '123e4567-e89b-12d3-a456-426614174000'],
  ])('(−) audit_id w złym kształcie (%s) → 400 przed Turnstile', async (_n, v) => {
    const { env, db } = srodowisko();
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: v }));
    expect(res.status).toBe(400);
    expect(cialo.message).toBe('Niepoprawny identyfikator audytu');
    expect(wiersze(db)).toHaveLength(0);
  });

  it('adres strony leada z wyniku serwera (KV), nie z formularza', async () => {
    const { env, kv, db } = srodowisko();
    const id = await audyt(kv);
    await wyslij(env, zgloszenie({ audit_id: id, url: 'https://inna-strona.pl' }));
    const [w] = wiersze(db);
    expect(w.website).toBe('https://firma.pl/');
    expect(w.source_url).toBe('https://firma.pl/');
  });
});

describe('capture-lead Z2 — telefon, zgoda marketingowa i retencja w D1 (MIX-2447)', () => {
  it('(m2, −) zgoda domyślnie pusta: bez pola → 0, bez czasu i skrótu; telefon i URL zapisane', async () => {
    const { env, kv, db } = srodowisko();
    const id = await audyt(kv);
    const { res } = await wyslij(env, zgloszenie({ audit_id: id, phone: ' +48 600 100 200 ' }));
    expect(res.status).toBe(200);
    const w = wiersze(db);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({
      email: 'jan@firma.pl',
      phone: '+48 600 100 200',
      website: 'https://firma.pl/',
      marketing_consent: 0,
      marketing_consent_at: null,
      marketing_consent_text_hash: null,
    });
  });

  it.each([['true'], ['on'], ['0'], ['yes'], ['']])(
    '(m2, −) marketing_consent=%j to NIE zgoda (tylko dokładne „1”)',
    async (v) => {
      const { env, kv, db } = srodowisko();
      const id = await audyt(kv);
      await wyslij(env, zgloszenie({ audit_id: id, marketing_consent: v }));
      const [w] = wiersze(db);
      expect(w.marketing_consent).toBe(0);
      expect(w.marketing_consent_at).toBeNull();
      expect(w.marketing_consent_text_hash).toBeNull();
    },
  );

  it('zgoda zaznaczona (=1) → 1, czas zgody i SHA-256 treści T z E4', async () => {
    expect(TRESC_ZGODY_MARKETINGOWEJ).toBe(TRESC);
    const { env, kv, db } = srodowisko();
    const id = await audyt(kv);
    await wyslij(env, zgloszenie({ audit_id: id, marketing_consent: '1' }));
    const [w] = wiersze(db);
    expect(w.marketing_consent).toBe(1);
    expect(w.marketing_consent_at).toBe('2026-11-30T12:00:00.000Z');
    expect(w.marketing_consent_text_hash).toBe(SKROT_TRESCI);
    expect(w.marketing_consent_text_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('(m4) znacznik retencji adresu strony = zapis + 90 dni (P2), także bez audit_id', async () => {
    expect(RETENCJA_ADRESU_DNI).toBe(90);
    const oczekiwany = new Date(TERAZ + 90 * 86_400_000).toISOString();
    expect(oczekiwany).toBe('2027-02-28T12:00:00.000Z');
    const { env, kv, db } = srodowisko();
    const id = await audyt(kv);
    await wyslij(env, zgloszenie({ audit_id: id }));
    await wyslij(env, zgloszenie({ email: 'ola@firma.pl' }), { ip: '5.6.7.8' });
    const w = wiersze(db);
    expect(w).toHaveLength(2);
    for (const r of w) expect(r.website_retain_until).toBe(oczekiwany);
  });

  it('bez telefonu → phone NULL', async () => {
    const { env, kv, db } = srodowisko();
    await wyslij(env, zgloszenie({ audit_id: await audyt(kv) }));
    expect(wiersze(db)[0].phone).toBeNull();
  });

  it.each([
    ['litery', 'zadzwoń do mnie'],
    ['znacznik HTML', '<b>600100200</b>'],
    ['za mało cyfr', '12345'],
    ['za dużo cyfr', '1234567890123456'],
    ['43 znaki (15 cyfr, ale ponad 40 znaków)', Array(15).fill('6').join('  ')],
    ['plus w środku', '600+100200'],
  ])(
    '(−) zły telefon (%s) → 400 „Niepoprawny numer telefonu”, bez zapisu i szczegółów',
    async (_n, tel) => {
      const { env, kv, db } = srodowisko();
      const id = await audyt(kv);
      const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: id, phone: tel }));
      expect(res.status).toBe(400);
      expect(cialo.message).toBe('Niepoprawny numer telefonu');
      expect(cialo.data).toBeUndefined();
      expect(wiersze(db)).toHaveLength(0);
    },
  );

  it.each([['600100200'], ['+48 600-100-200'], ['(17) 850 00 00']])(
    'bliźniak: poprawny telefon %j → 200 i zapis',
    async (tel) => {
      const { env, kv, db } = srodowisko();
      const { res } = await wyslij(env, zgloszenie({ audit_id: await audyt(kv), phone: tel }));
      expect(res.status).toBe(200);
      expect(wiersze(db)[0].phone).toBe(tel);
    },
  );
});

describe('capture-lead Z2 — tryb testowy Turnstile (MIX-1934) spójnie z Z2', () => {
  const PREVIEW = `https://${TURNSTILE_TEST_HOST}`;

  it('Preview + sekret testowy + audit_id → szczegóły, nagłówek trybu testowego, ZERO wierszy i maili', async () => {
    const { env, kv, db } = srodowisko({ secret: TURNSTILE_TEST_SECRET });
    const id = await audyt(kv);
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: id }), { base: PREVIEW });
    expect(res.status).toBe(200);
    expect(res.headers.get(TURNSTILE_TEST_HEADER)).toBe('1');
    expect(cialo.data).toEqual(SZCZEGOLY);
    expect(wiersze(db)).toHaveLength(0);
    expect(emaile).toHaveLength(0);
  });

  it('(−) Preview + sekret testowy + nieznany audit_id → 404 bez szczegółów', async () => {
    const { env } = srodowisko({ secret: TURNSTILE_TEST_SECRET });
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: nowyIdAudytu() }), {
      base: PREVIEW,
    });
    expect(res.status).toBe(404);
    expect(cialo.data).toBeUndefined();
  });
});

// ---- R2 (MIX-2447, zasada ukrytej funkcji): flaga AUDIT_NA_ZYWO wyłączona = przepływ sprzed Z2 ----

describe('capture-lead R2 — flaga AUDIT_NA_ZYWO wyłączona: zachowanie jak w e06fca7', () => {
  const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // "%PDF-1.4"

  function zPdf(pola: Record<string, string>): FormData {
    const fd = zgloszenie(pola);
    fd.append('pdf', new Blob([PDF]), 'audyt_mixture.pdf');
    return fd;
  }

  it.each([undefined, '', '0', 'true', 'tak', ' 1'])(
    '(R2, −) flaga=%j: audit_id, telefon i zgoda pominięte; bez `data`, zapis jak przed Z2',
    async (flaga) => {
      const { env, kv, db } = srodowisko({ flaga });
      const id = await audyt(kv);
      const { res, cialo } = await wyslij(
        env,
        zgloszenie({ audit_id: id, phone: '+48 600 100 200', marketing_consent: '1' }),
      );
      expect(res.status).toBe(200);
      expect(Object.keys(cialo).sort()).toEqual(['id', 'status']);
      expect(cialo.data).toBeUndefined();
      const [w] = wiersze(db);
      expect(w.email).toBe('jan@firma.pl');
      expect(w.phone).toBeNull();
      expect(w.marketing_consent).toBe(0);
      expect(w.marketing_consent_at).toBeNull();
      expect(w.marketing_consent_text_hash).toBeNull();
      expect(w.website_retain_until).toBeNull();
      expect(w.website).toBe('https://firma.pl/');
    },
  );

  it('(R2-2) flaga wył., baza BEZ migracji 0011: dawny kreator zapisuje leada i wysyła PDF (2 maile)', async () => {
    const { env, db } = srodowisko({ flaga: undefined, bez0011: true });
    const { res, cialo } = await wyslij(env, zPdf({}));
    expect(res.status).toBe(200);
    expect(cialo.status).toBe('success');
    const rows = db.prepare('SELECT email, website, source FROM leads').all();
    expect(rows).toEqual([
      { email: 'jan@firma.pl', website: 'https://firma.pl/', source: 'audit' },
    ]);
    expect(emaile).toHaveLength(2);
    expect(emaile.every((m) => m.includes('audyt_mixture.pdf'))).toBe(true);
  });

  it('(R2-2) flaga wył., baza Z migracją 0011: dawny kreator działa tak samo (PDF, 2 maile)', async () => {
    const { env, db } = srodowisko({ flaga: undefined });
    const { res } = await wyslij(env, zPdf({}));
    expect(res.status).toBe(200);
    expect(wiersze(db)).toHaveLength(1);
    expect(emaile).toHaveLength(2);
  });

  it('(R2, −) flaga wył.: zły kształt audit_id i zły telefon NIE dają 400 (pola nieznane jak przed Z2)', async () => {
    const { env } = srodowisko({ flaga: undefined });
    const { res, cialo } = await wyslij(env, zgloszenie({ audit_id: 'xyz', phone: 'abc' }));
    expect(res.status).toBe(200);
    expect(cialo.data).toBeUndefined();
    // Bliźniak: przy fladze włączonej ten sam formularz = 400.
    const wl = srodowisko();
    expect((await wyslij(wl.env, zgloszenie({ audit_id: 'xyz' }))).res.status).toBe(400);
  });

  it('(R2) flaga wył., nieznany audit_id → 200 bez szczegółów (brak bramki 404); flaga wł. → 404', async () => {
    const wyl = srodowisko({ flaga: undefined });
    const a = await wyslij(wyl.env, zgloszenie({ audit_id: nowyIdAudytu() }));
    expect(a.res.status).toBe(200);
    const wl = srodowisko();
    const b = await wyslij(wl.env, zgloszenie({ audit_id: nowyIdAudytu() }));
    expect(b.res.status).toBe(404);
  });
});

// MIX-2498 (spec Z14): kolumna `details` leada z audytu nie niesie adresu strony (score, pdf_key,
// skrót `audyt` z liczbami i kodami), więc reguła retencji czyści tylko `website` i `source_url`.
// Pełny łańcuch: capture-lead (Z2, skrót audytu z KV) → wykonajRetencje po 89 i 91 dniach.
describe('capture-lead → retencja adresu strony (MIX-2498, Z14)', () => {
  const ADRES_Z14 = 'https://sklep-z14.pl/';

  it('(+) details bez adresu; po 89 dniach adres zostaje, po 91 w całym wierszu nie ma adresu, lead zostaje', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { env, kv, db } = srodowisko();
    const idAudytu = await audyt(kv, { client: { ...SZCZEGOLY.client, url: ADRES_Z14 } });
    const norm = safeHttpUrl(ADRES_Z14) as string;
    kv.store.set(
      await kluczCacheAudytu(norm),
      JSON.stringify({
        client: {
          url: norm,
          metrics: { scores: { performance: 55, seo: 90 }, lcp_value: 2.1 },
          tech: { ssl: true },
          audit_results: { NO_PIXEL: true },
        },
      }),
    );
    const { res } = await wyslij(
      env,
      zgloszenie({ audit_id: idAudytu, email: 'ola@poczta-z14.pl', url: ADRES_Z14, score: '61' }),
    );
    expect(res.status).toBe(200);
    const caly = () => db.prepare('SELECT * FROM leads').all() as Record<string, unknown>[];
    const [przed] = caly();
    expect(String(przed.website)).toContain('sklep-z14.pl');
    const details = JSON.parse(String(przed.details)) as Record<string, unknown>;
    expect(Object.keys(details).sort()).toEqual(['audyt', 'pdf_key', 'score']);
    expect(details.audyt).toBeTruthy();
    expect(String(przed.details)).not.toContain('sklep-z14');

    const w89 = await wykonajRetencje(env as never, {
      proba: false,
      teraz: TERAZ + 89 * 86_400_000,
    });
    expect(w89.adresy.usuniete).toBe(0);
    expect(String(caly()[0].website)).toContain('sklep-z14.pl');

    const w91 = await wykonajRetencje(env as never, {
      proba: false,
      teraz: TERAZ + 91 * 86_400_000,
    });
    expect(w91.adresy.usuniete).toBe(1);
    const [po] = caly();
    expect(JSON.stringify(po)).not.toContain('sklep-z14');
    expect(po.email).toBe('ola@poczta-z14.pl');
    expect(po.details).toBe(przed.details);
  });
});
