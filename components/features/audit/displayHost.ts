/**
 * Adres audytowanej strony do pokazania na ekranie (A14, MIX-2409, SPEC-MIX-1315 §4).
 *
 * Host zawsze w formie ASCII: nazwy IDN (np. `аpple.com` z cyrylicką „а”) parser URL zamienia
 * na punycode `xn--…`, więc homograf nie udaje na ekranie cudzej marki. Ścieżka zostaje
 * w formie z kodowaniem procentowym (bez znaków sterujących kierunkiem tekstu). Bez schematu,
 * parametrów zapytania i fragmentu; bez końcowego „/”.
 * Napis, którego nie da się sparsować, pokazujemy tylko w drukowalnym ASCII (reszta → „?”).
 */
export function displayHost(raw: string): string {
  const input = String(raw ?? '').trim();
  try {
    const u = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    if (!u.hostname) throw new Error('brak hosta');
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
    return `${u.hostname}${path}`;
  } catch {
    return input.replace(/^https?:\/\//i, '').replace(/[^\x20-\x7e]/g, '?');
  }
}
