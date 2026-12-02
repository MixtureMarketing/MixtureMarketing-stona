// MIX-2591 (formy ataku A12, A13 z werdyktu MIX-2500): gateLimits przyjmuje podany `ipHash`
// tylko jako 64 małe znaki hex (wynik ipSkrot). Każda inna wartość = 503 przed jakimkolwiek
// odczytem/zapisem KV i bez żądań wychodzących; linia logu bez IP.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { gateLimits, ipSkrot, type GateStore } from './publicGate';

const SOL = 'sol-testowa-skrotu-ip-0123456789abcdef';
const IP4 = '203.0.113.7';
const IP6 = '2001:db8:abcd:12:a1b2:c3d4:e5f6:7';
const LIM = { name: 't', ipLimit: 5, ipWindowSec: 3600, dailyBudget: 100, ipSalt: SOL };
const req = () => new Request('https://x/api', { headers: { 'cf-connecting-ip': IP4 } });

function sledzonyKv() {
  const gets: string[] = [];
  const puts: string[] = [];
  const kv: GateStore = {
    get: async (k) => {
      gets.push(k);
      return null;
    },
    put: async (k) => void puts.push(k),
  };
  return { kv, gets, puts };
}

let logi: string[];
let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  logi = [];
  fetchSpy = vi.fn(async () => new Response('nie'));
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logi.push(a.join(' ')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('gateLimits: ipHash spoza ^[0-9a-f]{64}$ = 503 bez KV (MIX-2591)', () => {
  const dobry = 'a'.repeat(64);
  const toStringHex = { toString: () => dobry } as unknown as string;
  it.each([
    ['A12 pusty', ''],
    ['A13 IPv4 wprost', IP4],
    ['A13 IPv6 wprost', IP6],
    ['wielkie litery hex', 'A'.repeat(64)],
    ['mieszane wielkie/małe', 'Ab'.repeat(32)],
    ['63 znaki', 'a'.repeat(63)],
    ['65 znaków', 'a'.repeat(65)],
    ['65 znaków, poprawny skrót + sufiks', `${dobry}0`],
    ['65 znaków, prefiks + poprawny skrót', `0${dobry}`],
    ['64 znaki z „g”', `${'a'.repeat(63)}g`],
    ['skrót z nową linią', `${dobry}\n`],
    ['null', null as unknown as string],
    ['obiekt udający hex (nie-string)', toStringHex],
  ])('%s → 503 „nieprawidłowy skrót IP”, 0 get, 0 put, 0 fetch', async (_n, ipHash) => {
    const { kv, gets, puts } = sledzonyKv();
    const r = await gateLimits(kv, req(), { ...LIM, ipHash });
    expect(r).toMatchObject({ ok: false, status: 503, reason: 'nieprawidłowy skrót IP' });
    expect(gets).toEqual([]);
    expect(puts).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(logi.join('\n')).not.toContain(IP4);
    expect(logi.join('\n')).toContain('[gate:t] odmowa 503: nieprawidłowy skrót IP');
  });

  it('noga dodatnia: prawdziwy skrót z solą → ok, klucz = ten skrót', async () => {
    const skrot = await ipSkrot(SOL, IP4);
    expect(skrot).toMatch(/^[0-9a-f]{64}$/);
    const { kv, puts } = sledzonyKv();
    expect(await gateLimits(kv, req(), { ...LIM, ipHash: skrot })).toEqual({ ok: true });
    expect(puts).toContain(`gate:t:ip:${skrot}`);
    expect(puts.some((k) => k.includes(IP4))).toBe(false);
  });

  it('bliźniak: brak ipHash → bramka liczy skrót sama (bez zmian)', async () => {
    const { kv, puts } = sledzonyKv();
    expect(await gateLimits(kv, req(), LIM)).toEqual({ ok: true });
    expect(puts).toContain(`gate:t:ip:${await ipSkrot(SOL, IP4)}`);
  });

  it('W13: getter zwracający najpierw 64 hex, potem IP → klucz = sprawdzona wartość, bez IP', async () => {
    const skrot = await ipSkrot(SOL, IP4);
    let odczyty = 0;
    const limits = {
      ...LIM,
      get ipHash() {
        odczyty += 1;
        return odczyty === 1 ? skrot : IP4;
      },
    };
    const { kv, puts } = sledzonyKv();
    expect(await gateLimits(kv, req(), limits)).toEqual({ ok: true });
    expect(odczyty).toBe(1);
    expect(puts).toContain(`gate:t:ip:${skrot}`);
    expect(puts.some((k) => k.includes(IP4))).toBe(false);
  });

  it('kolejne wywołania z tym samym poprawnym skrótem → oba ok (regex bez stanu)', async () => {
    const skrot = await ipSkrot(SOL, IP4);
    const { kv } = sledzonyKv();
    for (let i = 0; i < 3; i++)
      expect(await gateLimits(kv, req(), { ...LIM, ipHash: skrot })).toEqual({ ok: true });
  });

  it('kolejność: brak soli ma pierwszeństwo przed złym ipHash', async () => {
    const { kv } = sledzonyKv();
    const r = await gateLimits(kv, req(), { ...LIM, ipSalt: undefined, ipHash: IP4 });
    expect(r).toMatchObject({ status: 503, reason: 'brak soli skrótu IP' });
  });
});
