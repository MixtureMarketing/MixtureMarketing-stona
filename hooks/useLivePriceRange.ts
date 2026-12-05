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
  LIVE_PRICE_STALL_MS,
  answersHash,
} from '../components/features/calculator/livePrice';

/** MIX-2843: niezużyty token Turnstile starszy niż to (ms) nie idzie do serwera (ważny 300 s). */
const CAPTCHA_MAX_AGE_MS = 240_000;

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
  // MIX-2843: token Turnstile zamówiony, a jeszcze niezużyty. Tokeny idą po kolei (tokenChain),
  // więc zapytanie anulowane zmianą odpowiedzi zostawia swój token następnemu, zamiast dokładać
  // kolejny do kolejki (n szybkich zmian = n tokenów w kolejce = „Liczę…” do samej wysyłki).
  const pendingCaptcha = useRef<Promise<{ token: string; at: number }> | null>(null);
  // MIX-2843: limit ciągłego „Liczę…”, liczony od pierwszego wejścia w liczenie: kolejne zmiany
  // odpowiedzi go nie przesuwają, zdejmuje go dopiero wynik (cena albo błąd).
  const stallTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const captchaRef = useRef(getCaptchaToken);
  const answersRef = useRef(answers);
  useEffect(() => {
    captchaRef.current = getCaptchaToken;
    answersRef.current = answers;
  });

  useEffect(() => {
    const stall = stallTimer;
    return () => clearTimeout(stall.current);
  }, []);

  const hash = answersHash(answers);
  const hasAnswers = hash !== '[]';

  useEffect(() => {
    if (!enabled || !hasAnswers) return;
    /** Wynik (cena albo błąd) kończy „Liczę…”: zdejmuje limit i ustawia stan. */
    const settle = (next: LivePriceState) => {
      clearTimeout(stallTimer.current);
      stallTimer.current = undefined;
      setState(next);
    };
    const cached = memo.current.get(hash);
    if (cached) {
      settle({ status: 'ok', priceRange: cached.priceRange, scope: cached.scope });
      return;
    }
    if (unavailable.current) {
      settle({ status: 'error', priceRange: null });
      return;
    }

    let cancelled = false;
    let gapTimer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    /** Token Turnstile: niezużyty z kolejki (świeży) albo nowe zamówienie. */
    const takeCaptcha = async (): Promise<string> => {
      let p = pendingCaptcha.current;
      if (!p) {
        p = captchaRef.current().then((token) => ({ token, at: Date.now() }));
        pendingCaptcha.current = p;
      }
      let got: { token: string; at: number };
      try {
        got = await p;
      } catch (e) {
        if (pendingCaptcha.current === p) pendingCaptcha.current = null;
        throw e;
      }
      // Anulowane zapytanie nie zużywa tokenu: zostaje dla następnego.
      if (cancelled) throw new Error('MIX2843_CANCELLED');
      if (pendingCaptcha.current === p) pendingCaptcha.current = null;
      // Token leżał za długo (Turnstile ważny 300 s): zamów nowy.
      if (Date.now() - got.at > CAPTCHA_MAX_AGE_MS) return takeCaptcha();
      return got.token;
    };
    const timer = setTimeout(async () => {
      // Po LIVE_PRICE_STALL_MS bez wyniku: komunikat zamiast „Liczę…”; zapytanie w drodze może
      // jeszcze przynieść cenę (status ok).
      stallTimer.current ??= setTimeout(() => {
        stallTimer.current = undefined;
        setState((s) => (s.status === 'loading' ? { status: 'error', priceRange: null } : s));
      }, LIVE_PRICE_STALL_MS);
      setState((s) => ({ status: 'loading', priceRange: s.priceRange, scope: s.scope }));
      const send = async (withCaptcha: boolean) => {
        const gap = lastSent.current + LIVE_PRICE_MIN_GAP_MS - Date.now();
        if (gap > 0) await new Promise<void>((resolve) => (gapTimer = setTimeout(resolve, gap)));
        const payload = withCaptcha
          ? { answers: answersRef.current, captcha_token: await takeCaptcha() }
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
          settle({ status: 'ok', priceRange: res.priceRange, scope: res.scope });
        } else {
          if (isPreviewUnavailable(res.status)) unavailable.current = true;
          const status = res.status === 429 ? 'rateLimited' : 'error';
          settle({ status, priceRange: null });
        }
      } catch (e) {
        if (!cancelled) {
          settle({ status: isTurnstileFailure(e) ? 'captcha' : 'error', priceRange: null });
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
