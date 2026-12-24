// MIX-1814 (Z9, wariant A): harmonogram rozmów z I14 pod wynikiem /wycena/. Ten sam adres ramki co
// po formularzu kontaktu (`CALENDAR_IFRAME_SRC`). Komponent montuje się dopiero na ekranie wyniku po
// udanym „Wyślij i umów rozmowę” (lead już zapisany), więc przed kliknięciem strona nie wysyła
// żadnego żądania do calendar.google.com.
// MIX-3996: komponent zgłasza stan ładowania, żeby wynik pokazał przycisk „Umów rozmowę” tylko, gdy
// kalendarza nie ma. Samo `load` ramki nie wystarcza (przeglądarka wysyła je też dla strony błędu
// po zablokowaniu), a `error` ramki nie istnieje, więc obok idzie sonda `no-cors` do tej samej
// domeny. Sonda nie może celować w adres ramki: ma on Cross-Origin-Resource-Policy: same-site.
import React, { createContext, useContext, useEffect, useState } from 'react';
import { CALENDAR_IFRAME_SRC } from '../contact/contactConfig';

/** Po tym czasie bez załadowanego kalendarza wynik pokazuje przycisk (ramka ładuje się dalej). */
export const BOOKING_LOAD_TIMEOUT_MS = 6000;
/**
 * Przy blokadzie `load` strony błędu i błąd sondy przychodzą prawie razem. Błąd sondy do tylu ms po
 * `load` ramki znaczy więc blokadę; później znaczy, że kalendarz naprawdę się załadował.
 */
export const BLOCKED_LOAD_WINDOW_MS = 1000;
export const CALENDAR_PROBE_SRC = 'https://calendar.google.com/generate_204';

/**
 * `slow` = przycisk obok ramki (ładuje się po limicie czasu albo sonda padła długo po jej `load`);
 * `failed` = domena kalendarza nieosiągalna: ramka się nie załadowała albo jej `load` przyszedł
 * razem z błędem sondy.
 */
export type BookingStatus = 'loading' | 'ready' | 'slow' | 'failed';

/**
 * `true` = kalendarz nieosiągalny, ale wynik zostawia po nim miejsce, więc zamiast ramki staje w nim
 * komunikat (MIX-4261). Domyślnie ramka zostaje, a o zdjęciu całości decyduje wynik.
 */
export const BookingUnavailableContext = createContext(false);

interface BookingEmbedProps {
  onStatus?: (status: BookingStatus) => void;
}

const BookingEmbed: React.FC<BookingEmbedProps> = ({ onStatus }) => {
  // Czasy z `performance.now()`: zegar monotoniczny, niezależny od zegara systemowego.
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const [reachable, setReachable] = useState(false);
  const [late, setLate] = useState(false);
  const unavailable = useContext(BookingUnavailableContext);

  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), BOOKING_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    fetch(CALENDAR_PROBE_SRC, {
      mode: 'no-cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    }).then(
      () => setReachable(true),
      () => setFailedAt(performance.now()),
    );
  }, []);

  let status: BookingStatus = late ? 'slow' : 'loading';
  if (loadedAt !== null && reachable) status = 'ready';
  // Błąd sondy (przed limitem czasu czy po nim) zdejmuje ramkę, chyba że była załadowana dłużej niż
  // okno blokady. `load` po błędzie sondy daje różnicę ujemną, czyli też `failed`.
  if (failedAt !== null) {
    const stoodLongEnough = loadedAt !== null && failedAt - loadedAt > BLOCKED_LOAD_WINDOW_MS;
    status = stoodLongEnough ? 'slow' : 'failed';
  }
  useEffect(() => {
    onStatus?.(status);
  }, [onStatus, status]);

  return (
    <section
      aria-labelledby="booking-embed-title"
      data-testid="booking-embed"
      className="mt-8 text-left"
    >
      <h3 id="booking-embed-title" className="text-xl font-bold text-dark text-center">
        Wybierz termin rozmowy
      </h3>
      {/* Po błędzie akapit zostaje pusty i trzyma dwie linie, żeby panel pod nim nie podskoczył. */}
      <p className="mt-2 mb-4 min-h-10 text-sm text-gray-700 text-center">
        {unavailable
          ? null
          : 'Twoja konfiguracja jest już u nas. Kliknij wolny termin, a rozmowę dopiszemy do kalendarza.'}
      </p>
      <div className="w-full h-[600px] md:h-[640px] overflow-hidden rounded-2xl border border-gray-100 bg-white">
        {unavailable ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <h4 className="text-lg font-bold text-dark">Kalendarz się nie załadował</h4>
            <p className="max-w-sm text-sm text-gray-700">
              Twoja konfiguracja jest już u nas. Umów rozmowę przyciskiem przy wyniku wyceny.
            </p>
          </div>
        ) : (
          <iframe
            src={CALENDAR_IFRAME_SRC}
            title="Wolne terminy rozmowy (Kalendarz Google)"
            width="100%"
            height="100%"
            style={{ border: 0 }}
            // Liczy się pierwszy `load`: kolejne to nawigacja wewnątrz kalendarza.
            onLoad={() => {
              const now = performance.now();
              setLoadedAt((first) => first ?? now);
            }}
          />
        )}
      </div>
    </section>
  );
};

export default BookingEmbed;
