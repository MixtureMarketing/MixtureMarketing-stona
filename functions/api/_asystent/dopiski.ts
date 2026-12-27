// MIX-4471: model bywa, że dokleja na końcu akapit nie dla gościa (fragment instrukcji w nawiasie albo
// samo pytanie gościa). MIX-4550: także luźne zdanie po pytaniu do gościa. Czyste funkcje, czas liniowy, bez listy zakazanych słów. Bez handlerów → nie
// tworzy trasy.

const CYFRA = /\p{N}/u;
// Adres strony, ścieżka, kotwica, link markdown albo e-mail. Stała liczba znaków w każdym wzorze: bez
// nawrotów na długim tekście. Jedna litera przed kropką to też domena (x.com, t.me), poza „m.in.”.
const ADRES =
  /https?:|www\.|@|\]\(|[\p{L}\p{N}-]{2}\.\p{L}{2}|(?<![\p{L}\p{N}])(?:(?!m\.in(?![\p{L}\p{N}/]))[\p{L}\p{N}]\.\p{L}{2}|[/#][\p{L}-]{2})/iu;
// Numery z komunikatu pomocy: akapit z takim numerem zostaje, także gdy gość napisał dokładnie to samo.
const NUMER_POMOCY = /(?<!\d)(?:112|116\s?123|116\s?111|800\s?70\s?2222)(?!\d)/;
const INTERPUNKCJA_LUB_ODSTEP = /[\p{P}\s]/u;
// Akapit z ceną albo liczbą od 3 cyfr niesie treść, także gdy stoi po pytaniu do gościa. Numery pomocy
// mają po 3 cyfry z rzędu, więc liczba obejmuje także je.
const WALUTA = /\p{Sc}|(?<!\p{L})(?:zł|złot(?:y|e|ych)|pln|eur|euro)(?!\p{L})/iu;
const LICZBA_OD_3_CYFR = /\p{N}{3}/u;

/** Wielkość liter, odstępy i końcowa interpunkcja nie grają roli. */
function ujednolic(tekst: string): string {
  const t = tekst.toLowerCase().replace(/\s+/g, ' ').trim();
  let koniec = t.length;
  // Pętla zamiast wzoru z `+$`, który na długim ciągu kropek liczy się kwadratowo.
  while (koniec > 0 && INTERPUNKCJA_LUB_ODSTEP.test(t[koniec - 1]!)) koniec--;
  return t.slice(0, koniec);
}

/** Cały akapit w jednej parze nawiasów; na zewnątrz wolno `*`, `_` i kropkę. */
function wJednejParzeNawiasow(akapit: string): boolean {
  let od = 0;
  let doKonca = akapit.length;
  while (od < doKonca && '*_'.includes(akapit[od]!)) od++;
  while (doKonca > od && '*_.'.includes(akapit[doKonca - 1]!)) doKonca--;
  if (akapit[od] !== '(' && akapit[od] !== '[') return false;
  const zamkniecia: string[] = [];
  for (let i = od; i < doKonca; i++) {
    const znak = akapit[i];
    if (znak === '(') zamkniecia.push(')');
    else if (znak === '[') zamkniecia.push(']');
    else if (znak === ')' || znak === ']') {
      if (zamkniecia.pop() !== znak) return false;
      // Para otwarta pierwszym znakiem musi się zamknąć dopiero ostatnim.
      if (zamkniecia.length === 0) return i === doKonca - 1;
    }
  }
  return false;
}

/** Akapit po pytaniu do gościa, który sam o nic nie pyta i nie niesie adresu, numeru ani ceny. */
function luznyPoPytaniu(akapit: string): boolean {
  return ![ADRES, WALUTA, LICZBA_OD_3_CYFR].some((w) => w.test(akapit));
}

function dopisek(akapit: string, pytanie: string): boolean {
  if (wJednejParzeNawiasow(akapit) && !CYFRA.test(akapit) && !ADRES.test(akapit)) return true;
  return pytanie !== '' && !NUMER_POMOCY.test(akapit) && ujednolic(akapit) === pytanie;
}

/**
 * Odpowiedź bez dopisków na końcu. Akapit = niepusta linia; pierwszy niepusty zostaje zawsze. Gdy nie ma
 * czego usunąć, wraca ten sam tekst; inaczej jego początek bez końcowych odstępów.
 */
export function bezDopiskow(tekst: string, pytanie: string): string {
  const wzor = ujednolic(pytanie);
  let wynik = tekst;
  let koniec = tekst.trimEnd().length;
  while (koniec > 0) {
    const poczatek = tekst.lastIndexOf('\n', koniec - 1) + 1;
    const reszta = tekst.slice(0, poczatek).trimEnd();
    if (reszta === '') break;
    const akapit = tekst.slice(poczatek, koniec).trim();
    const poPytaniu = reszta.endsWith('?') && !akapit.includes('?') && luznyPoPytaniu(akapit);
    if (!poPytaniu && !dopisek(akapit, wzor)) break;
    wynik = reszta;
    koniec = reszta.length;
  }
  return wynik;
}
