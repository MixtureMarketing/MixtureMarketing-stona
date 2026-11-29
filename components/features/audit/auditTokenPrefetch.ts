// MIX-2410 (Z4, SPEC-MIX-1315 §2): token Turnstile audytu pobierany W TLE, gdy odwiedzający wpisuje
// adres, żeby po kliknięciu „Sprawdź” żądanie poszło od razu (≤ 0,5 s), a nie dopiero po
// wyzwaniu Turnstile (do kilku sekund). Token jest jednorazowy: `take()` oddaje go raz i zapomina.
// Token starszy niż TOKEN_MAX_AGE_MS (Turnstile: ważny 300 s) nie jest używany — wtedy świeży.

/** Ile najdłużej trzymamy gotowy token (zapas 1 min wobec ważności 5 min po stronie Cloudflare). */
export const TOKEN_MAX_AGE_MS = 240_000;

export interface TokenPrefetch {
  /** Zacznij pobierać token w tle (idempotentnie: drugi raz nic nie robi, gdy token jest albo idzie). */
  prefetch: () => void;
  /** Token do jednego żądania: gotowy (od razu), pobierany w tle (czeka na niego) albo świeży. */
  take: () => Promise<string | undefined>;
}

export function createTokenPrefetch(
  getToken: () => Promise<string>,
  now: () => number = () => Date.now(),
): TokenPrefetch {
  let ready: { token: string; at: number } | null = null;
  let pending: Promise<string> | null = null;

  const fresh = () => ready !== null && now() - ready.at < TOKEN_MAX_AGE_MS;

  const prefetch = () => {
    if (fresh() || pending) return;
    ready = null;
    const p = getToken().then((token) => {
      if (pending === p) ready = { token, at: now() };
      return token;
    });
    pending = p;
    p.catch(() => undefined).finally(() => {
      if (pending === p) pending = null;
    });
  };

  const take = async () => {
    if (fresh()) {
      const token = ready!.token;
      ready = null;
      return token;
    }
    ready = null;
    const p = pending;
    if (p) {
      pending = null;
      try {
        const token = await p;
        ready = null;
        return token;
      } catch {
        // pobieranie w tle się nie udało — jeszcze jedna próba niżej
      }
    }
    try {
      return await getToken();
    } catch {
      return undefined;
    }
  };

  return { prefetch, take };
}
