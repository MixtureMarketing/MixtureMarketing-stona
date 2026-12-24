import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AKCJA_TURNSTILE, AKCJA_TURNSTILE_ZGLOSZENIA } from 'asystent-rdzen';
import { AKCJA_STARTU, pobierzTokenTurnstile } from '@/components/features/asystent/turnstile';
import { __resetTurnstileLoaderForTests, type TurnstileRenderOptions } from '@/utils/turnstile';
import { TURNSTILE_PROD_SITE_KEY } from '@/config/turnstileKey';

const skrypty = () => document.querySelectorAll('script[src*="challenges.cloudflare.com"]');
const kontenery = () => document.querySelectorAll('[data-mm-asystent-captcha]');

/** Atrapa api.js: każdy widget ma własny token `token-<id>`, wydawany po `execute`. */
function atrapa() {
  const opcje: TurnstileRenderOptions[] = [];
  const wykonane = new Set<string>();
  const usuniete: string[] = [];
  const api = {
    render: vi.fn((_c: string | HTMLElement, o: TurnstileRenderOptions) => `w${opcje.push(o)}`),
    execute: vi.fn((w: string | HTMLElement) => void wykonane.add(String(w))),
    reset: vi.fn(),
    getResponse: vi.fn((w?: string | HTMLElement) =>
      wykonane.has(String(w)) ? `token-${String(w)}` : undefined,
    ),
    remove: vi.fn((w: string) => void usuniete.push(w)),
  };
  window.turnstile = api;
  return { api, opcje, usuniete };
}

beforeEach(() => __resetTurnstileLoaderForTests());
afterEach(() => {
  delete window.turnstile;
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('token Turnstile dla widżetu', () => {
  it('bez argumentu daje akcję /start z rdzenia, argument przechodzi bez zmian', async () => {
    const { opcje } = atrapa();
    expect(AKCJA_STARTU).toBe(AKCJA_TURNSTILE);
    await pobierzTokenTurnstile();
    await pobierzTokenTurnstile(AKCJA_TURNSTILE_ZGLOSZENIA);
    await pobierzTokenTurnstile('inna-akcja');
    expect(opcje.map((o) => o.action)).toEqual([
      'asystent-start',
      'asystent-zgloszenie',
      'inna-akcja',
    ]);
  });

  it('klucz z budowy, a bez zmiennej produkcyjny', async () => {
    const { opcje } = atrapa();
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '');
    await pobierzTokenTurnstile();
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '1x00000000000000000000AA');
    await pobierzTokenTurnstile();
    expect(opcje.map((o) => o.sitekey)).toEqual([
      TURNSTILE_PROD_SITE_KEY,
      '1x00000000000000000000AA',
    ]);
  });

  it('równoległe wywołania: osobne widgety, różne tokeny, wszystko posprzątane', async () => {
    const { usuniete } = atrapa();
    const tokeny = await Promise.all([pobierzTokenTurnstile(), pobierzTokenTurnstile('b')]);
    expect(new Set(tokeny).size).toBe(2);
    expect(await pobierzTokenTurnstile()).toBe('token-w3');
    expect(usuniete.sort()).toEqual(['w1', 'w2', 'w3']);
    expect(kontenery()).toHaveLength(0);
  });

  it('wyzwanie staje w kontenerze wpiętym w dokument, inaczej gość go nie kliknie', async () => {
    const { api, usuniete } = atrapa();
    const wDokumencie: boolean[] = [];
    api.render.mockImplementation((c) => {
      const el = c as HTMLElement;
      wDokumencie.push(
        document.body.contains(el) && el.closest('[data-mm-asystent-captcha]') !== null,
      );
      return 'w1';
    });
    await pobierzTokenTurnstile();
    expect(wDokumencie).toEqual([true]);
    expect(usuniete).toEqual(['w1']);
  });

  it('wyzwanie jest widoczne i stoi nad oknem czatu', async () => {
    const { api } = atrapa();
    const widziane: unknown[] = [];
    api.render.mockImplementation((c) => {
      const el = (c as HTMLElement).closest<HTMLElement>('[data-mm-asystent-captcha]')!;
      const styl = getComputedStyle(el);
      widziane.push({
        hidden: el.hidden,
        display: styl.display !== 'none',
        visibility: styl.visibility !== 'hidden',
        opacity: styl.opacity !== '0',
        position: styl.position,
        warstwa: Number(styl.zIndex),
      });
      return 'w1';
    });
    await pobierzTokenTurnstile();
    // Okno czatu ma z-index 2147483000.
    expect(widziane).toEqual([
      {
        hidden: false,
        display: true,
        visibility: true,
        opacity: true,
        position: 'fixed',
        warstwa: 2147483001,
      },
    ]);
  });

  /** Style wyzwania z chwili `render`: jsdom nie liczy układu, więc sprawdzamy deklaracje. */
  async function styleWyzwania() {
    const { api } = atrapa();
    let styl: Record<string, string> = {};
    api.render.mockImplementation((c) => {
      const s = (c as HTMLElement).closest<HTMLElement>('[data-mm-asystent-captcha]')!.style;
      styl = Object.fromEntries(Array.from(s, (n) => [n, s.getPropertyValue(n)]));
      return 'w1';
    });
    await pobierzTokenTurnstile();
    return styl;
  }

  it('wyzwanie nie stoi poza ekranem: środek okna przeglądarki, bez innych przesunięć', async () => {
    const styl = await styleWyzwania();
    expect(styl).toMatchObject({
      position: 'fixed',
      left: '50%',
      top: '50%',
      transform: 'translate(-50%,-50%)',
    });
    // Pełna lista: margines, `translate`, `inset` i inne przesunięcia też byłyby tu widoczne.
    expect(Object.keys(styl).sort()).toEqual(['left', 'position', 'top', 'transform', 'z-index']);
  });

  it('wyzwanie nie ma rozmiaru 0: rozmiar wynika z treści, nic go nie zeruje ani nie przycina', async () => {
    const styl = await styleWyzwania();
    for (const n of [
      'width',
      'height',
      'max-width',
      'max-height',
      'overflow',
      'clip',
      'clip-path',
      'scale',
      'zoom',
    ]) {
      expect(styl[n], n).toBeUndefined();
    }
    expect(styl.transform).not.toContain('scale');
  });

  it('skrypt doładowuje się dopiero przy pierwszym wywołaniu', async () => {
    expect(skrypty()).toHaveLength(0);
    const obietnica = pobierzTokenTurnstile();
    expect(skrypty()).toHaveLength(1);
    atrapa();
    (skrypty()[0] as HTMLScriptElement).onload?.(new Event('load'));
    await expect(obietnica).resolves.toBe('token-w1');
  });

  it('zablokowany skrypt odrzuca i nie zostawia kontenera', async () => {
    const obietnica = pobierzTokenTurnstile();
    (skrypty()[0] as HTMLScriptElement).onerror?.(new Event('error'));
    await expect(obietnica).rejects.toThrow('TURNSTILE_SCRIPT_ERROR');
    expect(kontenery()).toHaveLength(0);
  });

  it('render bez identyfikatora odrzuca', async () => {
    const { api } = atrapa();
    api.render.mockReturnValue('');
    await expect(pobierzTokenTurnstile()).rejects.toThrow('TURNSTILE_RENDER');
    expect(api.execute).not.toHaveBeenCalled();
    expect(kontenery()).toHaveLength(0);
  });

  it('brak tokenu odrzuca po limicie i usuwa widget', async () => {
    vi.useFakeTimers();
    const { api, usuniete } = atrapa();
    api.getResponse.mockReturnValue(undefined);
    const wynik = expect(pobierzTokenTurnstile()).rejects.toThrow('TURNSTILE_TIMEOUT');
    await vi.advanceTimersByTimeAsync(25_000);
    await wynik;
    expect(usuniete).toEqual(['w1']);
    expect(kontenery()).toHaveLength(0);
  });
});
