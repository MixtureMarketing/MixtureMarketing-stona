import React from 'react';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import Button from '../../common/Button';
import type { AuditOgolny } from '../../../services/auditService';
import type { GdzieWGoogleWynik } from '../../../services/auditGdzieService';
import { WynikGdzieWGoogle } from './AuditGdzieWGoogle';
import { BRAK_LICZBY, E3A, E4, NAZWY_ZRODEL, czesciowy, etykietaWyniku } from './audytTeksty';
import { KLASY_KOLORU, kolorWyniku } from './audytNaZywo';

export { kolorWyniku };

/**
 * Audyt na żywo, spec MIX-1315 E3a + E4 (Z2 MIX-2447, ekrany Z9 MIX-2553): wynik ogólny bez
 * e-maila, ramka T9 „Czego nie zmierzyliśmy”, pod nimi prośba o e-mail. Pola: e-mail (wymagany),
 * telefon (opcjonalny), osobna i domyślnie pusta zgoda marketingowa (P4).
 * Decyzja P6 = C (MIX-2514): BEZ porównania z naszą stroną — nawet gdy odpowiedź niesie `mm`,
 * ekran go nie pokazuje (T7, T8 usunięte).
 * Szczegółów (kategorie, poprawki) ten ekran nie ma i mieć nie może: przeglądarka dostaje je
 * dopiero z capture-lead po wysłaniu tego formularza. Treści z audytTeksty.ts.
 */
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
  /** MIX-2532 (Z13): wynik „Gdzie jesteś w Google”; brak = brak bloku. */
  gdzie?: GdzieWGoogleWynik | null;
}

const POLE =
  'mt-1 w-full px-4 py-3 rounded-xl border border-gray-300 focus:border-secondary focus:ring-4 focus:ring-secondary/15 outline-none';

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
  gdzie,
}) => {
  const wynik = ogolny.client.total_score;
  const kolor = kolorWyniku(wynik);
  const braki = (ogolny.client.unavailable ?? []).map((u) => NAZWY_ZRODEL[u] ?? u);

  return (
    <motion.div
      key="wynik-ogolny"
      data-testid="ekran-e3a"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="w-full max-w-4xl mx-auto bg-white rounded-2xl border border-gray-200 p-6 md:p-10"
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        <section aria-labelledby="e3a-naglowek" className="text-center">
          <h2 id="e3a-naglowek" className="text-2xl font-bold text-dark mb-4 tracking-tight">
            {E3A.naglowek}
          </h2>
          <div
            data-testid="wynik-ogolny"
            data-kolor={kolor}
            role="img"
            aria-label={etykietaWyniku(wynik)}
            className={`mx-auto w-40 h-40 rounded-full border-4 grid place-items-center text-5xl font-bold ${KLASY_KOLORU[kolor]}`}
          >
            {typeof wynik === 'number' ? wynik : BRAK_LICZBY}
          </div>
          {gdzie && <WynikGdzieWGoogle wynik={gdzie} />}
          {braki.length > 0 && (
            <p data-testid="e3a-t10" role="status" className="mt-4 text-sm text-slate-700">
              {czesciowy(braki)}
            </p>
          )}
          <p data-testid="e3a-t16" className="mt-6 text-slate-700">
            {E3A.zacheta}
          </p>
        </section>

        <aside
          data-testid="e3a-t9"
          aria-labelledby="e3a-t9-naglowek"
          className="rounded-xl bg-slate-50 border border-slate-200 p-5 text-left"
        >
          <h3 id="e3a-t9-naglowek" className="text-lg font-bold text-dark">
            {E3A.czegoNieNaglowek}
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-700 list-disc pl-5">
            {E3A.czegoNie.map((z) => (
              <li key={z}>{z}</li>
            ))}
          </ul>
          <p className="mt-3 text-sm font-semibold text-slate-800">{E3A.czegoNiePelny}</p>
        </aside>
      </div>

      <form data-testid="ekran-e4" onSubmit={onSubmit} className="mt-10 space-y-4">
        <h3 className="text-lg font-bold text-dark">{E4.naglowek}</h3>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <label className="block text-sm font-semibold text-slate-800">
            {E4.etykietaEmail}
            <input
              type="email"
              name="email"
              autoComplete="email"
              placeholder={E4.placeholderEmail}
              className={POLE}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label className="block text-sm font-semibold text-slate-800">
            {E4.etykietaTelefonu}
            <input
              type="tel"
              name="phone"
              autoComplete="tel"
              maxLength={40}
              className={POLE}
              value={telefon}
              onChange={(e) => setTelefon(e.target.value)}
            />
          </label>
        </div>
        <label className="flex items-start gap-3 text-sm text-slate-800">
          <input
            type="checkbox"
            name="marketing_consent"
            className="mt-1 h-5 w-5"
            checked={zgoda}
            onChange={(e) => setZgoda(e.target.checked)}
          />
          <span>{E4.zgoda}</span>
        </label>
        <p className="text-xs text-slate-600">{E4.informacja}</p>
        {blad && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            {blad}
          </p>
        )}
        <Button
          disabled={wysylanie}
          className="w-full min-h-12 text-lg justify-center rounded-xl active:scale-[0.98] transition-transform"
        >
          {E4.przycisk} <ArrowRight className="ml-2" size={20} aria-hidden="true" />
        </Button>
      </form>
    </motion.div>
  );
};

export default AuditWynikOgolny;
