import React from 'react';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import Button from '../../common/Button';
import type { AuditOgolny } from '../../../services/auditService';
import { TRESC_ZGODY_MARKETINGOWEJ } from '../../../lib/audit/zgodaMarketingowa';

/**
 * Audyt na żywo Z2 (MIX-2447, spec MIX-1315 E3a + E4): wynik ogólny bez e-maila, pod nim prośba
 * o e-mail. Pola: e-mail (wymagany), telefon (opcjonalny), osobna i domyślnie pusta zgoda
 * marketingowa (P4; treść z jednej stałej, tej samej, której skrót zapisuje serwer).
 * Szczegółów (kategorie, poprawki) ten ekran nie ma i mieć nie może: przeglądarka dostaje je
 * dopiero z capture-lead po wysłaniu tego formularza.
 */

/** Kolor wyniku (E3a): zielony ≥ 90, żółty 50–89, czerwony < 50. */
export function kolorWyniku(w: number | null): 'zielony' | 'zolty' | 'czerwony' | 'brak' {
  if (typeof w !== 'number' || !Number.isFinite(w)) return 'brak';
  if (w >= 90) return 'zielony';
  if (w >= 50) return 'zolty';
  return 'czerwony';
}

const KLASY_KOLORU: Record<ReturnType<typeof kolorWyniku>, string> = {
  zielony: 'text-emerald-700 border-emerald-300 bg-emerald-50',
  zolty: 'text-amber-800 border-amber-300 bg-amber-50',
  czerwony: 'text-red-700 border-red-300 bg-red-50',
  brak: 'text-slate-700 border-slate-300 bg-slate-50',
};

/**
 * Data pomiaru dla użytkownika (T8): „DD.MM, GG:MM” po polsku, w czasie Europe/Warsaw.
 * Nieczytelna data = null (wtedy nie zgadujemy, sekcja pokazuje samą informację o braku daty).
 */
export function formatDatyPomiaru(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('pl-PL', {
    timeZone: 'Europe/Warsaw',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const NAZWY_ZRODEL: Record<string, string> = {
  scrape: 'treść strony',
  reputation: 'opinie Google',
};

interface Props {
  ogolny: AuditOgolny;
  email: string;
  setEmail: (v: string) => void;
  telefon: string;
  setTelefon: (v: string) => void;
  zgoda: boolean;
  setZgoda: (v: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
  wysylanie: boolean;
  blad: string | null;
}

const AuditWynikOgolny: React.FC<Props> = ({
  ogolny,
  email,
  setEmail,
  telefon,
  setTelefon,
  zgoda,
  setZgoda,
  onSubmit,
  wysylanie,
  blad,
}) => {
  const wynik = ogolny.client.total_score;
  const kolor = kolorWyniku(wynik);
  const braki = (ogolny.client.unavailable ?? []).map((u) => NAZWY_ZRODEL[u] ?? u);
  // Z8 (MIX-2448): porównanie tylko, gdy serwer dał `mm` (flaga, zasada porównania, wpis w KV).
  const mm = ogolny.mm && Number.isFinite(ogolny.mm.total_score) ? ogolny.mm : null;
  const dataMm = mm ? formatDatyPomiaru(mm.zmierzono) : null;

  return (
    <motion.div
      key="wynik-ogolny"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="max-w-xl w-full mx-auto bg-white rounded-2xl border border-gray-200 p-8 md:p-10"
    >
      <h2 className="text-2xl font-bold text-dark mb-4 tracking-tight text-center">
        Wynik ogólny Twojej strony
      </h2>
      {mm && (
        <p data-testid="wynik-t7" className="mb-4 text-center text-slate-700">
          Twoja strona obok naszej. Ten sam pomiar, to samo narzędzie.
        </p>
      )}
      <div
        data-testid="wynik-ogolny"
        data-kolor={kolor}
        className={`mx-auto w-40 h-40 rounded-full border-4 grid place-items-center text-5xl font-bold ${KLASY_KOLORU[kolor]}`}
        aria-label={
          typeof wynik === 'number' ? `Wynik ogólny ${wynik} na 100` : 'Wynik ogólny nieznany'
        }
      >
        {typeof wynik === 'number' ? wynik : '—'}
      </div>
      {mm && (
        <section data-testid="wynik-mm" aria-label="Wynik mixturemarketing.pl" className="mt-6">
          <h3 className="text-lg font-bold text-dark text-center">mixturemarketing.pl</h3>
          <div
            data-testid="wynik-mm-liczba"
            data-kolor={kolorWyniku(mm.total_score)}
            data-nieaktualny={mm.nieaktualny ? 'tak' : 'nie'}
            className={`mx-auto mt-2 w-28 h-28 rounded-full border-4 grid place-items-center text-4xl font-bold ${KLASY_KOLORU[kolorWyniku(mm.total_score)]}`}
            aria-label={`Wynik mixturemarketing.pl ${mm.total_score} na 100`}
          >
            {mm.total_score}
          </div>
          <p data-testid="wynik-mm-data" className="mt-2 text-sm text-slate-700 text-center">
            {dataMm ? `Nasza strona: pomiar z ${dataMm}.` : 'Nasza strona: data pomiaru nieznana.'}
          </p>
          {mm.nieaktualny && (
            <p
              data-testid="wynik-mm-nieaktualny"
              role="status"
              className="mt-1 text-sm font-semibold text-amber-800 text-center"
            >
              Nieaktualny pomiar: ostatni udany pomiar naszej strony jest starszy niż 26 godzin.
            </p>
          )}
        </section>
      )}
      {braki.length > 0 && (
        <p role="status" className="mt-4 text-sm text-slate-700 text-center">
          Część pomiaru się nie udała: {braki.join(', ')}. Reszta jest prawdziwa.
        </p>
      )}
      <p className="mt-6 text-gray-600 text-center">
        Zobacz, z czego wynika Twój wynik: 4 kategorie i 3 najważniejsze poprawki. Wystarczy e-mail.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4">
        <h3 className="text-lg font-bold text-dark">
          Zobacz szczegóły teraz, a pełny raport wyślemy w 1 dzień roboczy.
        </h3>
        <label className="block text-sm font-semibold text-slate-800">
          E-mail
          <input
            type="email"
            name="email"
            autoComplete="email"
            placeholder="twoj@email.pl"
            className="mt-1 w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-secondary focus:ring-4 focus:ring-secondary/15 outline-none"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label className="block text-sm font-semibold text-slate-800">
          Telefon (opcjonalnie)
          <input
            type="tel"
            name="phone"
            autoComplete="tel"
            maxLength={40}
            className="mt-1 w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-secondary focus:ring-4 focus:ring-secondary/15 outline-none"
            value={telefon}
            onChange={(e) => setTelefon(e.target.value)}
          />
        </label>
        <label className="flex items-start gap-3 text-sm text-slate-800">
          <input
            type="checkbox"
            name="marketing_consent"
            className="mt-1 h-5 w-5"
            checked={zgoda}
            onChange={(e) => setZgoda(e.target.checked)}
          />
          <span>{TRESC_ZGODY_MARKETINGOWEJ}</span>
        </label>
        <p className="text-xs text-gray-500">
          Napiszemy tylko w sprawie tego raportu, chyba że zaznaczysz zgodę wyżej. Dane trzymamy 12
          miesięcy od ostatniego kontaktu.
        </p>
        {blad && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            {blad}
          </p>
        )}
        <Button
          disabled={wysylanie}
          className="w-full min-h-12 text-lg justify-center rounded-xl active:scale-[0.98] transition-transform"
        >
          Pokaż szczegóły i wyślij raport{' '}
          <ArrowRight className="ml-2" size={20} aria-hidden="true" />
        </Button>
      </form>
    </motion.div>
  );
};

export default AuditWynikOgolny;
