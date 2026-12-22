import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uruchomCzat, type Czat } from '@/components/features/asystent/uruchom';
import { FORMULARZ, PRYWATNOSC } from '@/functions/api/_asystent/ustawieniaPubliczne';

vi.mock('@/components/features/asystent/turnstile', () => ({
  pobierzTokenTurnstile: vi.fn(async (akcja?: string) => `token-${akcja ?? 'start'}`),
}));

const TAJNE = 'zielony-parasol-7319';
let czat: Czat | undefined;

const kontener = () => document.querySelector<HTMLElement>('[data-mm-asystent]');
const korzen = () => kontener()!.querySelector('asystent-czat')!.shadowRoot!;
const q = <T extends Element = HTMLElement>(s: string) => korzen().querySelector<T>(s)!;

const sse = (...z: Array<[string, unknown]>) =>
  new Response(z.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });

const siec = vi.fn(async (adres: RequestInfo | URL, _init?: RequestInit) => {
  const a = String(adres);
  if (a.endsWith('/start')) return new Response(JSON.stringify({ token: 'sesja-1' }));
  if (a.endsWith('/czat'))
    return sse(
      ['tekst', { delta: `Powtarzam: ${TAJNE}` }],
      ['formularz', { streszczenie: `Opis ${TAJNE}` }],
      ['koniec', { powod: 'straz:pozegnanie' }],
    );
  return new Response(JSON.stringify({ przyjete: true }));
});

beforeEach(() => {
  sessionStorage.clear();
  siec.mockClear();
  vi.stubGlobal('fetch', siec);
});
afterEach(() => {
  czat?.zniszcz();
  czat = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('widżet rdzenia na stronie', () => {
  it('stawia jeden przycisk, chowa go i pokazuje, a zniszcz() sprząta', () => {
    czat = uruchomCzat();
    expect(document.querySelectorAll('asystent-czat')).toHaveLength(1);
    expect(q('.uruchom').getAttribute('aria-label')).toBe(
      'Otwórz czat: Asystent Mixture Marketing',
    );
    czat.pokaz(false);
    expect(kontener()!.hidden).toBe(true);
    czat.pokaz(true);
    expect(kontener()!.hidden).toBe(false);
    czat.zniszcz();
    expect(document.querySelector('asystent-czat')).toBeNull();
    expect(kontener()).toBeNull();
    expect(siec).not.toHaveBeenCalled();
  });

  it('pokazuje przyjętą informację o prywatności z linkiem do polityki', () => {
    czat = uruchomCzat();
    expect(q('.prywatnosc').textContent).toBe(PRYWATNOSC.tekst);
    expect(q<HTMLAnchorElement>('.prywatnosc a').getAttribute('href')).toBe(
      PRYWATNOSC.adresPolityki,
    );
    expect(q('.powitanie').textContent).toBe('Cześć! W czym mogę pomóc?');
  });

  it('rozmowa, formularz i ocena: tylko własne /api, nic w konsoli, analityce ani adresie', async () => {
    const konsola = (['log', 'info', 'warn', 'error', 'debug'] as const).map((n) =>
      vi.spyOn(console, n).mockImplementation(() => undefined),
    );
    const gtag = vi.fn();
    const zaraz = vi.fn();
    const warstwa: unknown[] = [];
    Object.assign(window, { gtag, dataLayer: warstwa, zaraz: { track: zaraz, set: zaraz } });
    const historia = [vi.spyOn(history, 'pushState'), vi.spyOn(history, 'replaceState')];
    const beacon = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon });
    const adresPrzed = location.href;

    czat = uruchomCzat();
    q('.uruchom').click();
    q<HTMLTextAreaElement>('.pisanie textarea').value = TAJNE;
    q('.wyslij').click();
    await vi.waitFor(() => expect(korzen().querySelector('.zgloszenie')).not.toBeNull());

    expect(q('#zg-zgoda-tresc').textContent).toBe(FORMULARZ.tekstZgody);
    q<HTMLInputElement>('#zg-email').value = `${TAJNE}@example.com`;
    q<HTMLInputElement>('.zg-ptaszek input').checked = true;
    q('.zgloszenie button').click();
    await vi.waitFor(() => expect(siec).toHaveBeenCalledTimes(3));

    await vi.waitFor(() => expect(korzen().querySelector('.gwiazdka input')).not.toBeNull());
    const gwiazdka = q<HTMLInputElement>('.gwiazdka input');
    gwiazdka.checked = true;
    gwiazdka.dispatchEvent(new Event('change'));
    q('.ocena button').click();
    await vi.waitFor(() => expect(siec).toHaveBeenCalledTimes(4));

    expect(siec.mock.calls.map((c) => String(c[0]))).toEqual([
      '/api/asystent/start',
      '/api/asystent/czat',
      '/api/asystent/zgloszenie',
      '/api/asystent/ocena',
    ]);
    expect(JSON.parse(String(siec.mock.calls[0][1]?.body))).toEqual({ turnstile: 'token-start' });
    expect(JSON.parse(String(siec.mock.calls[2][1]?.body)).turnstile).toBe(
      'token-asystent-zgloszenie',
    );
    for (const s of [...konsola, ...historia, gtag, zaraz, beacon]) {
      expect(JSON.stringify(s.mock.calls)).not.toContain(TAJNE);
    }
    expect(JSON.stringify(warstwa)).not.toContain(TAJNE);
    expect(location.href).toBe(adresPrzed);
  });

  it('zniszcz() przerywa trwającą odpowiedź', async () => {
    let sygnal: AbortSignal | null | undefined;
    siec.mockImplementationOnce(async () => new Response(JSON.stringify({ token: 's' })));
    siec.mockImplementationOnce(async (_a, init) => {
      sygnal = init?.signal;
      return new Response(new ReadableStream(), {
        headers: { 'content-type': 'text/event-stream' },
      });
    });
    czat = uruchomCzat();
    q('.uruchom').click();
    q('.startowy').click();
    await vi.waitFor(() => expect(sygnal).toBeDefined());
    expect(sygnal!.aborted).toBe(false);
    czat.zniszcz();
    czat = undefined;
    expect(sygnal!.aborted).toBe(true);
  });

  it('nieudany Turnstile pokazuje odmowę widżetu i nie woła serwera', async () => {
    const { pobierzTokenTurnstile } = await import('@/components/features/asystent/turnstile');
    vi.mocked(pobierzTokenTurnstile).mockRejectedValueOnce(new Error('TURNSTILE_SCRIPT_ERROR'));
    czat = uruchomCzat();
    q('.uruchom').click();
    q('.startowy').click();
    await vi.waitFor(() => expect(q('.wiad.blad').textContent).toContain('że jesteś człowiekiem'));
    expect(siec).not.toHaveBeenCalled();
  });
});
