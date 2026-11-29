// Widełki na żywo (MIX-1385, Z5 z MIX-1377): po 400 ms ciszy od ostatniej zmiany odpowiedzi pyta
// serwer o podgląd, pamięta wynik dla tych samych odpowiedzi (0 nowych zapytań przy powrocie do
// wcześniejszego zestawu) i nie zapamiętuje błędów. Wyłączony przełącznik = zero zapytań.
// MIX-1495: między zapytaniami co najmniej 1 s (kolejne odpowiedzi w tym czasie łączą się w jedno
// zapytanie z ostatnim stanem), a jedna odpowiedź 503 (limiter KV) jest ponawiana raz po tym
// odstępie, bez pokazywania błędu.
import { useEffect, useRef, useState } from 'react';
import { isPreviewUnavailable, requestPricePreview } from '../services/pricePreviewService';
import type { PriceRange } from '../services/calculatorService';
import type { ScopeItem } from '../services/pricePreviewService';
import {
  LIVE_PRICE_DEBOUNCE_MS,
  LIVE_PRICE_MIN_GAP_MS,
  answersHash,
} from '../components/features/calculator/livePrice';

export type LivePriceStatus = 'idle' | 'loading' | 'ok' | 'rateLimited' | 'error' | 'captcha';

/** MIX-1864/MIX-2405: błąd pobrania tokenu Turnstile (TURNSTILE_NOT_READY, _TIMEOUT, _EMPTY_TOKEN, ...). */
const isTurnstileFailure = (e: unknown): boolean =>
  e instanceof Error && e.message.startsWith('TURNSTILE_');

export interface LivePriceState {
  status: LivePriceStatus;
  /**
   * Ostatnie znane widełki (zostają widoczne w trakcie liczenia nowych). MIX-1466: po błędzie,
   * przekroczeniu czasu albo 429 = null, bo stara cena nie pasuje już do nowych odpowiedzi.
   */
  priceRange: PriceRange | null;
  /**
   * MIX-1790: lista „Twój zakres" z tej samej odpowiedzi podglądu (kontrakt v2). Brak = serwer v1,
   * błąd albo jeszcze nic; jak widełki zostaje w trakcie liczenia i znika po błędzie.
   */
  scope?: ScopeItem[];
}

interface Options {
  enabled: boolean;
  /** Odpowiedzi już ograniczone do kodów publicznych (pickAnswers). */
  answers: Record<string, unknown>;
  /** Token Turnstile dla pierwszego zapytania (potem serwer wydaje token podglądu). */
  getCaptchaToken: () => Promise<string>;
}

const IDLE: LivePriceState = { status: 'idle', priceRange: null };

export function useLivePriceRange({ enabled, answers, getCaptchaToken }: Options): LivePriceState {
  const [state, setState] = useState<LivePriceState>(IDLE);
  const memo = useRef(new Map<string, { priceRange: PriceRange; scope?: ScopeItem[] }>());
  const previewToken = useRef<string | undefined>(undefined);
  // MIX-1466: endpoint podglądu nie istnieje na tym wdrożeniu (404/405/501): do przeładowania
  // strony już nie pytamy (ani serwera, ani Turnstile), pasek pokazuje komunikat zastępczy.
  const unavailable = useRef(false);
  // MIX-1495: chwila ostatniego wysłania zapytania (ms epoki); 0 = jeszcze nie pytaliśmy.
  const lastSent = useRef(0);
  const captchaRef = useRef(getCaptchaToken);
  const answersRef = useRef(answers);
  useEffect(() => {
    captchaRef.current = getCaptchaToken;
    answersRef.current = answers;
  });

  const hash = answersHash(answers);
  const hasAnswers = hash !== '[]';

  useEffect(() => {
    if (!enabled || !hasAnswers) return;
    const cached = memo.current.get(hash);
    if (cached) {
      setState({ status: 'ok', priceRange: cached.priceRange, scope: cached.scope });
      return;
    }
    if (unavailable.current) {
      setState({ status: 'error', priceRange: null });
      return;
    }

    let cancelled = false;
    let gapTimer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setState((s) => ({ status: 'loading', priceRange: s.priceRange, scope: s.scope }));
      const send = async (withCaptcha: boolean) => {
        const gap = lastSent.current + LIVE_PRICE_MIN_GAP_MS - Date.now();
        if (gap > 0) await new Promise<void>((resolve) => (gapTimer = setTimeout(resolve, gap)));
        const payload = withCaptcha
          ? { answers: answersRef.current, captcha_token: await captchaRef.current() }
          : { answers: answersRef.current, preview_token: previewToken.current };
        lastSent.current = Date.now();
        return requestPricePreview(payload, controller.signal);
      };
      try {
        let res = await send(!previewToken.current);
        // MIX-1495: 503 = limiter KV chwilowo odmówił; jedno ponowienie po odstępie, bez błędu.
        if (!res.ok && res.status === 503) res = await send(!previewToken.current);
        // Token podglądu wygasł albo został odrzucony: jeden powrót do Turnstile.
        if (!res.ok && (res.status === 401 || res.status === 403) && previewToken.current) {
          previewToken.current = undefined;
          res = await send(true);
        }
        if (cancelled) return;
        if (res.ok) {
          if (res.previewToken) previewToken.current = res.previewToken;
          memo.current.set(hash, { priceRange: res.priceRange, scope: res.scope });
          setState({ status: 'ok', priceRange: res.priceRange, scope: res.scope });
        } else {
          if (isPreviewUnavailable(res.status)) unavailable.current = true;
          const status = res.status === 429 ? 'rateLimited' : 'error';
          setState({ status, priceRange: null });
        }
      } catch (e) {
        if (!cancelled) {
          setState({ status: isTurnstileFailure(e) ? 'captcha' : 'error', priceRange: null });
        }
      }
    }, LIVE_PRICE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(gapTimer);
      controller.abort();
    };
  }, [enabled, hash, hasAnswers]);

  return enabled && hasAnswers ? state : IDLE;
}
