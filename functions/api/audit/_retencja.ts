/**
 * Retencja danych z audytu 360 (decyzja Jakuba MIX-1371 A, 16.11.2026; zastępuje MIX-627 A „PDF 90 dni”):
 * - raport PDF w R2 (`FILES`, klucze `audit/…`) jest usuwany, gdy jest starszy niż 30 dni (czas `uploaded` z R2);
 * - lead z audytu (`leads.source = 'audit'`) jest usuwany, gdy od momentu audytu (`created_at`, czyli zapisu leada
 *   przez `capture-lead`; gdy go brak, `updated_at`) minęło ponad 12 miesięcy kalendarzowych i lead nie został
 *   klientem. Późniejsza zmiana leada nie przedłuża terminu (poprawka Jakuba z 16.11, MIX-1842).
 *
 * Klient (nigdy nie kasowany): `status = 'converted'` ALBO `user_id` ustawiony ALBO w `users` jest konto z tym
 * samym adresem (bez względu na wielkość liter). Leady z innych źródeł (formularz, kalkulator) nie są ruszane.
 *
 * Granice: „starszy niż” = ściśle mniej niż próg. PDF z wiekiem dokładnie 30 dni zostaje, 30 dni i 1 s idzie.
 * Lead z audytu sprzed dokładnie 12 miesięcy zostaje. 12 miesięcy = ta sama data rok wcześniej (UTC); gdy takiego
 * dnia nie ma (29 lutego), próg to ostatni dzień tego miesiąca (28 lutego), nigdy wcześniej.
 *
 * - adres strony leada z audytu zapisany z e-mailem (`website`, `source_url`) jest czyszczony, gdy minął jego termin
 *   `website_retain_until` (capture-lead Z2: zapis + 90 dni, `RETENCJA_ADRESU_DNI`, migracja 0011; MIX-2498, spec
 *   Z14), a gdy terminu brak (stary przepływ), po 90 dniach od zapisu leada (MIX-2501). Lead zostaje, znika tylko adres.
 *   Klient (jak wyżej) zachowuje adres (decyzja MIX-2509 10A, MIX-2513). Szczegóły przy `WARUNEK_ADRESU`.
 *
 * Oba DELETE (kolejka Lineara i lead) idą w jednym `DB.batch` (jedna transakcja D1) z tym samym warunkiem co SELECT.
 *
 * Tryb próbny (`proba: true`) tylko liczy i wypisuje identyfikatory, niczego nie usuwa. Wynik i log zawierają
 * wyłącznie liczby, identyfikatory leadów (UUID) i klucze plików R2 (`audit/<ms>_<uuid>.pdf`), bez adresów e-mail.
 */

export interface RetencjaEnv {
  DB: D1Database;
  FILES?: R2Bucket;
}

export const DNI_PDF = 30;
export const MIESIACE_LEAD = 12;
export const PREFIKS_PDF = 'audit/';
/** Najwięcej plików i leadów na jedno wywołanie (timer woła codziennie, reszta przejdzie następnym razem). */
export const MAKS_PDF = 1000;
export const MAKS_LEADOW = 200;
export const MAKS_ADRESOW = 500;
/**
 * Termin adresu strony dla wierszy bez `website_retain_until` (stary przepływ, MIX-2501): moment zapisu + tyle dni.
 * Ta sama liczba co `RETENCJA_ADRESU_DNI` w capture-lead (decyzja P2: z e-mailem 90 dni); zgodność pilnuje test.
 * Stała jest tu, nie importowana z capture-lead, żeby Worker wynik-mm nie dociągał kodu endpointu.
 */
export const DNI_ADRESU = 90;
/** D1 przyjmuje najwyżej 100 parametrów w zapytaniu; paczka id do `IN (…)`. */
const PACZKA_ID = 50;
const MAKS_STRON_R2 = 10;

/** Czas w formacie D1 („YYYY-MM-DD HH:MM:SS”, UTC). */
export const czasD1 = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

export function progPdf(teraz: number): number {
  return teraz - DNI_PDF * 24 * 60 * 60 * 1000;
}

/** Próg zapisu dla starego przepływu: lead zapisany ściśle przed tym czasem ma adres po terminie. */
export function progAdresuStaregoPrzeplywu(teraz: number): number {
  return teraz - DNI_ADRESU * 24 * 60 * 60 * 1000;
}

export function progLeada(teraz: number): number {
  const d = new Date(teraz);
  // Najpierw 1. dzień miesiąca docelowego, potem dzień przycięty do jego długości (29.02 → 28.02).
  const cel = new Date(teraz);
  cel.setUTCDate(1);
  cel.setUTCMonth(d.getUTCMonth() - MIESIACE_LEAD);
  const ostatni = new Date(Date.UTC(cel.getUTCFullYear(), cel.getUTCMonth() + 1, 0)).getUTCDate();
  cel.setUTCDate(Math.min(d.getUTCDate(), ostatni));
  return cel.getTime();
}

/**
 * Lead NIE jest klientem: jeden tekst dla reguły 12 miesięcy (lead) i reguły 90 dni (adres strony, decyzja
 * Jakuba MIX-2509 10A: klienci zachowują adres z audytu). Klient = `converted` ALBO `user_id` ALBO konto w `users`.
 */
const NIE_KLIENT = `coalesce(l.status, '') <> 'converted'
  AND l.user_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(l.email))`;

// Warunek leada do usunięcia; jeden tekst dla SELECT i DELETE, więc lead skonwertowany w międzyczasie zostaje.
const WARUNEK_LEADA = `l.source = 'audit'
  AND coalesce(l.created_at, l.updated_at) < ?
  AND ${NIE_KLIENT}`;

/**
 * Warunek adresu strony do wyczyszczenia (MIX-2498, Z14); jeden tekst dla SELECT i UPDATE.
 * - tylko leady z audytu (`source = 'audit'`): formularz i kalkulator nie mają terminu adresu;
 * - wiersz z `website_retain_until` (zapis capture-lead po Z2): termin minął ściśle, `website_retain_until < teraz`;
 *   wpis z terminem równym „teraz” zostaje do następnego przebiegu. Oba czasy w tym samym formacie `toISOString()`
 *   (`YYYY-MM-DDTHH:MM:SS.sssZ`, UTC), więc porównanie tekstowe w SQLite jest porównaniem czasu;
 * - wiersz bez terminu (NULL: lead sprzed Z2 albo z przepływu z wyłączoną flagą `AUDIT_NA_ZYWO`; MIX-2501, uwaga U1
 *   do MIX-2498): termin = moment zapisu + `DNI_ADRESU`, czyli `coalesce(created_at, updated_at) < teraz − 90 dni`
 *   (ta sama granica ścisła; oba czasy w formacie D1 `czasD1`). Lead sam dalej podlega tylko regule 12 miesięcy;
 * - jest jeszcze co czyścić (adres albo adres źródłowy), więc wyczyszczony wiersz nie wraca w kolejnych przebiegach;
 * - lead nie jest klientem (`NIE_KLIENT`, ten sam warunek co reguła 12 miesięcy; decyzja MIX-2509 10A, MIX-2513):
 *   klient zachowuje adres w obu przepływach; lead skonwertowany między SELECT a UPDATE też go zachowuje.
 */
const WARUNEK_ADRESU = `l.source = 'audit'
  AND ((l.website_retain_until IS NOT NULL AND l.website_retain_until < ?)
    OR (l.website_retain_until IS NULL AND coalesce(l.created_at, l.updated_at) < ?))
  AND (l.website IS NOT NULL OR l.source_url IS NOT NULL)
  AND ${NIE_KLIENT}`;

export interface WynikRetencji {
  tryb: 'proba' | 'kasowanie';
  czas: string;
  pdf: {
    prog: string;
    sprawdzone: number;
    do_usuniecia: number;
    usuniete: number;
    klucze: string[];
    pominiete?: string;
  };
  leady: {
    prog: string;
    do_usuniecia: number;
    usuniete: number;
    id: string[];
    klienci_chronieni: number;
  };
  adresy: {
    prog: string;
    do_usuniecia: number;
    usuniete: number;
    id: string[];
    pominiete?: string;
  };
}

async function retencjaPdf(env: RetencjaEnv, teraz: number, proba: boolean) {
  const prog = progPdf(teraz);
  const wynik: WynikRetencji['pdf'] = {
    prog: new Date(prog).toISOString(),
    sprawdzone: 0,
    do_usuniecia: 0,
    usuniete: 0,
    klucze: [],
  };
  if (!env.FILES) {
    wynik.pominiete = 'brak FILES';
    return wynik;
  }
  let cursor: string | undefined;
  for (let strona = 0; strona < MAKS_STRON_R2 && wynik.klucze.length < MAKS_PDF; strona++) {
    const lista = await env.FILES.list({ prefix: PREFIKS_PDF, cursor, limit: 1000 });
    for (const o of lista.objects) {
      wynik.sprawdzone += 1;
      if (!o.key.startsWith(PREFIKS_PDF)) continue;
      if (new Date(o.uploaded).getTime() < prog && wynik.klucze.length < MAKS_PDF) {
        wynik.klucze.push(o.key);
      }
    }
    if (!lista.truncated) break;
    cursor = lista.cursor;
  }
  wynik.do_usuniecia = wynik.klucze.length;
  if (!proba && wynik.klucze.length > 0) {
    await env.FILES.delete(wynik.klucze);
    wynik.usuniete = wynik.klucze.length;
  }
  return wynik;
}

async function retencjaLeadow(env: RetencjaEnv, teraz: number, proba: boolean) {
  const prog = czasD1(progLeada(teraz));
  const kandydaci = await env.DB.prepare(
    `SELECT l.id AS id FROM leads l WHERE ${WARUNEK_LEADA} ORDER BY l.id LIMIT ?`,
  )
    .bind(prog, MAKS_LEADOW)
    .all<{ id: string }>();
  const id = (kandydaci.results ?? []).map((w) => String(w.id));
  const chronieni = await env.DB.prepare(
    `SELECT count(*) AS n FROM leads l
     WHERE l.source = 'audit' AND coalesce(l.created_at, l.updated_at) < ?
       AND NOT (${NIE_KLIENT})`,
  )
    .bind(prog)
    .first<{ n: number }>();
  const wynik: WynikRetencji['leady'] = {
    prog,
    do_usuniecia: id.length,
    usuniete: 0,
    id,
    klienci_chronieni: Number(chronieni?.n ?? 0),
  };
  if (proba) return wynik;
  for (let i = 0; i < id.length; i += PACZKA_ID) {
    const paczka = id.slice(i, i + PACZKA_ID);
    const miejsca = paczka.map(() => '?').join(', ');
    // Najpierw kolejka Lineara (klucz obcy do leads), potem sam lead; oba z tym samym warunkiem co SELECT
    // i w jednej transakcji (`batch`): błąd drugiego DELETE nie zostawia leada bez wiersza kolejki.
    const wyniki = await env.DB.batch([
      env.DB.prepare(
        `DELETE FROM linear_leady WHERE lead_id IN (${miejsca})
           AND lead_id IN (SELECT l.id FROM leads l WHERE ${WARUNEK_LEADA})`,
      ).bind(...paczka, prog),
      env.DB.prepare(
        `DELETE FROM leads WHERE id IN (${miejsca})
           AND id IN (SELECT l.id FROM leads l WHERE ${WARUNEK_LEADA})`,
      ).bind(...paczka, prog),
    ]);
    wynik.usuniete += Number(wyniki[1]?.meta?.changes ?? 0);
  }
  return wynik;
}

/** Baza bez migracji 0011 (kolumna `website_retain_until`): reguła adresu nie ma czego sprawdzać. */
const brakKolumnyTerminu = (e: unknown) =>
  e instanceof Error &&
  /no such column/i.test(e.message) &&
  e.message.includes('website_retain_until');

async function retencjaAdresow(env: RetencjaEnv, teraz: number, proba: boolean) {
  const prog = new Date(teraz).toISOString();
  const progStary = czasD1(progAdresuStaregoPrzeplywu(teraz));
  const wynik: WynikRetencji['adresy'] = { prog, do_usuniecia: 0, usuniete: 0, id: [] };
  let kandydaci: D1Result<{ id: string }>;
  try {
    kandydaci = await env.DB.prepare(
      `SELECT l.id AS id FROM leads l WHERE ${WARUNEK_ADRESU} ORDER BY l.id LIMIT ?`,
    )
      .bind(prog, progStary, MAKS_ADRESOW)
      .all<{ id: string }>();
  } catch (e) {
    // Bez migracji 0011 nie ma terminów adresu (capture-lead działa wtedy w trybie sprzed Z2), więc reguła
    // jest pomijana zamiast blokować resztę retencji. Każdy inny błąd D1 leci dalej.
    if (!brakKolumnyTerminu(e)) throw e;
    wynik.pominiete = 'brak kolumny website_retain_until';
    return wynik;
  }
  wynik.id = (kandydaci.results ?? []).map((w) => String(w.id));
  wynik.do_usuniecia = wynik.id.length;
  if (proba) return wynik;
  for (let i = 0; i < wynik.id.length; i += PACZKA_ID) {
    const paczka = wynik.id.slice(i, i + PACZKA_ID);
    const miejsca = paczka.map(() => '?').join(', ');
    // Ten sam warunek co SELECT: wiersz, któremu w międzyczasie zmieniono termin albo źródło, zostaje.
    // Kolumna `details` nie jest ruszana: capture-lead zapisuje tam tylko `score` (liczba 0–100), `pdf_key`
    // (`audit/<ms>_<uuid>.pdf`) i skrót audytu `audyt` (_skrotAudytu.ts: liczby, wartości logiczne i kody
    // z zamkniętej listy), bez adresu strony; pilnuje tego test retencji na wierszu zapisanym przez capture-lead.
    // UPDATE uruchamia wyzwalacz `updated_at` z migracji 0009: to zamierzone, CRM widzi zmianę (lead bez adresu).
    const r = await env.DB.prepare(
      `UPDATE leads SET website = NULL, source_url = NULL
         WHERE id IN (${miejsca}) AND id IN (SELECT l.id FROM leads l WHERE ${WARUNEK_ADRESU})`,
    )
      .bind(...paczka, prog, progStary)
      .run();
    wynik.usuniete += Number(r?.meta?.changes ?? 0);
  }
  return wynik;
}

/** Jedno przejście retencji. Błąd R2 albo D1 leci dalej (endpoint oddaje 500 bez szczegółów). */
export async function wykonajRetencje(
  env: RetencjaEnv,
  opcje: { proba: boolean; teraz?: number },
): Promise<WynikRetencji> {
  const teraz = opcje.teraz ?? Date.now();
  const pdf = await retencjaPdf(env, teraz, opcje.proba);
  const leady = await retencjaLeadow(env, teraz, opcje.proba);
  // Po leadach: lead usunięty regułą 12 miesięcy nie wymaga już czyszczenia adresu.
  const adresy = await retencjaAdresow(env, teraz, opcje.proba);
  const wynik: WynikRetencji = {
    tryb: opcje.proba ? 'proba' : 'kasowanie',
    czas: new Date(teraz).toISOString(),
    pdf,
    leady,
    adresy,
  };
  console.log(`[audyt:retencja] ${JSON.stringify(wynik)}`);
  return wynik;
}
