// MIX-2832: jeden wygląd kalkulatora /wycena/: układ A („Kolumna z projektem”, MIX-2793) w jasnej
// kolorystyce jasnych podstron (DESIGN.md, Cennik/Kontakt). Ciemne wyglądy (stary i granatowy z
// MIX-1867) oraz warianty B/C usunięte razem z ich przełącznikami wyglądu. Tu WYŁĄCZNIE wygląd
// (klasy) i teksty stanów; logika liczenia i kontrakty API zostają w hookach i formLogic.
import { isConfigPreviewEnabled, isLivePriceBarEnabled } from './livePrice';

/** Komunikat, gdy Turnstile nie oddał tokenu (zabezpieczenie nie wystartowało). */
export const CAPTCHA_START_ERROR = 'Nie udało się uruchomić zabezpieczenia, odśwież stronę.';

/** Zestaw klas kalkulatora (pola, opcje, przyciski, komunikaty). */
export interface CalcUi {
  optionBtn: string;
  optionOn: string;
  optionOff: string;
  input: string;
  label: string;
  help: string;
  error: string;
  btnPrimary: string;
  btnBack: string;
  btnSecondary: string;
  alert: string;
}

// Tokeny jasnych podstron: nagłówki text-dark (#213261), treść text-gray-700 (#374151), akcent
// tekstu text-accent-dark (#2d739a; primary #61b6de na bieli nie trzyma AA), wybrane opcje i linki
// w secondary (#3f3d91). Cele dotyku ≥ 48 px (min-h-12), tekst pól 1rem (bez powiększania na iOS).
// MIX-1937: pigułka akcji ma jednolite tło #4D4B9F (biały na #4D4B9F = 7,4:1; axe liczy kontrast
// bez „incomplete”). Fokus = globalny :focus-visible z index.css.
export const CALC_UI: CalcUi = {
  optionBtn:
    'group flex min-h-12 w-full items-center gap-3 rounded-2xl border-2 px-4 py-3 text-left text-base transition-colors duration-200',
  optionOn: 'border-secondary bg-secondary/5 text-dark',
  optionOff: 'border-gray-300 bg-white text-gray-700 hover:border-secondary/60',
  input:
    'min-h-12 w-full rounded-2xl border border-gray-300 bg-white px-4 py-3 text-base text-dark placeholder:text-[#6b7280] transition-colors hover:border-secondary/60 focus:border-secondary focus:ring-2 focus:ring-secondary/40 aria-[invalid=true]:border-red-600',
  label: 'block text-lg font-extrabold leading-snug text-dark',
  help: 'text-sm leading-relaxed text-gray-700',
  error: 'text-sm font-medium text-red-700',
  btnPrimary:
    'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#4D4B9F] px-8 py-3 text-base font-extrabold text-white shadow-lg transition-all duration-300 motion-safe:hover:-translate-y-0.5 hover:shadow-[0_8px_25px_-5px_rgba(97,182,222,0.6)] disabled:cursor-wait disabled:opacity-60 disabled:hover:translate-y-0',
  btnBack:
    'inline-flex min-h-12 items-center gap-1 rounded-full px-3 text-base text-gray-700 transition-colors hover:text-dark hover:underline disabled:invisible',
  btnSecondary:
    'inline-flex min-h-12 items-center justify-center rounded-full border border-secondary/50 px-8 py-3 text-base text-secondary transition-colors hover:border-secondary',
  alert: 'rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800',
};

/**
 * Karta kalkulatora na jasnym tle strony (bg-gray-50): biała, border-gray-100, spoczynek shadow-sm
 * (DESIGN.md). MIX-1894: to JEDYNA ramka wokół odpowiedzi; pytania, e-mail i wynik nie mają
 * własnych ramek. Telefon (< 640 px): karta bez ramki i zaokrągleń na całą szerokość ekranu (-mx-4
 * znosi px-4 Containera), odstęp 16 px; pasek ceny ma -mx-6 pod p-6 karty, na telefonie -mx-4.
 * Ta sama klasa w prerenderze (WycenaCalculator): szkielet i kalkulator mają tę samą szerokość (CLS).
 */
export const CALC_SHELL =
  '-mx-4 bg-white p-4 sm:mx-0 sm:rounded-3xl sm:border sm:border-gray-100 sm:p-6 sm:shadow-sm md:p-10 max-sm:[&_[data-testid=live-price-bar]]:-mx-4';

/**
 * Prawa kolumna „Twój projekt” pokazuje cenę i zakres z podglądu ceny, więc stoi tylko wtedy, gdy
 * podgląd w ogóle liczy (pasek ceny albo podgląd konfiguracji włączony; bez nich kolumna obiecywałaby
 * widełki, które nie przyjdą). Oba przełączniki są stałymi builda, więc prerender (szkielet) i
 * kalkulator mają tę samą siatkę (bez skoku układu).
 */
export const isProjectAsideEnabled = (): boolean =>
  isLivePriceBarEnabled() || isConfigPreviewEnabled();

/** Siatka układu A: od lg karta kroku + prawa kolumna 340 px; bez kolumny jedna karta. */
export const calcGrid = (withAside: boolean): string =>
  withAside ? 'grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start' : 'max-w-3xl';
