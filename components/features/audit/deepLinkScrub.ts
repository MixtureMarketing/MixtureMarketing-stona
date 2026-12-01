// MIX-2502 (U2 z MIX-2499): adres badanej strony z deep-linka `/audyt-360/?url=<adres>` nie może
// zostać w pasku adresu, bo GA4/Zaraz dołączają adres strony (page_location) do page_view i do
// każdego zdarzenia. Pierwsza linia obrony: skrypt na początku <head> w index.html (przed
// Consent Mode i przed Zaraz wstrzykiwanym przez edge) odkłada oryginalne zapytanie do
// `window.__mmAuditDeepLink` i czyści pasek `history.replaceState`. Ten moduł powtarza tę samą
// allowlistę (test sprawdza zgodność obu) i jest drugą linią obrony, np. przy nawigacji SPA.

/** Parametry, które zostają w pasku po odczycie deep-linka. Wszystko inne odpada. */
export const KEPT_AUDIT_PARAMS = /^utm_(source|medium|campaign|term|content)$/;

declare global {
  interface Window {
    /** Oryginalne `location.search` odłożone przez skrypt w <head> przed czyszczeniem paska. */
    __mmAuditDeepLink?: string;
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
    if (KEPT_AUDIT_PARAMS.test(key)) kept.append(key, value);
  });
  const out = kept.toString();
  return out ? `?${out}` : '';
}

/**
 * Zapytanie deep-linka dla kreatora: odłożone przez skrypt w <head> (pasek już czysty) albo
 * bieżące `location.search`. Przy odczycie pasek zostaje wyczyszczony (`replaceState`), zanim
 * kreator wyśle jakiekolwiek zdarzenie, a oryginał trafia do schowka. Idempotentne: React może
 * odrzucić pierwszy render (Suspense, StrictMode) i wywołać inicjalizator stanu jeszcze raz,
 * a drugi odczyt musi dać ten sam adres. Schowek zwalnia `releaseAuditDeepLink` po montażu.
 */
export function takeAuditDeepLinkSearch(win: Window = window): string {
  const { pathname, search, hash } = win.location;
  const clean = scrubbedSearch(search);
  if (clean !== search) {
    if (typeof win.__mmAuditDeepLink !== 'string') win.__mmAuditDeepLink = search;
    try {
      win.history.replaceState(win.history.state, '', pathname + clean + hash);
    } catch {
      /* bez dostępu do historii nic więcej nie zrobimy */
    }
  }
  const stashed = win.__mmAuditDeepLink;
  return typeof stashed === 'string' ? stashed : search;
}

/** Po zatwierdzonym montażu kreatora: oryginalne zapytanie nie zostaje w pamięci strony. */
export function releaseAuditDeepLink(win: Window = window): void {
  delete win.__mmAuditDeepLink;
}
