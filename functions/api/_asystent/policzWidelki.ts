// Narzędzie czatu `policz_widelki` (MIX-3272). Bez handlerów → nie tworzy trasy.
// Żadnej nowej logiki cen: te same funkcje i ten sam odczyt biblioteki co
// POST /api/estimation/public-quote. Narzędzie tylko CZYTA tabele est_*: nie zna leadów,
// nie wysyła maili i nie woła Lineara. Do modelu trafiają wyłącznie widełki i kody pytań.
import {
  computePublicQuote,
  parsePublicConfig,
  sanitizePublicAnswers,
  PUBLIC_NUMBER_RANGES,
  PUBLIC_TEXT_MAX,
  type PublicQuestionDef,
} from '../../../lib/estimation/publicQuote';
import { loadPublicQuestionDefs, loadRawLibrary } from '../estimation/_engineDb';
import type { Narzedzie } from './typy';

export const NAZWA_NARZEDZIA = 'policz_widelki';

export const BRAK_CENY =
  'Nie mogę teraz policzyć widełek orientacyjnie. Nie podawaj żadnej ceny; zaproponuj kontakt z zespołem.';
const POCZATEK = 'Brak widełek, nie da się jeszcze policzyć ceny orientacyjnie.';
const OBCE = 'Używaj wyłącznie pól z parametrów narzędzia.';
const CEL = 'project_goal';
const CYTATY = 'cytaty';
const POMINIETE = 'Pominięte, bo gość tego nie podał:';

/** Litera, cyfra albo znak łączony: taki sąsiad znaczy, że cytat jest tylko kawałkiem słowa. */
const SLOWO_NA_KONCU = /[\p{L}\p{N}\p{M}]$/u;
const SLOWO_NA_POCZATKU = /^[\p{L}\p{N}\p{M}]/u;
const LITERA_LUB_CYFRA = /[\p{L}\p{N}]/u;
const CYFRA = /\p{Nd}/u;

// Liczebniki polskie z odmianą i angielskie. Bez „one” i „ten”: po polsku to zaimki.
const LICZEBNIKI = new Set(
  [
    'jeden jedna jedno jednego jednej jednym jedną',
    'dwa dwie dwóch dwu dwom dwóm dwoma dwiema dwaj dwoje dwojga oba obie obu obydwa obydwie obydwu oboje',
    'trzy trzech trzem trzema trzej troje trojga',
    'cztery czterech czterem czterema czterej czworo czworga',
    'pięć pięciu pięcioma pięcioro sześć sześciu sześcioma sześcioro siedem siedmiu siedmioma siedmioro',
    'osiem ośmiu ośmioma ośmioro dziewięć dziewięciu dziewięcioma dziesięć dziesięciu dziesięcioma',
    'jedenaście jedenastu dwanaście dwunastu trzynaście trzynastu czternaście czternastu',
    'piętnaście piętnastu szesnaście szesnastu siedemnaście siedemnastu osiemnaście osiemnastu',
    'dziewiętnaście dziewiętnastu dwadzieścia dwudziestu trzydzieści trzydziestu czterdzieści czterdziestu',
    'pięćdziesiąt pięćdziesięciu sześćdziesiąt sześćdziesięciu siedemdziesiąt siedemdziesięciu',
    'osiemdziesiąt osiemdziesięciu dziewięćdziesiąt dziewięćdziesięciu',
    'sto stu dwieście dwustu trzysta trzystu czterysta czterystu pięćset pięciuset',
    'two three four five six seven eight nine eleven twelve thirteen fourteen fifteen sixteen',
    'seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred',
  ]
    .join(' ')
    .split(' '),
);

/** Wiadomość z rozmowy. Źródłem cytatów jest tylko rola `user`. */
export interface WiadomoscRozmowy {
  role: string;
  content?: unknown;
}

interface WierszPytania extends PublicQuestionDef {
  text?: unknown;
}

type Opcja = { value: string; label: string };

/** Opcje do schematu; zła lista = null (pytanie wypada ze schematu, walidacja i tak je odrzuci). */
function opcjeDoSchematu(raw: unknown): Opcja[] | null {
  if (typeof raw !== 'string') return null;
  try {
    const lista: unknown = JSON.parse(raw);
    if (!Array.isArray(lista) || lista.length === 0) return null;
    const out: Opcja[] = [];
    for (const o of lista) {
      const { value, label } = (o ?? {}) as { value?: unknown; label?: unknown };
      if (typeof value !== 'string') return null;
      out.push({ value, label: typeof label === 'string' ? label : value });
    }
    return out;
  } catch {
    return null;
  }
}

/** Schemat jednego pytania albo null, gdy walidacja nie przyjęłaby żadnej odpowiedzi. */
function schematPytania(w: WierszPytania): Record<string, unknown> | null {
  const tekst = typeof w.text === 'string' ? w.text : w.code;
  if (w.answer_type === 'number') {
    const zakres = PUBLIC_NUMBER_RANGES[w.code];
    if (!zakres) return null;
    return { type: 'integer', minimum: zakres[0], maximum: zakres[1], description: tekst };
  }
  if (w.answer_type === 'bool') return { type: 'boolean', description: tekst };
  if (w.answer_type === 'text')
    return { type: 'string', maxLength: PUBLIC_TEXT_MAX, description: tekst };
  if (w.answer_type !== 'select' && w.answer_type !== 'multiselect') return null;
  const opcje = opcjeDoSchematu(w.options_json);
  if (!opcje) return null;
  const wartosci = opcje.map((o) => o.value);
  const description = `${tekst} Opcje: ${opcje.map((o) => `${o.value} = ${o.label}`).join('; ')}`;
  if (w.answer_type === 'select') return { type: 'string', enum: wartosci, description };
  return {
    type: 'array',
    items: { type: 'string', enum: wartosci },
    uniqueItems: true,
    maxItems: wartosci.length,
    description,
  };
}

async function parametry(db: D1Database): Promise<Record<string, unknown>> {
  const properties: Record<string, unknown> = {};
  try {
    const res = await db
      .prepare(
        `SELECT code, text, answer_type, options_json FROM est_questions WHERE visibility = 'public' AND is_active = 1 ORDER BY sort_order`,
      )
      .all();
    for (const w of (res.results ?? []) as unknown as WierszPytania[]) {
      const schemat = schematPytania(w);
      if (schemat) properties[w.code] = schemat;
    }
  } catch (e) {
    console.error(`[czat-widelki] pytania: błąd ${e instanceof Error ? e.name : 'nieznany'}`);
  }
  if (Object.keys(properties).length > 0)
    properties[CYTATY] = {
      type: 'object',
      additionalProperties: { type: 'string' },
      description: 'Kod pytania -> dosłowny fragment wiadomości rozmówcy z tą odpowiedzią.',
    };
  return { type: 'object', properties, additionalProperties: false };
}

/**
 * Komunikat po odmowie walidacji: tylko kody pytań z bazy. Kod ani wartość od modelu nie wracają.
 * Każda odpowiedź jest sprawdzana osobno tą samą funkcją co w wycenie publicznej.
 */
function doDopytania(arg: Record<string, unknown>, defs: PublicQuestionDef[]): string {
  const znane = new Set(defs.map((d) => d.code));
  // Bez pytania o cel w bazie nie ma o co pytać.
  if (!znane.has(CEL)) return BRAK_CENY;
  const zle: string[] = [];
  let obce = false;
  for (const [kod, wartosc] of Object.entries(arg)) {
    if (!znane.has(kod)) {
      obce = true;
      continue;
    }
    const sam = sanitizePublicAnswers({ [kod]: wartosc }, defs);
    // Błąd inny niż sam brak celu dotyczy tej odpowiedzi.
    if (sam.reasons.some((r) => r !== `wymagane: ${CEL}`)) zle.push(kod);
  }
  const brakCelu = arg[CEL] === undefined || arg[CEL] === null;
  if (brakCelu) zle.unshift(CEL);
  const czesci = [POCZATEK];
  if (zle.length) czesci.push(`Zapytaj o: ${zle.join(', ')}.`);
  if (obce) czesci.push(OBCE);
  return czesci.join(' ');
}

/** Porównanie bez względu na wielkość liter i liczbę odstępów. */
const porownywalny = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Czy `cytat` stoi w `tekst` całymi słowami. KMP: czas liniowy także przy powtarzających się znakach. */
function calymiSlowami(tekst: string, cytat: string): boolean {
  if (cytat.length > tekst.length) return false;
  const wstecz = new Int32Array(cytat.length);
  for (let i = 1, k = 0; i < cytat.length; i++) {
    while (k > 0 && cytat[i] !== cytat[k]) k = wstecz[k - 1]!;
    if (cytat[i] === cytat[k]) k++;
    wstecz[i] = k;
  }
  // Dwie jednostki, bo litera spoza BMP to para zastępcza.
  const odSlowa = SLOWO_NA_POCZATKU.test(cytat.slice(0, 2));
  const doSlowa = SLOWO_NA_KONCU.test(cytat.slice(-2));
  for (let i = 0, k = 0; i < tekst.length; i++) {
    while (k > 0 && tekst[i] !== cytat[k]) k = wstecz[k - 1]!;
    if (tekst[i] === cytat[k]) k++;
    if (k < cytat.length) continue;
    const start = i + 1 - cytat.length;
    const zPrzodu = odSlowa && SLOWO_NA_KONCU.test(tekst.slice(Math.max(0, start - 2), start));
    const zTylu = doSlowa && SLOWO_NA_POCZATKU.test(tekst.slice(i + 1, i + 3));
    if (!zPrzodu && !zTylu) return true;
    k = wstecz[k - 1]!;
  }
  return false;
}

const maLiczbe = (cytat: string) =>
  CYFRA.test(cytat) || cytat.split(/[^\p{L}]+/u).some((slowo) => LICZEBNIKI.has(slowo));

/** Cytat od modelu to dane: liczy się tylko napis, który naprawdę padł w wiadomości gościa. */
function popartaCytatem(pytanie: PublicQuestionDef, cytat: unknown, goscia: string[]): boolean {
  if (typeof cytat !== 'string') return false;
  const szukany = porownywalny(cytat);
  if (!LITERA_LUB_CYFRA.test(szukany)) return false;
  if (pytanie.answer_type === 'number' && !maLiczbe(szukany)) return false;
  return goscia.some((tekst) => calymiSlowami(tekst, szukany));
}

/** Zostawia cel i odpowiedzi z cytatem; `pominiete` to wyłącznie kody pytań z bazy. */
function tylkoPoparte(
  arg: Record<string, unknown>,
  defs: PublicQuestionDef[],
  goscia: string[],
): { odpowiedzi: Record<string, unknown>; pominiete: string[] } {
  const { [CYTATY]: cytaty, ...odpowiedzi } = arg;
  const zrodlo = (cytaty ?? {}) as Record<string, unknown>;
  const pominiete: string[] = [];
  for (const d of defs) {
    if (d.code === CEL || !Object.hasOwn(odpowiedzi, d.code) || odpowiedzi[d.code] === null)
      continue;
    const cytat = Object.hasOwn(zrodlo, d.code) ? zrodlo[d.code] : undefined;
    if (popartaCytatem(d, cytat, goscia)) continue;
    delete odpowiedzi[d.code];
    pominiete.push(d.code);
  }
  return { odpowiedzi, pominiete };
}

const czytajBiblioteke = (db: D1Database) =>
  Promise.all([loadRawLibrary(db), loadPublicQuestionDefs(db)]);

async function policz(
  biblioteka: ReturnType<typeof czytajBiblioteke>,
  arg: Record<string, unknown>,
  goscia: string[],
): Promise<string> {
  const [rawLib, defs] = await biblioteka;
  const config = parsePublicConfig(rawLib.params);
  const { odpowiedzi, pominiete } = tylkoPoparte(arg, defs, goscia);
  const dopisek = pominiete.length ? ` ${POMINIETE} ${pominiete.join(', ')}.` : '';
  const sprawdzone = sanitizePublicAnswers(odpowiedzi, defs);
  if (sprawdzone.errors.length > 0) return doDopytania(odpowiedzi, defs) + dopisek;
  const { min, max } = computePublicQuote(rawLib, sprawdzone.answers, config).priceRange;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max <= 0 || min > max)
    return BRAK_CENY;
  return `Widełki orientacyjnie: od ${min} do ${max} zł (PLN). To nie jest oferta; dokładną wycenę przygotowuje zespół.${dopisek}`;
}

/** Fabryka jest asynchroniczna: parametry narzędzia powstają z aktywnych pytań publicznych w D1. */
export async function utworzPoliczWidelki({
  db,
  wiadomosci = [],
}: {
  db: D1Database;
  wiadomosci?: readonly WiadomoscRozmowy[];
}): Promise<Narzedzie<Record<string, unknown>>> {
  const goscia = wiadomosci.flatMap((m) =>
    m.role === 'user' && typeof m.content === 'string' ? [porownywalny(m.content)] : [],
  );
  // MIX-4145: fabryka powstaje osobno w każdym żądaniu, więc odczyt biblioteki (także nieudany) jest jeden
  // na żądanie i wspólny dla jego wywołań; między żądaniami nic nie zostaje.
  let biblioteka: ReturnType<typeof czytajBiblioteke> | undefined;
  return {
    definicja: {
      name: NAZWA_NARZEDZIA,
      description:
        'Liczy orientacyjne widełki ceny projektu w PLN z odpowiedzi na pytania kalkulatora. ' +
        `Do policzenia wystarczy sam ${CEL}: gdy rodzaj projektu wynika z wiadomości rozmówcy, ` +
        `wywołaj narzędzie od razu. O ${CEL} zapytaj tylko, gdy nie wynika. ` +
        'Przekazuj tylko odpowiedzi podane przez rozmówcę, nie zgaduj. ' +
        `Do każdej odpowiedzi poza ${CEL} podaj w ${CYTATY} dosłowny fragment jego wiadomości ` +
        '(przy liczbie razem z liczbą); bez takiego cytatu odpowiedź jest pomijana. ' +
        'Nie podawaj innych cen niż z tego narzędzia.',
      parameters: await parametry(db),
    },
    waliduj(argumenty) {
      if (typeof argumenty !== 'object' || argumenty === null || Array.isArray(argumenty))
        throw new TypeError('argumenty: nie obiekt');
      return argumenty as Record<string, unknown>;
    },
    async wykonaj(arg) {
      try {
        return { dlaModelu: await policz((biblioteka ??= czytajBiblioteke(db)), arg, goscia) };
      } catch (e) {
        // Treść wyjątku nie trafia ani do modelu, ani do logu.
        console.error(`[czat-widelki] wycena: błąd ${e instanceof Error ? e.name : 'nieznany'}`);
        return { dlaModelu: BRAK_CENY };
      }
    },
  };
}
