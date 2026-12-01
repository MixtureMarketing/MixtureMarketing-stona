// MIX-2500 (spec Z10, K2/K3): IP odwiedzającego nigdy nie trafia do KV ani D1 wprost.
// Klucz licznika = HMAC-SHA-256(sól z wiązania AUDIT_IP_SALT, IP po normalizacji). Brak soli
// = 503 przed czymkolwiek (0 zapisów KV/D1, 0 żądań, linia logu bez IP). Przegląd: żaden
// zapis KV/D1 na ścieżce audytu (run_audit, capture-lead) nie zawiera wzorca IPv4/IPv6.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { onRequestPost as runAudit } from './run_audit';
import { onRequestPost as captureLead } from './capture-lead';
import { kluczSzczegolow, nowyIdAudytu } from './_szczegolyAudytu';
import { gateLimits, ipSkrot, type GateStore } from '../_shared/publicGate';
import { createFakeKV, fnContext } from '../../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';
import { MIGRACJE_WEJSC } from '../../../tests/helpers/wejsciaLinear';

type Handler = (ctx: never) => Promise<Response>;
const SOL = 'sol-testowa-skrotu-ip-0123456789abcdef';
const SOL2 = 'inna-sol-skrotu-ip-fedcba9876543210xyz';
const IP4 = '203.0.113.7';
const IP6 = '2001:db8:abcd:12:a1b2:c3d4:e5f6:7';
const HEX64 = /^[0-9a-f]{64}$/;

// Wzorce przeglądu: IPv4 (cztery liczby 0–255 z kropkami) i IPv6 (≥ 3 grupy z dwukropkiem
// albo skrót „::”). Znaczniki czasu ISO mają najwyżej 2 dwukropki, więc nie pasują.
const WZOR_IPV4 =
  /(?<![0-9.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![0-9.])/;
const WZOR_IPV6 = /(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}|[0-9a-f]{0,4}::[0-9a-f]{0,4}/i;
// Adres serwera badanej strony z atrapy DNS: to nie jest IP odwiedzającego. Jedyny dopuszczony.
const IP_CELU = '93.184.216.34';
const bezIp = (s: string) => {
  const t = s.split(IP_CELU).join('');
  return !WZOR_IPV4.test(t) && !WZOR_IPV6.test(t);
};

const HTML_CT = { 'content-type': 'text/html; charset=utf-8' };
const PSI_OK = {
  lighthouseResult: {
    audits: { 'largest-contentful-paint': { numericValue: 1800 } },
    categories: { performance: { score: 0.91 }, seo: { score: 0.9 } },
  },
};
class HTMLRewriterStub {
  on() {
    return this;
  }
  transform(res: Response) {
    return res;
  }
}

let zadania: string[];
let logi: string[];
beforeEach(() => {
  zadania = [];
  logi = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      zadania.push(u);
      if (u.includes('challenges.cloudflare.com')) {
        const token = new URLSearchParams(String(init?.body)).get('response');
        return new Response(
          JSON.stringify({
            success: token === 'good',
            hostname: 'mixturemarketing.pl',
            action: 'audit_run',
          }),
        );
      }
      if (u.startsWith('https://cloudflare-dns.com/')) {
        const type = new URL(u).searchParams.get('type');
        const Answer = type === 'A' ? [{ type: 1, data: IP_CELU }] : [];
        return new Response(JSON.stringify({ Status: 0, Answer }));
      }
      if (u.includes('pagespeedonline')) return new Response(JSON.stringify(PSI_OK));
      if (u.includes('places.googleapis')) return new Response(JSON.stringify({ places: [] }));
      if (u.includes('resend')) return new Response('{}');
      return new Response('<html><title>Sklep</title></html>', { status: 200, headers: HTML_CT });
    }),
  );
  vi.stubGlobal('HTMLRewriter', HTMLRewriterStub);
  const zbierz = (...a: unknown[]) => {
    logi.push(a.map(String).join(' '));
  };
  vi.spyOn(console, 'error').mockImplementation(zbierz);
  vi.spyOn(console, 'warn').mockImplementation(zbierz);
  vi.spyOn(console, 'log').mockImplementation(zbierz);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Zapis {
  klucz: string;
  wartosc: string;
}
function kvZapisy() {
  const kv = createFakeKV();
  const zapisy: Zapis[] = [];
  const { put } = kv;
  (kv as { put: unknown }).put = async (k: string, v: string) => {
    zapisy.push({ klucz: k, wartosc: String(v) });
    return put(k, v);
  };
  return { kv, zapisy };
}

async function audyt(kv: unknown, ip: string, sol: string | undefined) {
  const ctx = fnContext({
    env: {
      CACHE: kv,
      GOOGLE_BACKEND_KEY: 'key',
      DB: {},
      TURNSTILE_SECRET: 'secret',
      AUDIT_NA_ZYWO: '1',
      AUDIT_IP_SALT: sol,
    },
    body: { url: 'https://sklep-z10.pl/oferta', captcha_token: 'good' },
    headers: { 'cf-connecting-ip': ip },
  }) as { _waitUntil: Promise<unknown>[] };
  const res = await (runAudit as unknown as Handler)(ctx as never);
  await Promise.all(ctx._waitUntil);
  return res;
}

function srodowiskoLeada(sol: string | undefined) {
  const { DB, db } = d1Sqlite(MIGRACJE_WEJSC);
  const { kv, zapisy } = kvZapisy();
  const env = {
    DB,
    CACHE: kv,
    RESEND_API_KEY: 're_test',
    NOTIFY_EMAIL: 'agencja@example.com',
    TURNSTILE_SECRET: 'secret',
    AUDIT_NA_ZYWO: '1',
    AUDIT_IP_SALT: sol,
  };
  return { env, db, kv, zapisy };
}

async function lead(env: unknown, ip: string, auditId?: string) {
  const fd = new FormData();
  const pola: Record<string, string> = {
    email: 'osoba@firma.pl',
    url: 'https://sklep-z10.pl',
    captcha_token: 'good',
    phone: '+48 500 600 700',
    marketing_consent: '1',
  };
  if (auditId) pola.audit_id = auditId;
  for (const [k, v] of Object.entries(pola)) fd.append(k, v);
  const request = new Request('https://x/api/audit/capture-lead', {
    method: 'POST',
    body: fd,
    headers: { 'cf-connecting-ip': ip },
  });
  return (await (captureLead as unknown as Handler)({
    request,
    env,
    waitUntil: () => undefined,
  } as never)) as Response;
}

/** Cała zawartość bazy (wszystkie tabele) jako tekst. */
function zrzutBazy(db: ReturnType<typeof d1Sqlite>['db']): string {
  const tabele = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as { name: string }[];
  return tabele
    .map((t) => `${t.name}:${JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())}`)
    .join('\n');
}

describe('ipSkrot: HMAC-SHA-256 z solą (K2/K3)', () => {
  it('wartość ≠ IP, 64 znaki hex, bez wzorca IP', async () => {
    for (const ip of [IP4, IP6]) {
      const h = await ipSkrot(SOL, ip);
      expect(h).toMatch(HEX64);
      expect(h).not.toContain(ip);
      expect(bezIp(h)).toBe(true);
    }
  });

  it('nie da się odwrócić przez skrót samego IP: ≠ SHA-256(IP), ≠ HMAC z pustym kluczem', async () => {
    for (const ip of [IP4, IP6, '1.2.3.4']) {
      const h = await ipSkrot(SOL, ip);
      const formy = [ip, ip.toLowerCase(), '2001:db8:abcd:12::/64', `v1|audit-ip|${ip}`];
      for (const f of formy) {
        expect(h).not.toBe(createHash('sha256').update(f).digest('hex'));
        expect(h).not.toBe(createHmac('sha256', '').update(f).digest('hex'));
        expect(h).not.toBe(createHmac('sha256', f).update(f).digest('hex'));
      }
    }
  });

  it('ta sama sól + to samo IP → ten sam skrót; inna sól → inny skrót', async () => {
    expect(await ipSkrot(SOL, IP4)).toBe(await ipSkrot(SOL, IP4));
    expect(await ipSkrot(SOL, IP6)).toBe(await ipSkrot(SOL, IP6));
    expect(await ipSkrot(SOL2, IP4)).not.toBe(await ipSkrot(SOL, IP4));
    expect(await ipSkrot(SOL2, IP6)).not.toBe(await ipSkrot(SOL, IP6));
    // Bliźniak: inne IP z tą samą solą → inny skrót.
    expect(await ipSkrot(SOL, '203.0.113.8')).not.toBe(await ipSkrot(SOL, IP4));
  });

  it('wynik zgodny z HMAC-SHA-256(sól, znormalizowane IP) — klucz to sól, nie stała', async () => {
    const oczek = createHmac('sha256', SOL).update('v1|audit-ip|203.0.113.7').digest('hex');
    expect(await ipSkrot(SOL, IP4)).toBe(oczek);
  });

  it('IPv6 normalizowane: zapisy tego samego /64 (wielkie litery, zera, pełna postać) → jeden skrót', async () => {
    const bazowy = await ipSkrot(SOL, IP6);
    for (const forma of [
      '2001:DB8:ABCD:12:A1B2:C3D4:E5F6:7',
      '2001:0db8:abcd:0012:a1b2:c3d4:e5f6:0007',
      '2001:db8:abcd:12::1',
      '2001:db8:abcd:0012:ffff:ffff:ffff:ffff',
    ])
      expect(await ipSkrot(SOL, forma), forma).toBe(bazowy);
    // Bliźniak: inny /64 → inny skrót.
    expect(await ipSkrot(SOL, '2001:db8:abcd:13::1')).not.toBe(bazowy);
    // IPv4 zmapowany = to samo co IPv4.
    expect(await ipSkrot(SOL, '::ffff:203.0.113.7')).toBe(await ipSkrot(SOL, IP4));
  });
});

describe('gateLimits: brak soli = 503 bez zapisu (K2)', () => {
  const req = new Request('https://x/api', { headers: { 'cf-connecting-ip': IP4 } });
  const LIM = { name: 't', ipLimit: 5, ipWindowSec: 3600, dailyBudget: 100 };
  it.each([
    ['brak', undefined],
    ['pusta', ''],
    ['31 znaków', 'x'.repeat(31)],
  ])('sól %s → 503 „brak soli skrótu IP”, 0 zapisów, log bez IP', async (_n, sol) => {
    const puts: string[] = [];
    const kv: GateStore = { get: async () => null, put: async (k) => void puts.push(k) };
    const r = await gateLimits(kv, req, { ...LIM, ipSalt: sol });
    expect(r).toMatchObject({ ok: false, status: 503, reason: 'brak soli skrótu IP' });
    expect(puts).toEqual([]);
    expect(logi.join('\n')).not.toContain(IP4);
  });
  it('bliźniak: sól 32 znaki → ok, klucz = skrót', async () => {
    const puts: string[] = [];
    const kv: GateStore = { get: async () => null, put: async (k) => void puts.push(k) };
    const sol = 'y'.repeat(32);
    expect(await gateLimits(kv, req, { ...LIM, ipSalt: sol })).toEqual({ ok: true });
    expect(puts).toContain(`gate:t:ip:${await ipSkrot(sol, IP4)}`);
    expect(puts.every(bezIp)).toBe(true);
  });
});

describe('run_audit i capture-lead: brak soli = 503, zero zapisów (K2/K3)', () => {
  it.each([
    ['brak', undefined],
    ['pusta', ''],
    ['za krótka', 'krotka'],
  ])('run_audit, sól %s → 503, 0 KV, 0 żądań, log bez IP', async (_n, sol) => {
    const kv = createFakeKV();
    const res = await audyt(kv, IP4, sol);
    expect(res.status).toBe(503);
    expect(kv.ops.put).toBe(0);
    expect(kv.ops.get).toBe(0);
    expect(zadania).toEqual([]);
    expect(logi.join('\n')).toContain('brak soli skrótu IP');
    expect(logi.join('\n')).not.toContain(IP4);
  });

  it('run_audit: brak soli → 503 także przy trafieniu w cache (bez „obejścia” przez cache)', async () => {
    const { kv } = kvZapisy();
    expect((await audyt(kv, IP4, SOL)).status).toBe(200);
    const przed = kv.ops.put;
    const res = await audyt(kv, IP4, undefined);
    expect(res.status).toBe(503);
    expect(kv.ops.put).toBe(przed);
  });

  it.each([
    ['brak', undefined],
    ['pusta', ''],
  ])('capture-lead, sól %s → 503, 0 KV, 0 wierszy D1, 0 żądań, log bez IP', async (_n, sol) => {
    const { env, db, kv } = srodowiskoLeada(sol);
    const res = await lead(env, IP6);
    expect(res.status).toBe(503);
    expect(kv.ops.put).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM leads').get() as { n: number }).n).toBe(0);
    expect(zadania).toEqual([]);
    expect(logi.join('\n')).not.toMatch(/2001:db8/i);
  });

  it('bliźniak: capture-lead z solą → 200 i jeden wiersz', async () => {
    const { env, db } = srodowiskoLeada(SOL);
    expect((await lead(env, IP6)).status).toBe(200);
    expect((db.prepare('SELECT COUNT(*) AS n FROM leads').get() as { n: number }).n).toBe(1);
  });
});

describe('przegląd: żaden zapis KV/D1 ścieżki audytu nie zawiera IP (K3)', () => {
  it.each([
    ['IPv4', IP4],
    ['IPv6', IP6],
    ['IPv4 zmapowany', '::ffff:203.0.113.7'],
  ])(
    'run_audit (%s): każdy klucz i wartość KV bez wzorca IP; licznik IP = skrót',
    async (_n, ip) => {
      const { kv, zapisy } = kvZapisy();
      expect((await audyt(kv, ip, SOL)).status).toBe(200);
      expect(zapisy.length).toBeGreaterThan(2);
      for (const z of zapisy) {
        expect(bezIp(z.klucz), z.klucz).toBe(true);
        expect(bezIp(z.wartosc), z.klucz).toBe(true);
      }
      const licznik = zapisy.find((z) => z.klucz.startsWith('gate:audit-run:ip:'));
      expect(licznik?.klucz).toBe(`gate:audit-run:ip:${await ipSkrot(SOL, ip)}`);
    },
  );

  it.each([
    ['IPv4', IP4],
    ['IPv6', IP6],
  ])('capture-lead (%s): KV i cała baza D1 bez wzorca IP; licznik IP = skrót', async (_n, ip) => {
    const { env, db, kv, zapisy } = srodowiskoLeada(SOL);
    const id = nowyIdAudytu();
    kv.store.set(
      kluczSzczegolow(id),
      JSON.stringify({ client: { url: 'https://sklep-z10.pl/', total_score: 70 } }),
    );
    expect((await lead(env, ip, id)).status).toBe(200);
    expect(zapisy.length).toBeGreaterThan(1);
    for (const z of zapisy) {
      expect(bezIp(z.klucz), z.klucz).toBe(true);
      expect(bezIp(z.wartosc), z.klucz).toBe(true);
    }
    const licznik = zapisy.find((z) => z.klucz.startsWith('gate:audit-lead:ip:'));
    expect(licznik?.klucz).toBe(`gate:audit-lead:ip:${await ipSkrot(SOL, ip)}`);
    const baza = zrzutBazy(db);
    expect(baza).toContain('osoba@firma.pl'); // przegląd nie jest pusty
    expect(bezIp(baza)).toBe(true);
  });

  it('wzorce przeglądu łapią IP (test testu): IPv4, IPv6 pełne, skrócone i /64', () => {
    for (const s of [IP4, IP6, '2001:db8:abcd:12::/64', '::ffff:1.2.3.4', 'gate:x:ip:10.0.0.1'])
      expect(bezIp(s), s).toBe(false);
    for (const s of ['2026-11-30T12:00:00.000Z', 'a'.repeat(64), 'gate:audit-run:day:2026-11-30'])
      expect(bezIp(s), s).toBe(true);
  });
});
