// MIX-2502 (U2 z MIX-2499): adres badanej strony z deep-linka `/audyt-360/?url=<adres>` nie może
// zostać w pasku adresu, bo GA4/Zaraz dołączają adres strony (page_location) do page_view i do
// każdego zdarzenia. Pierwsza linia obrony: skrypt na początku <head> w index.html (przed
// Consent Mode i przed Zaraz wstrzykiwanym przez edge) odkłada oryginalne zapytanie do
// `window.__mmAuditDeepLink` i czyści pasek `history.replaceState`. Ten moduł powtarza tę samą
// allowlistę (test sprawdza zgodność obu) i jest drugą linią obrony, np. przy nawigacji SPA.
// MIX-2507: zajawka nie używa już `?url=` (adres idzie w stanie nawigacji), a czyszczenie obejmuje
// też adres w wartości utm_*, wielkie litery w ścieżce i fragment `#url=`.

/** Ścieżka kreatora. Router dopasowuje trasy bez względu na wielkość liter, więc i my (`/AUDYT-360/`). */
export const AUDIT_PATH = /^\/audyt-360(\/|$)/i;

/**
 * Ścieżka kreatora po zdekodowaniu: router dekoduje ścieżkę przed dopasowaniem trasy, więc
 * `/%61udyt-360/` i `/audyt%2D360/` też renderują kreator (przy złym kodowaniu zostaje surowa).
 */
export function isAuditPath(pathname: string): boolean {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    /* zostaje surowa */
  }
  return AUDIT_PATH.test(decoded);
}

/** Klucz wpisu historii (react-router zapisuje go w `history.state.key`); pusty bez routera. */
export function historyEntryKey(win: Window = window): string {
  const state = win.history.state as { key?: unknown } | null;
  return state && typeof state.key === 'string' ? state.key : '';
}

/** Parametry, które zostają w pasku po odczycie deep-linka. Wszystko inne odpada. */
export const KEPT_AUDIT_PARAMS = /^utm_(source|medium|campaign|term|content)$/;

/**
 * MIX-2507 (U3): wartość utm_* niosąca adres (`https://…`, `x.pl`, `;url=`, `/`, `%`) odpada razem
 * z parametrem. Reguła celowo szeroka: utm z takim kształtem nie jest potrzebny kreatorowi.
 * Ta sama reguła stoi w skrypcie <head> w index.html (test sprawdza zgodność).
 */
export const SUSPICIOUS_UTM_VALUE = /[:/\\;=@%]|[a-z0-9-]\.[a-z0-9]/i;

/** Fragment z adresem (`#url=…`, `#https://…`, `#sklep.pl`) odpada; fragment bez adresu zostaje. */
export const SUSPICIOUS_HASH = /url=|:\/\/|[a-z0-9-]\.[a-z]{2,}|%25/i;

declare global {
  interface Window {
    /** Oryginalne `location.search` odłożone przez skrypt w <head> przed czyszczeniem paska. */
    __mmAuditDeepLink?: string;
    /** Klucz wpisu historii, w którym schowek powstał (patrz `takeAuditDeepLinkSource`). */
    __mmAuditDeepLinkKey?: string;
  }
}

/** Zapytanie po czyszczeniu: tylko parametry z allowlisty, w oryginalnej kolejności. */
export function scrubbedSearch(search: string): string {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return '';
  }
  const kept = new URLSearchParams();
  params.forEach((value, key) => {
    if (KEPT_AUDIT_PARAMS.test(key) && !SUSPICIOUS_UTM_VALUE.test(value)) kept.append(key, value);
  });
  const out = kept.toString();
  return out ? `?${out}` : '';
}

/** Fragment po czyszczeniu: pusty, gdy niesie adres (surowo albo po zdekodowaniu). */
export function scrubbedHash(hash: string): string {
  let decoded = hash;
  try {
    decoded = decodeURIComponent(hash);
  } catch {
    /* zostaje surowy */
  }
  return SUSPICIOUS_HASH.test(`${hash} ${decoded}`) ? '' : hash;
}

/** Wynik odczytu paska: zapytanie (oryginał z linku albo ze schowka) i czy pasek miał świeży link. */
export interface AuditDeepLinkSource {
  search: string;
  /**
   * true: link jest świeży dla BIEŻĄCEGO wpisu historii (w pasku było zapytanie do wyczyszczenia
   * albo schowek powstał w tym wpisie): wygrywa ze stanem nawigacji i ze starym schowkiem.
   */
  fresh: boolean;
}

/**
 * Odczyt deep-linka z paska i czyszczenie paska (zapytanie i fragment). Kolejność źródeł:
 * świeży pasek > stan nawigacji (wybierany w kreatorze) > schowek ze skryptu <head>.
 * Pasek jest najświeższy (użytkownik właśnie wszedł pod ten adres), schowek może być
 * pozostałością po wcześniejszym wejściu bez montażu kreatora (W13 z MIX-2502).
 * Odrzucony pierwszy render (Suspense, StrictMode): drugi odczyt widzi już czysty pasek, więc
 * „świeży” rozpoznajemy po kluczu wpisu historii zapisanym obok schowka (replaceState zachowuje
 * `history.state`, więc klucz się nie zmienia); schowek z innego wpisu jest stary i przegrywa ze
 * stanem nawigacji.
 */
export function takeAuditDeepLinkSource(win: Window = window): AuditDeepLinkSource {
  const { pathname, search, hash } = win.location;
  if (!isAuditPath(pathname)) return { search, fresh: false };
  const cleanSearch = scrubbedSearch(search);
  const cleanHash = scrubbedHash(hash);
  const freshBar = cleanSearch !== search;
  // Świeży pasek ZAWSZE nadpisuje schowek. Idempotencja: po pierwszym odczycie pasek jest
  // czysty, więc drugi odczyt (StrictMode, Suspense) bierze schowek, czyli ten sam adres.
  if (freshBar) {
    win.__mmAuditDeepLink = search;
    win.__mmAuditDeepLinkKey = historyEntryKey(win);
  }
  if (freshBar || cleanHash !== hash) {
    try {
      win.history.replaceState(win.history.state, '', pathname + cleanSearch + cleanHash);
    } catch {
      /* bez dostępu do historii nic więcej nie zrobimy */
    }
  }
  const stashed = win.__mmAuditDeepLink;
  const fresh =
    freshBar || (typeof stashed === 'string' && win.__mmAuditDeepLinkKey === historyEntryKey(win));
  return { search: typeof stashed === 'string' ? stashed : search, fresh };
}

/** Samo zapytanie (wejście dla `readDeepLinkUrl`); patrz `takeAuditDeepLinkSource`. */
export function takeAuditDeepLinkSearch(win: Window = window): string {
  return takeAuditDeepLinkSource(win).search;
}

/** Adres z zajawki w stanie nawigacji react-routera (`navigate('/audyt-360/', { state })`). */
export function auditUrlFromNavState(state: unknown): string {
  if (typeof state !== 'object' || state === null) return '';
  const value = (state as { auditUrl?: unknown }).auditUrl;
  return typeof value === 'string' ? value.trim() : '';
}

/** Po zatwierdzonym montażu kreatora: oryginalne zapytanie nie zostaje w pamięci strony. */
export function releaseAuditDeepLink(win: Window = window): void {
  delete win.__mmAuditDeepLink;
  delete win.__mmAuditDeepLinkKey;
}
