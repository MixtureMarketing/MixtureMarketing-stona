// Widełki na żywo (MIX-1385, Z5 z MIX-1377): po 200 ms ciszy od ostatniej zmiany odpowiedzi pyta
// serwer o podgląd (MIX-2868: pierwsze zapytanie bez zwłoki), pamięta wynik dla tych samych odpowiedzi (0 nowych zapytań przy powrocie do
// wcześniejszego zestawu) i nie zapamiętuje błędów. Wyłączony przełącznik = zero zapytań.
// MIX-1495: między zapytaniami co najmniej 1 s (kolejne odpowiedzi w tym czasie łączą się w jedno
// zapytanie z ostatnim stanem), a jedna odpowiedź 503 (limiter KV) jest ponawiana raz po tym
// odstępie, bez pokazywania błędu.
import { useCallback, useEffect, useRef, useState } from 'react';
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
  /**
   * MIX-1466: użytkownik już dotknął kalkulatora (pierwsza interakcja). Token Turnstile
   * zamawiamy wtedy z góry, żeby pierwsza zmiana odpowiedzi nie czekała ~1,5 s na Turnstile.
   * Do serwera nic nie idzie, dopóki nie ma odpowiedzi.
   */
  warm?: boolean;
}

const IDLE: LivePriceState = { status: 'idle', priceRange: null };

export function useLivePriceRange({
  enabled,
  answers,
  getCaptchaToken,
  warm = false,
}: Options): LivePriceState {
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
  // MIX-1466: zapytanie z tokenem Turnstile w drodze. Nie przerywamy go zmianą odpowiedzi (token
  // Turnstile jest jednorazowy, przerwanie = drugi Turnstile, 4,9 s „Liczę…” na Preview); jego
  // odpowiedź daje token podglądu, na który czekają następne zapytania.
  const issuing = useRef<Promise<void> | null>(null);
  // MIX-1466: przerwanie zapytań z Turnstile przy wyłączeniu paska albo odmontowaniu.
  const issueAbort = useRef<AbortController | null>(null);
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

  useEffect(() => {
    if (!enabled) return;
    const c = new AbortController();
    issueAbort.current = c;
    return () => {
      c.abort();
      if (issueAbort.current === c) issueAbort.current = null;
    };
  }, [enabled]);

  const hash = answersHash(answers);
  const hasAnswers = hash !== '[]';

  /**
   * Zamówienie tokenu Turnstile. `quiet` (zamówienie z góry, przed pierwszą odpowiedzią): błąd nie
   * zostaje w kolejce i nie daje komunikatu, następne pobranie zamówi nowy token. Bez `quiet` błąd
   * czeka w kolejce na zapytanie i kończy się komunikatem jak dotąd (MIX-1864).
   */
  const orderCaptcha = useCallback((quiet = false) => {
    const p = captchaRef.current().then((token) => ({ token, at: Date.now() }));
    pendingCaptcha.current = p;
    p.catch(() => {
      if (quiet && pendingCaptcha.current === p) pendingCaptcha.current = null;
    });
    return p;
  }, []);

  // MIX-1466: token Turnstile z góry, od pierwszej interakcji albo od razu przy zmianie odpowiedzi
  // (nie dopiero po zwłoce), gdy nie ma tokenu podglądu ani tokenu w drodze. Zamówienie
  // nie wysyła nic do serwera; token idzie z pierwszym zapytaniem, jak dotąd.
  useEffect(() => {
    if (!enabled || !(warm || hasAnswers) || unavailable.current) return;
    if (previewToken.current || pendingCaptcha.current || issuing.current) return;
    orderCaptcha(!hasAnswers);
  }, [enabled, warm, hasAnswers, hash, orderCaptcha]);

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
      const p = pendingCaptcha.current ?? orderCaptcha();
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
    // MIX-2868: pierwsze zapytanie (jeszcze nic nie wysłane) idzie bez zwłoki. Na Preview pierwsze
    // odpowiedzi kroku przychodzą co ~0,4 s, a zwłoka łączyła je w jedno zapytanie po ostatniej:
    // pierwsza zmiana czekała 1,4–1,7 s. Następne zapytania: zwłoka i odstęp 1 s jak dotąd.
    const delay = lastSent.current === 0 ? 0 : LIVE_PRICE_DEBOUNCE_MS;
    const timer = setTimeout(async () => {
      // Po LIVE_PRICE_STALL_MS bez wyniku: komunikat zamiast „Liczę…”; zapytanie w drodze może
      // jeszcze przynieść cenę (status ok).
      stallTimer.current ??= setTimeout(() => {
        stallTimer.current = undefined;
        setState((s) => (s.status === 'loading' ? { status: 'error', priceRange: null } : s));
      }, LIVE_PRICE_STALL_MS);
      setState((s) => ({ status: 'loading', priceRange: s.priceRange, scope: s.scope }));
      const send = async (forceCaptcha = false) => {
        // MIX-1466: zapytanie z Turnstile w drodze (z wcześniejszej odpowiedzi): czekamy na jego
        // token podglądu zamiast zamawiać drugi Turnstile.
        if (!forceCaptcha && !previewToken.current && issuing.current) {
          await issuing.current;
          if (cancelled) throw new Error('MIX2843_CANCELLED');
        }
        const withCaptcha = forceCaptcha || !previewToken.current;
        const gap = lastSent.current + LIVE_PRICE_MIN_GAP_MS - Date.now();
        if (gap > 0) await new Promise<void>((resolve) => (gapTimer = setTimeout(resolve, gap)));
        if (!withCaptcha) {
          lastSent.current = Date.now();
          return requestPricePreview(
            { answers: answersRef.current, preview_token: previewToken.current },
            controller.signal,
          );
        }
        const payload = { answers: answersRef.current, captcha_token: await takeCaptcha() };
        lastSent.current = Date.now();
        // MIX-1466: zmiana odpowiedzi tego zapytania nie przerywa (limit 4 s zostaje w
        // requestPricePreview), przerywa je dopiero wyłączenie paska (ekran wyniku, MIX-1412 V6).
        // Daje token podglądu także wtedy, gdy odpowiedzi zdążyły się zmienić; spóźniona cena nie
        // trafia ani do paska, ani do pamięci (MIX-1412).
        const req = requestPricePreview(payload, issueAbort.current?.signal);
        const done: Promise<void> = req.then(
          (r) => {
            if (r.ok && r.previewToken) previewToken.current = r.previewToken;
          },
          () => undefined,
        );
        issuing.current = done;
        void done.then(() => {
          if (issuing.current === done) issuing.current = null;
        });
        return req;
      };
      try {
        let res = await send();
        // MIX-1495: 503 = limiter KV chwilowo odmówił; jedno ponowienie po odstępie, bez błędu.
        if (!res.ok && res.status === 503) res = await send();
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
    }, delay);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(gapTimer);
      controller.abort();
    };
  }, [enabled, hash, hasAnswers, orderCaptcha]);

  return enabled && hasAnswers ? state : IDLE;
}
