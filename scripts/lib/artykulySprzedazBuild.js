// MIX-1856: krok budowy zalezny od przelacznika VITE_MM_ARTYKULY_SPRZEDAZ (dwa artykuly o SEO).
// Funkcja czysta (tekst -> tekst), bez dostepu do plikow: testy w tests/seo/artykulySprzedazBuild.test.ts.
// Wolana przez scripts/apply-artykuly-sprzedaz-build.mjs po `vite build`, tylko gdy przelacznik == '1'.

export const ARTYKULY_BASE_URL = 'https://mixturemarketing.pl';

/** Kotwica: wpis artykulu o aplikacjach z AI w sekcji Bazy wiedzy llms.txt. */
export const ARTYKULY_LLMS_ANCHOR = `  - [Aplikacje dedykowane z AI](${ARTYKULY_BASE_URL}/baza-wiedzy/aplikacje-dedykowane-z-ai-kiedy-warto/): kiedy dedykowana aplikacja z elementami AI się opłaca, a kiedy wystarczy gotowe narzędzie`;

/** Linie llms.txt dla obu artykulow (bez kwot: llms.txt ich nie powiela). */
export const ARTYKULY_LLMS_LINES = [
  `  - [Ile kosztuje pozycjonowanie strony](${ARTYKULY_BASE_URL}/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony/): od czego zależy cena SEO, modele rozliczeń i jak porównać oferty; kwoty tylko na stronie`,
  `  - [SEO lokalne dla małej firmy](${ARTYKULY_BASE_URL}/baza-wiedzy/seo-lokalne-dla-malej-firmy/): Profil Firmy w Google, spójne dane firmy, opinie klientów i pomiar efektów`,
];

/**
 * Dopisuje do llms.txt linie obu artykulow tuz po kotwicy. Idempotentna (obie linie juz sa = tekst
 * bez zmian). Fail-closed: brak kotwicy albo tylko jedna z dwoch linii = blad, nigdy cichy brak wpisu.
 */
export function addArtykulyToLlms(text) {
  const lines = text.split('\n');
  const present = ARTYKULY_LLMS_LINES.filter((l) => lines.includes(l)).length;
  if (present === ARTYKULY_LLMS_LINES.length) return text;
  if (present > 0)
    throw new Error('llms.txt: tylko część linii artykułów MIX-1856 (plik zmieniony ręcznie)');
  const i = lines.indexOf(ARTYKULY_LLMS_ANCHOR);
  if (i < 0) {
    throw new Error(
      'llms.txt: brak wpisu „Aplikacje dedykowane z AI” (kotwica artykułów MIX-1856)',
    );
  }
  lines.splice(i + 1, 0, ...ARTYKULY_LLMS_LINES);
  return lines.join('\n');
}
