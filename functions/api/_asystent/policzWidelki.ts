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

const czytajBiblioteke = (db: D1Database) =>
  Promise.all([loadRawLibrary(db), loadPublicQuestionDefs(db)]);

async function policz(
  biblioteka: ReturnType<typeof czytajBiblioteke>,
  arg: Record<string, unknown>,
): Promise<string> {
  const [rawLib, defs] = await biblioteka;
  const config = parsePublicConfig(rawLib.params);
  const sprawdzone = sanitizePublicAnswers(arg, defs);
  if (sprawdzone.errors.length > 0) return doDopytania(arg, defs);
  const { min, max } = computePublicQuote(rawLib, sprawdzone.answers, config).priceRange;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max <= 0 || min > max)
    return BRAK_CENY;
  return `Widełki orientacyjnie: od ${min} do ${max} zł (PLN). To nie jest oferta; dokładną wycenę przygotowuje zespół.`;
}

/** Fabryka jest asynchroniczna: parametry narzędzia powstają z aktywnych pytań publicznych w D1. */
export async function utworzPoliczWidelki({
  db,
}: {
  db: D1Database;
}): Promise<Narzedzie<Record<string, unknown>>> {
  // MIX-4145: fabryka powstaje osobno w każdym żądaniu, więc odczyt biblioteki (także nieudany) jest jeden
  // na żądanie i wspólny dla jego wywołań; między żądaniami nic nie zostaje.
  let biblioteka: ReturnType<typeof czytajBiblioteke> | undefined;
  return {
    definicja: {
      name: NAZWA_NARZEDZIA,
      description:
        'Liczy orientacyjne widełki ceny projektu w PLN z odpowiedzi na pytania kalkulatora. ' +
        `Najpierw zapytaj o ${CEL}. Przekazuj tylko odpowiedzi podane przez rozmówcę, nie zgaduj. ` +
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
        return { dlaModelu: await policz((biblioteka ??= czytajBiblioteke(db)), arg) };
      } catch (e) {
        // Treść wyjątku nie trafia ani do modelu, ani do logu.
        console.error(`[czat-widelki] wycena: błąd ${e instanceof Error ? e.name : 'nieznany'}`);
        return { dlaModelu: BRAK_CENY };
      }
    },
  };
}
