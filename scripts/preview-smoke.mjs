#!/usr/bin/env node
// MIX-2726 (K2): test dymny Preview po wgraniu (job smoke-preview w .github/workflows/ci.yml).
// Ten sam skrypt lokalnie i w CI:
//
//   CF_ACCESS_CLIENT_ID=… CF_ACCESS_CLIENT_SECRET=… \
//     node scripts/preview-smoke.mjs --url https://dev.mixturemarketing-stona.pages.dev [--limit-s 100] [--raport plik.json]
//
// Sprawdza każdą trasę z TRASY: HTTP 200 (bez podążania za przekierowaniem), znacznik strony
// (canonical tej trasy i znacznik tytułu tej trasy z ZNACZNIKI_TYTULU w <title>), oraz żywe Pages Functions
// (GET /api/contact-submit bez akcji = 400 JSON „Nieobsługiwana akcja”; osobnego /api/health nie ma;
// MIX-2822: 404 na /api/* = Functions jeszcze nie gotowe, ponowienie do OKNO_API_MS, potem prawdziwy 404).
// Fail-closed: każdy błąd (sieć, limit czasu, 403/302 Access, 5xx, brak znacznika, zły adres,
// brak danych Access) = rc 1 i linie `smoke: CZERWONY …`. rc 0 wyłącznie, gdy WSZYSTKIE kontrole są OK.
// Dane Access (service token) tylko z env, nigdy nie są wypisywane ani zapisywane do raportu.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const UA = 'Mozilla/5.0 (compatible; MixtureE2E/1; preview-smoke)';
/** Domena projektu Pages: alias dev i adresy pojedynczych wgrań (<hash>.mixturemarketing-stona.pages.dev). */
export const DOMENA = 'mixturemarketing-stona.pages.dev';
/** Dozwolone etykiety hosta: alias gałęzi dev albo adres pojedynczego wgrania (8 znaków hex). */
export const ALIAS_DEV = 'dev';
export const WZORZEC_WGRANIA = /^[0-9a-f]{8}$/;
export const KANON = 'https://mixturemarketing.pl';
export const LIMIT_S_DOMYSLNY = 100;
export const LIMIT_S_MAX = 115; // całość < 2 min (K2)
export const LIMIT_ZAPYTANIA_MS = 20000;
/**
 * MIX-2822 (K1): tuż po wgraniu Pages Functions świeżego adresu mogą jeszcze nie odpowiadać (HTTP 404
 * zamiast 400 z Functions; bieg 47392685651). Tylko dla kontroli /api/*: 404 = „funkcje jeszcze nie
 * gotowe”, ponowienie co PRZERWA_API_MS, najwyżej przez OKNO_API_MS (i nie dłużej niż limit całości).
 * 404 po całym oknie = prawdziwy 404 (CZERWONY). Inny status niż 404 (403, 5xx, 200 HTML…) = ocena od razu.
 */
export const OKNO_API_MS = 60000;
export const PRZERWA_API_MS = 3000;
export const STATUS_NIEGOTOWE = 404;

/** Trasy z routes.js; znacznik strony = canonical tej trasy + znacznik tytułu tej trasy w <title>. */
export const TRASY = ['/', '/wycena/', '/audyt-360/', '/privacy-policy/'];
/**
 * MIX-2784: znaczniki tytułu per trasa, z prawdziwych <title> w dist i na produkcji (marka nie jest
 * w każdym tytule: fitTitle w Seo.tsx pomija sufiks „| Mixture Marketing” przy długich tytułach).
 * `/` ma dwa warianty: produkcja (HOME_SEO_BASE) i Preview z VITE_MM_HOME_SEO=1 (HOME_SEO, ci.yml).
 * Wystarczy jeden znacznik z listy; każdy występuje tylko w tytule swojej trasy; trasa bez listy = CZERWONY.
 */
export const ZNACZNIKI_TYTULU = Object.freeze({
  '/': Object.freeze(['Agencja Marketingowa Rzeszów', 'Agencja interaktywna Rzeszów']),
  '/wycena/': Object.freeze(['Kalkulator wyceny']),
  '/audyt-360/': Object.freeze(['Audit 360']),
  '/privacy-policy/': Object.freeze(['Polityka Prywatności']),
});
export const API = {
  sciezka: '/api/contact-submit',
  status: 400,
  komunikat: 'Nieobsługiwana akcja',
};

/**
 * Adres bazowy: tylko https, tylko `dev.` albo `<8 hex>.` w domenie projektu Pages (dane Access nie
 * wyjdą nigdzie indziej; alias produkcji `mixturemarketing-stona.pages.dev` i domena własna = odmowa).
 */
export function sprawdzAdres(url) {
  let u;
  try {
    u = new URL(String(url ?? ''));
  } catch {
    return { ok: false, powod: 'adres nie jest poprawnym URL' };
  }
  if (u.protocol !== 'https:') return { ok: false, powod: 'adres musi zaczynać się od https://' };
  if (u.username || u.password) return { ok: false, powod: 'adres z danymi logowania' };
  if (u.port) return { ok: false, powod: 'adres z portem' };
  const h = u.hostname.toLowerCase();
  if (!h.endsWith(`.${DOMENA}`)) return { ok: false, powod: `host spoza ${DOMENA}` };
  // MIX-2726 r2: alias produkcji (sama DOMENA), aliasy innych gałęzi i domena własna = odmowa.
  const etykieta = h.slice(0, -DOMENA.length - 1);
  if (etykieta !== ALIAS_DEV && !WZORZEC_WGRANIA.test(etykieta))
    return { ok: false, powod: `host inny niż ${ALIAS_DEV}.${DOMENA} albo <8 hex>.${DOMENA}` };
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash)
    return { ok: false, powod: 'adres bazowy ze ścieżką, zapytaniem albo kotwicą' };
  return { ok: true, baza: `https://${h}` };
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Znacznik strony: <link rel="canonical" href="https://mixturemarketing.pl<trasa>"> i <title> ze znacznikiem trasy. */
export function sprawdzZnacznik(html, trasa, mapa = ZNACZNIKI_TYTULU) {
  const kanon = `${KANON}${trasa}`;
  const linki = String(html).match(/<link\b[^>]*>/gi) ?? [];
  const maKanon = linki.some(
    (l) =>
      /\brel\s*=\s*["']?canonical["'\s>/]/i.test(l) &&
      new RegExp(`\\bhref\\s*=\\s*["']${escRe(kanon)}["']`).test(l),
  );
  if (!maKanon) return { ok: false, powod: `brak znacznika: canonical ${kanon}` };
  // Tylko własne klucze mapy (klucz z prototypu = brak znacznika); `mapa` wstrzykiwana w testach.
  const znaczniki = mapa && Object.hasOwn(mapa, trasa) ? mapa[trasa] : [];
  if (
    !Array.isArray(znaczniki) ||
    znaczniki.length === 0 ||
    !znaczniki.every((z) => typeof z === 'string' && z.trim().length >= 5)
  )
    return { ok: false, powod: `brak znacznika tytułu dla trasy ${trasa}` };
  const t = String(html).match(/<title\b[^>]*>([^<]*)<\/title>/i);
  if (!t || !znaczniki.some((z) => t[1].includes(z)))
    return { ok: false, powod: `brak znacznika: „${znaczniki.join('” albo „')}” w <title>` };
  return { ok: true };
}

/** Czytelny opis odpowiedzi, której nie akceptujemy (403 i przekierowanie = Access albo błąd). */
function opisStatusu(res) {
  const s = res.status;
  if (s === 403) return 'HTTP 403 (Cloudflare Access odmówił albo brak uprawnień)';
  if (s >= 300 && s < 400) {
    const loc = res.headers?.get?.('location') ?? '';
    let host = '';
    try {
      host = loc ? new URL(loc, 'https://x.invalid').hostname : '';
    } catch {
      host = '?';
    }
    return `HTTP ${s} przekierowanie${host ? ` do ${host}` : ''}${/cloudflareaccess\.com$/.test(host) ? ' (logowanie Access)' : ''}`;
  }
  return `HTTP ${s}`;
}

/**
 * Jedno zapytanie z limitem czasu. Zwraca {status, tekst} albo rzuca (sieć/limit).
 * `fetchImpl` wstrzykiwany w testach.
 */
async function pobierz(fetchImpl, url, naglowki, limitMs) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(new Error(`limit czasu ${limitMs} ms`)), limitMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      headers: naglowki,
      signal: ac.signal,
    });
    const tekst = res.status === 200 || res.status === API.status ? await res.text() : '';
    return { res, tekst };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Test dymny. Zwraca {ok, wyniki:[{nazwa, ok, powod?, ms}], ms, powod?}. Nigdy nie rzuca.
 * ok = true wyłącznie, gdy jest co najmniej jedna kontrola i każda ma ok === true.
 */
export async function testDymny({
  url,
  env = process.env,
  fetchImpl = globalThis.fetch,
  limitS = LIMIT_S_DOMYSLNY,
  teraz = () => Date.now(),
  czekaj = (ms) => new Promise((r) => setTimeout(r, ms)),
  oknoApiMs = OKNO_API_MS,
  przerwaApiMs = PRZERWA_API_MS,
} = {}) {
  const start = teraz();
  const czerwony = (powod) => ({ ok: false, powod, wyniki: [], ms: teraz() - start });
  const a = sprawdzAdres(url);
  if (!a.ok) return czerwony(a.powod);
  const lim = Number(limitS);
  if (!Number.isFinite(lim) || lim <= 0 || lim > LIMIT_S_MAX)
    return czerwony(`limit czasu poza 1-${LIMIT_S_MAX} s`);
  const id = env.CF_ACCESS_CLIENT_ID ?? '';
  const sekret = env.CF_ACCESS_CLIENT_SECRET ?? '';
  if (!id || !sekret)
    return czerwony('brak CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET (service token Access)');
  if (typeof fetchImpl !== 'function') return czerwony('brak fetch');
  const naglowki = {
    'User-Agent': UA,
    'CF-Access-Client-Id': id,
    'CF-Access-Client-Secret': sekret,
  };
  const koniec = start + lim * 1000;
  const kontrole = [
    ...TRASY.map((trasa) => ({
      nazwa: trasa,
      ocen: (res, tekst) =>
        res.status !== 200 ? { ok: false, powod: opisStatusu(res) } : sprawdzZnacznik(tekst, trasa),
    })),
    {
      nazwa: API.sciezka,
      czekaNaGotowosc: true,
      ocen: (res, tekst) => {
        if (res.status !== API.status)
          return {
            ok: false,
            powod: `${opisStatusu(res)} (oczekiwano ${API.status} z Pages Functions)`,
          };
        let j;
        try {
          j = JSON.parse(tekst);
        } catch {
          return { ok: false, powod: 'odpowiedź API nie jest JSON (Functions nie działają?)' };
        }
        return j && j.message === API.komunikat
          ? { ok: true }
          : { ok: false, powod: 'API: nieoczekiwana treść odpowiedzi' };
      },
    },
  ];
  const wyniki = [];
  for (const k of kontrole) {
    const t0 = teraz();
    const zostalo = koniec - t0;
    if (zostalo <= 0) {
      wyniki.push({
        nazwa: k.nazwa,
        ok: false,
        powod: `przekroczony limit całości ${lim} s`,
        ms: 0,
      });
      continue;
    }
    let w;
    let proby = 0;
    // MIX-2822: koniec okna gotowości Functions (tylko kontrole /api/*), nigdy po limicie całości.
    const koniecOkna = k.czekaNaGotowosc ? Math.min(t0 + oknoApiMs, koniec) : t0;
    for (;;) {
      proby++;
      let niegotowe = false;
      try {
        const { res, tekst } = await pobierz(
          fetchImpl,
          `${a.baza}${k.nazwa}`,
          naglowki,
          Math.min(LIMIT_ZAPYTANIA_MS, proby === 1 ? zostalo : Math.max(1, koniec - teraz())),
        );
        niegotowe = k.czekaNaGotowosc === true && res.status === STATUS_NIEGOTOWE;
        w = k.ocen(res, tekst);
      } catch (e) {
        const m = String(e?.message ?? e)
          .replaceAll(id, '***')
          .replaceAll(sekret, '***');
        w = { ok: false, powod: `błąd zapytania: ${m.slice(0, 160)}` };
      }
      if (!niegotowe) break;
      if (teraz() + przerwaApiMs > koniecOkna) {
        w = {
          ok: false,
          powod: `prawdziwy 404: Functions nie odpowiadają po ${Math.round((teraz() - t0) / 1000)} s (${proby} prób, okno gotowości ${Math.round(oknoApiMs / 1000)} s)`,
        };
        break;
      }
      await czekaj(przerwaApiMs);
    }
    wyniki.push({
      nazwa: k.nazwa,
      ok: w.ok === true,
      ...(w.ok === true ? {} : { powod: w.powod ?? 'nieznany błąd' }),
      ms: teraz() - t0,
      ...(k.czekaNaGotowosc ? { proby } : {}),
    });
  }
  const ok = wyniki.length === kontrole.length && wyniki.every((w) => w.ok === true);
  return { ok, wyniki, ms: teraz() - start };
}

export function parsujArgi(argv) {
  const o = { url: '', limitS: LIMIT_S_DOMYSLNY, raport: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (v === undefined) return { blad: `brak wartości po ${a}` };
    if (a === '--url') o.url = v;
    else if (a === '--limit-s') o.limitS = Number(v);
    else if (a === '--raport') o.raport = v;
    else return { blad: `nieznany argument: ${a}` };
    i++;
  }
  if (!o.url) return { blad: 'brak --url' };
  return o;
}

async function main() {
  const o = parsujArgi(process.argv.slice(2));
  if (o.blad) {
    console.error(`smoke: CZERWONY: ${o.blad}`);
    console.error(
      'użycie: node scripts/preview-smoke.mjs --url https://dev.mixturemarketing-stona.pages.dev [--limit-s 100] [--raport plik.json]',
    );
    process.exit(1);
  }
  let r;
  try {
    r = await testDymny({ url: o.url, limitS: o.limitS });
  } catch (e) {
    r = {
      ok: false,
      powod: `błąd wewnętrzny: ${String(e?.message ?? e).slice(0, 160)}`,
      wyniki: [],
      ms: 0,
    };
  }
  for (const w of r.wyniki)
    console.log(
      `smoke: ${w.ok ? 'OK' : 'CZERWONY'} ${w.nazwa}${w.ok ? '' : `: ${w.powod}`} (${w.ms} ms${w.proby > 1 ? `, prób: ${w.proby}` : ''})`,
    );
  if (r.powod) console.error(`smoke: CZERWONY: ${r.powod}`);
  const sa = sprawdzAdres(o.url);
  if (o.raport) {
    try {
      fs.writeFileSync(
        o.raport,
        JSON.stringify(
          {
            url: sa.ok ? sa.baza : '(odrzucony)',
            ok: r.ok === true,
            powod: r.powod ?? '',
            ms: r.ms,
            wyniki: r.wyniki,
          },
          null,
          2,
        ),
      );
    } catch (e) {
      console.error(`smoke: nie zapisano raportu: ${String(e?.message ?? e).slice(0, 120)}`);
    }
  }
  console.log(
    `smoke: WYNIK ${r.ok === true ? 'ZIELONY' : 'CZERWONY'} kontrole=${r.wyniki.length} czerwone=${r.wyniki.filter((w) => !w.ok).length} czas=${r.ms} ms`,
  );
  process.exit(r.ok === true ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
