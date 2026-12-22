// Token Turnstile dla widżetu czatu (MIX-3274): osobny widget na każde wywołanie, więc równoległe
// wywołania nie biorą sobie tokenów, a token nigdy nie jest użyty drugi raz. Skrypt api.js doładowuje
// się dopiero przy pierwszym wywołaniu. Błąd = odrzucona obietnica, odmowę pokazuje widżet.
import { getTurnstileToken, removeTurnstile, renderInvisibleTurnstile } from '@/utils/turnstile';
import { resolveTurnstileSiteKey } from '@/config/turnstileKey';

/** Równa AKCJA_TURNSTILE rdzenia (serwer ją sprawdza); zgodności pilnuje test. */
export const AKCJA_STARTU = 'asystent-start';

export async function pobierzTokenTurnstile(akcja: string = AKCJA_STARTU): Promise<string> {
  // Pusty, dopóki Cloudflare nie zażąda kliknięcia; wtedy wyzwanie stoi nad oknem czatu.
  const miejsce = document.createElement('div');
  miejsce.setAttribute('data-mm-asystent-captcha', '');
  miejsce.style.cssText =
    'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483001';
  document.body.appendChild(miejsce);
  let widget: string | undefined;
  try {
    const klucz = resolveTurnstileSiteKey(import.meta.env.VITE_TURNSTILE_SITE_KEY);
    widget = await renderInvisibleTurnstile(miejsce, klucz, { action: akcja });
    if (!widget) throw new Error('TURNSTILE_RENDER');
    return await getTurnstileToken(widget);
  } finally {
    if (widget) removeTurnstile(widget);
    miejsce.remove();
  }
}
