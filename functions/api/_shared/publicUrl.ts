// Allowlista adresów dla zapytań wychodzących do adresu podanego przez użytkownika (SSRF).
// MIX-1324: publiczny audyt pobierał dowolny URL i szedł za przekierowaniami bez ponownej
// kontroli. Teraz KAŻDY skok (adres wejściowy i każde przekierowanie) przechodzi:
//   1) kształt: tylko http/https, porty 80/443, bez danych logowania, bez nazw lokalnych;
//   2) adres IP: literał albo WSZYSTKIE adresy z DNS (A i AAAA) muszą być publiczne;
//   3) limit przekierowań (MAX_REDIRECTS).
// DNS rozwiązujemy przez DoH (JSON) — Workers nie mają resolvera. Awaria DNS = odmowa
// (fail-closed). Ryzyko szczątkowe: między naszym DNS a fetch() rekord może się zmienić
// (DNS rebinding); środowisko Workers i tak nie ma dostępu do sieci prywatnej operatora.
// Bez handlerów → nie tworzy trasy.

import AUDYT_HOSTY_WLASNE from '../../../config/audytHostyWlasne.json';

export const MAX_REDIRECTS = 3;
const ALLOWED_PORTS = new Set(['', '80', '443']);
const DOH_URL = 'https://cloudflare-dns.com/dns-query';
const DOH_TIMEOUT_MS = 3_000;
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet'];
// Allowlista kształtu nazwy (MIX-1395): etykieta 1–63 znaki [a-z0-9_-] (IDN parser URL
// zamienia na punycode xn--), cała nazwa ≤ 253 znaki.
const HOST_LABEL = /^[a-z0-9_-]{1,63}$/;
const MAX_HOST_LEN = 253;
// A7 (MIX-2409, SPEC-MIX-1315 §4): nasze własne hosty i ich poddomeny. Audyt (scrape, PSI)
// nie idzie do naszego API, panelu ani podglądów Pages. Odmowa całego hosta (szczelniej niż
// lista „publicznych ścieżek”). Osobna kontrola (assertNotOwnHost), nie część
// assertUrlShape: ta zostaje czystą kontrolą kształtu (MIX-1395). assertPublicUrl woła ją
// przy każdym skoku przekierowania, run_audit także przed Turnstile (0 żądań przy odmowie).
// Porównanie po checkedHostname: małe litery, bez kropki końcowej; IDN i znaki pełnej
// szerokości parser URL zamienia wcześniej na ASCII.
// Runda 2 / MIX-2424: pozostałe własne hosty (m.in. dawny CRM i strona logowania Cloudflare
// Access) nie mogą stać w functions/ (strażnik tests/archiwumCrm.test.ts), więc leżą w
// config/audytHostyWlasne.json. Import wyżej wciąga plik do paczki funkcji przy budowie
// (esbuild w `wrangler pages deploy`), więc lista działa bez żadnej zmiennej w panelu.
// Zmienna AUDYT_HOSTY_WLASNE_DOD zostaje OPCJONALNYM dodatkiem (brak = sama lista z pliku).
// ownHostsFor łączy OWN_HOSTS + plik + zmienną; lista jedzie parametrem do każdej kontroli.
export const OWN_HOSTS: readonly string[] = Object.freeze([
  'mixturemarketing.pl',
  'mixturemarketing-stona.pages.dev',
]);

// Wpis listy dodatkowej: sama nazwa hosta. Gwiazdka, schemat, port, ścieżka, zapytanie,
// fragment, dane logowania, ukośnik odwrotny, spacja, %, nawias = wpis niepoprawny.
const EXTRA_HOST_FORBIDDEN = /[*/:@?#\\\s%[\]]/;
const CONFIG_NAME = 'config/audytHostyWlasne.json';
const ENV_NAME = 'AUDYT_HOSTY_WLASNE_DOD';

/**
 * Jeden wpis listy dodatkowej → nazwa w tej samej postaci co checkedHostname (małe litery,
 * bez kropki końcowej, IDN w punycode przez parser URL) albo null (wpis niepoprawny).
 * Co najmniej dwie etykiety (sam sufiks typu `dev` to błąd konfiguracji, nie host).
 */
export function normalizeOwnHost(entry: string): string | null {
  const raw = entry.trim();
  if (!raw || EXTRA_HOST_FORBIDDEN.test(raw)) return null;
  let hostname: string;
  try {
    hostname = new URL(`https://${raw}/`).hostname;
  } catch {
    return null;
  }
  let host: string;
  try {
    host = checkedHostname(hostname);
  } catch {
    return null;
  }
  if (host.startsWith('[') || !host.includes('.')) return null;
  return host;
}

// K3 (MIX-2424): pełną listę tworzy WYŁĄCZNIE ownHostsFor. Typ z marką (kompilator) i rejestr
// list (w czasie działania): kontrola z gołą tablicą, samymi OWN_HOSTS albo bez listy rzuca
// UnsafeUrlError, więc nikt nie ominie listy z pliku ani zmiennej. Bez wartości domyślnych.
declare const OWN_HOST_LIST: unique symbol;
export type OwnHostList = readonly string[] & { readonly [OWN_HOST_LIST]: true };
const FULL_LISTS = new WeakSet<readonly string[]>();

export type OwnHostsResult = { ok: true; hosts: OwnHostList } | { ok: false; error: string };

/** Wpisy jednego źródła; pierwszy niepoprawny = komunikat błędu (fail-closed, nie pomijamy). */
function parseOwnEntries(source: string, entries: readonly unknown[]): string[] | string {
  const out: string[] = [];
  for (const entry of entries) {
    const host = typeof entry === 'string' ? normalizeOwnHost(entry) : null;
    if (!host) return `${source}: niepoprawny wpis ${String(JSON.stringify(entry)).slice(0, 80)}`;
    if (!out.includes(host)) out.push(host);
  }
  return out;
}

/**
 * Pełna lista własnych hostów: OWN_HOSTS + config/audytHostyWlasne.json (w paczce funkcji) +
 * opcjonalna zmienna AUDYT_HOSTY_WLASNE_DOD (lista po przecinku), bez powtórzeń.
 * Brak zmiennej albo pusta = kod + plik (ok, bez 503). Fail-closed (ok: false → audyt 503):
 * plik bez niepustej tablicy `hosty`, niepoprawny wpis w pliku, zmienna nie-tekst, niepoprawny
 * albo pusty wpis w zmiennej (także przecinek na końcu).
 */
export function ownHostsFor(envRaw: unknown): OwnHostsResult {
  const cfg = (AUDYT_HOSTY_WLASNE as { hosty?: unknown }).hosty;
  if (!Array.isArray(cfg) || cfg.length === 0) {
    return { ok: false, error: `${CONFIG_NAME}: brak niepustej tablicy "hosty"` };
  }
  const fromConfig = parseOwnEntries(CONFIG_NAME, cfg);
  if (typeof fromConfig === 'string') return { ok: false, error: fromConfig };
  let fromEnv: string[] = [];
  if (envRaw !== undefined && envRaw !== null) {
    if (typeof envRaw !== 'string') return { ok: false, error: `${ENV_NAME}: nie jest tekstem` };
    if (envRaw.trim() !== '') {
      const parsed = parseOwnEntries(ENV_NAME, envRaw.split(','));
      if (typeof parsed === 'string') return { ok: false, error: parsed };
      fromEnv = parsed;
    }
  }
  const all: string[] = [...OWN_HOSTS];
  for (const host of [...fromConfig, ...fromEnv]) if (!all.includes(host)) all.push(host);
  const hosts = Object.freeze(all);
  FULL_LISTS.add(hosts);
  return { ok: true, hosts: hosts as OwnHostList };
}

/** true, gdy host (po checkedHostname) to host z listy albo jego poddomena. */
export function isOwnHost(host: string, own: OwnHostList): boolean {
  if (!Array.isArray(own) || !FULL_LISTS.has(own)) {
    throw new UnsafeUrlError('brak pełnej listy własnych hostów');
  }
  return own.some((o) => host === o || host.endsWith(`.${o}`));
}

/** A7: odmowa (UnsafeUrlError „własny host”) dla hosta z listy i jego poddomen. */
export function assertNotOwnHost(u: URL, own: OwnHostList): void {
  if (isOwnHost(checkedHostname(u.hostname), own)) throw new UnsafeUrlError('własny host');
}

export class UnsafeUrlError extends Error {
  constructor(public reason: string) {
    super(`niedozwolony adres: ${reason}`);
    this.name = 'UnsafeUrlError';
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

// ---------- IPv4 ----------

function parseIPv4(s: string): number[] | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

function isPublicIPv4(o: number[]): boolean {
  const [a, b, c] = o;
  if (a === 0) return false; // 0.0.0.0/8 „ta sieć”
  if (a === 10) return false; // prywatna
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64/10
  if (a === 127) return false; // pętla zwrotna
  if (a === 169 && b === 254) return false; // link-local, metadane chmury
  if (a === 172 && b >= 16 && b <= 31) return false; // prywatna
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF, TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay
  if (a === 192 && b === 168) return false; // prywatna
  if (a === 198 && (b === 18 || b === 19)) return false; // testy wydajności
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast, zarezerwowane, broadcast
  return true;
}

// ---------- IPv6 ----------

/** 8 hekstetów (liczby 0–65535) albo null. Obsługuje „::” i końcówkę IPv4. */
export function parseIPv6(input: string): number[] | null {
  let s = input.trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (!s.includes(':')) return null;
  // Końcówka IPv4 (np. ::ffff:127.0.0.1) → dwa hekstety.
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    s =
      s.slice(0, lastColon + 1) +
      ((v4[0] << 8) | v4[1]).toString(16) +
      ':' +
      ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (h: string) => (h === '' ? [] : h.split(':'));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (halves.length === 2 ? fill < 1 : head.length !== 8) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...rest];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

function isPublicIPv6(h: number[]): boolean {
  // Adres z osadzonym IPv4 (zmapowany ::ffff:0:0/96, NAT64 64:ff9b::/96, przestarzały ::/96)
  // → decyduje IPv4.
  const embedded = [h[6] >> 8, h[6] & 255, h[7] >> 8, h[7] & 255];
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) {
    if (h[5] === 0 && h[6] === 0 && h[7] <= 1) return false; // :: i ::1
    return isPublicIPv4(embedded);
  }
  if (h[0] === 0x64 && h[1] === 0xff9b) return isPublicIPv4(embedded);
  // Tylko globalny unicast 2000::/3, bez zakresów specjalnych w jego wnętrzu.
  if ((h[0] & 0xe000) !== 0x2000) return false; // fc00::/7, fe80::/10, ff00::/8, ::/8 itd.
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false; // dokumentacja
  if (h[0] === 0x2001 && h[1] < 0x0200) return false; // 2001::/23 (Teredo, ORCHID, IETF)
  if (h[0] === 0x2002) return false; // 6to4 (osadzony IPv4 dowolny)
  if (h[0] === 0x3fff && h[1] < 0x1000) return false; // 3fff::/20 dokumentacja (RFC 9637)
  return true;
}

/** true, gdy napis to adres IP (v4 albo v6, też w nawiasach) z przestrzeni publicznej. */
export function isPublicIp(ip: string): boolean {
  const v4 = parseIPv4(ip.trim());
  if (v4) return isPublicIPv4(v4);
  const v6 = parseIPv6(ip);
  if (v6) return isPublicIPv6(v6);
  return false; // nie-IP traktujemy jak niedozwolone
}

/**
 * Adres IP klienta przycięty do klucza limitu (allowlista, MIX-1395):
 * IPv4 → ten adres (/32); IPv4 zmapowany ::ffff:0:0/96 (kropkowo albo heks) → ten sam klucz
 * co IPv4; inny IPv6 → prefiks /64; puste albo nie-IP → wspólny klucz 'brak-ip'
 * (wszyscy bez poprawnego IP dzielą jeden licznik — fail-closed).
 */
export function ipLimitKey(ip: string): string {
  const v4 = parseIPv4(ip.trim());
  if (v4) return v4.join('.');
  const v6 = ip.includes(':') ? parseIPv6(ip) : null;
  if (!v6) return 'brak-ip';
  if (v6.slice(0, 5).every((x) => x === 0) && v6[5] === 0xffff) {
    return [v6[6] >> 8, v6[6] & 255, v6[7] >> 8, v6[7] & 255].join('.');
  }
  return (
    v6
      .slice(0, 4)
      .map((x) => x.toString(16))
      .join(':') + '::/64'
  );
}

// ---------- URL ----------

/**
 * Nazwa hosta do kontroli i do DNS (MIX-1395). Małe litery; najwyżej JEDNA kropka końcowa
 * (FQDN) jest zdejmowana. Literał IPv6 ([…]) wraca bez zmian (decyduje isPublicIp).
 * Reszta musi przejść allowlistę kształtu, inaczej UnsafeUrlError z powodem:
 * pusta nazwa, pusta etykieta (`localhost..`, `a..b.pl`, `.a.pl`), znak spoza [a-z0-9_-],
 * etykieta > 63 albo nazwa > 253 znaki. Odmowa zapada przed DNS.
 */
export function checkedHostname(hostname: string): string {
  // Tylko litery ASCII na małe: toLowerCase() zamienia np. znak Kelvina (U+212A) na „k”.
  const lower = hostname.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (lower.startsWith('[')) return lower;
  const name = lower.endsWith('.') ? lower.slice(0, -1) : lower;
  if (!name.trim()) throw new UnsafeUrlError('brak hosta');
  if (name.length > MAX_HOST_LEN) throw new UnsafeUrlError('nazwa hosta za długa');
  const labels = name.split('.');
  if (labels.some((l) => l === '')) throw new UnsafeUrlError('pusta etykieta w nazwie hosta');
  if (labels.some((l) => l.length > 63)) throw new UnsafeUrlError('etykieta dłuższa niż 63 znaki');
  if (!labels.every((l) => HOST_LABEL.test(l))) {
    throw new UnsafeUrlError('niedozwolony znak w nazwie hosta');
  }
  return name;
}

/**
 * Kontrola kształtu (bez sieci). Zwraca URL albo rzuca UnsafeUrlError.
 * Literał IP (też 0x7f000001, 2130706433 — parser URL normalizuje je do 127.0.0.1)
 * sprawdzany od razu.
 */
export function assertUrlShape(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UnsafeUrlError('niepoprawny URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UnsafeUrlError('schemat');
  if (u.username || u.password) throw new UnsafeUrlError('dane logowania w adresie');
  if (!ALLOWED_PORTS.has(u.port)) throw new UnsafeUrlError(`port ${u.port}`);
  const host = checkedHostname(u.hostname);
  if (host.startsWith('[') || parseIPv4(host)) {
    if (!isPublicIp(host)) throw new UnsafeUrlError('adres prywatny/zarezerwowany');
    return u;
  }
  // „localhost” (bez kropki) odrzuca reguła niżej; tu sufiksy sieci lokalnych.
  if (BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UnsafeUrlError('nazwa lokalna');
  }
  if (!host.includes('.')) throw new UnsafeUrlError('nazwa bez domeny');
  return u;
}

async function dohQuery(name: string, type: 'A' | 'AAAA', f: FetchLike): Promise<string[]> {
  const res = await f(`${DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(DOH_TIMEOUT_MS),
  });
  if (!res.ok) throw new UnsafeUrlError(`DNS HTTP ${res.status}`);
  const data = (await res.json()) as {
    Status?: number;
    Answer?: Array<{ type: number; data: string }>;
  };
  // 0 = NOERROR, 3 = NXDOMAIN (brak rekordów to nie awaria); reszta = awaria → odmowa.
  if (data.Status !== 0 && data.Status !== 3) throw new UnsafeUrlError(`DNS status ${data.Status}`);
  const want = type === 'A' ? 1 : 28;
  return (data.Answer ?? []).filter((a) => a.type === want).map((a) => String(a.data));
}

/** Rozwiązuje host i wymaga, by KAŻDY adres był publiczny. Brak adresu/awaria DNS = odmowa. */
export async function assertPublicHost(host: string, f: FetchLike = fetch): Promise<string[]> {
  let addrs: string[];
  try {
    const [a, aaaa] = await Promise.all([dohQuery(host, 'A', f), dohQuery(host, 'AAAA', f)]);
    addrs = [...a, ...aaaa];
  } catch (e) {
    if (e instanceof UnsafeUrlError) throw e;
    throw new UnsafeUrlError('DNS niedostępny');
  }
  if (addrs.length === 0) throw new UnsafeUrlError('host bez adresu');
  const bad = addrs.find((ip) => !isPublicIp(ip));
  if (bad) throw new UnsafeUrlError(`DNS wskazuje adres prywatny/zarezerwowany (${bad})`);
  return addrs;
}

/**
 * Pełna kontrola jednego adresu: kształt + własne hosty (`own`, A7) + (dla nazw) DNS.
 * `own` obowiązkowe: lista z ownHostsFor (K3 MIX-2424, bez wartości domyślnej).
 */
export async function assertPublicUrl(raw: string, f: FetchLike, own: OwnHostList): Promise<URL> {
  const u = assertUrlShape(raw);
  assertNotOwnHost(u, own);
  const host = checkedHostname(u.hostname);
  if (!host.startsWith('[') && !parseIPv4(host)) await assertPublicHost(host, f);
  return u;
}

/**
 * fetch() do adresu użytkownika: przekierowania obsługujemy ręcznie i każdy skok
 * przechodzi assertPublicUrl (z tą samą listą własnych hostów `own`). Ponad MAX_REDIRECTS
 * = UnsafeUrlError.
 */
export async function safePublicFetch(
  raw: string,
  init: RequestInit,
  f: FetchLike,
  own: OwnHostList,
): Promise<Response> {
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current, f, own);
    const res = await f(current, { ...init, redirect: 'manual' });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      try {
        current = new URL(loc, current).toString();
      } catch {
        throw new UnsafeUrlError('niepoprawne przekierowanie');
      }
      continue;
    }
    return res;
  }
  throw new UnsafeUrlError(`więcej niż ${MAX_REDIRECTS} przekierowania`);
}
