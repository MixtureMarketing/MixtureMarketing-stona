import React from 'react';
import { motion } from 'framer-motion';
import { RotateCcw } from 'lucide-react';
import Button from '../../common/Button';
import type { AuditResult } from '../../../services/auditService';
import {
  BRAK_LICZBY,
  E3B,
  NAZWY_NAGLOWKOW,
  STAN_NAGLOWKA,
  etykietaKategorii,
  podziekowanie,
} from './audytTeksty';
import {
  KLASY_KOLORU,
  POZYCJE_NAGLOWKOW,
  kategorieKlienta,
  kolorWyniku,
  najwazniejszePoprawki,
  stanNaglowka,
  type SzczegolyKlienta,
} from './audytNaZywo';

/**
 * MIX-2553 (Z9, spec MIX-1315 E3b): szczegóły po e-mailu (dane z capture-lead, bez nowego
 * pomiaru). Nad nimi T13. 4 kafelki (Szybkość, Dostępność, Bezpieczeństwo, SEO) z wynikiem
 * odwiedzającego i kolorem jak w E3a; Bezpieczeństwo z listą 7 nagłówków; 3 najważniejsze poprawki.
 * Decyzja P6 = C: bez kolumny „nasz wynik”.
 *
 * A11 (XSS z treści badanej strony): tytuł strony (`seo.title`) pokazujemy jako zwykły tekst
 * w JSX (React escapuje); bez wstawiania surowego HTML (pilnuje test auditZ9, A11).
 * Treści z audytTeksty.ts.
 */
interface Props {
  data: AuditResult;
  email: string;
  onReset: () => void;
}

const Kafelek: React.FC<React.PropsWithChildren<{ nazwa: string; wynik: number | null }>> = ({
  nazwa,
  wynik,
  children,
}) => {
  const kolor = kolorWyniku(wynik);
  return (
    <li
      data-testid="e3b-kafelek"
      data-kategoria={nazwa}
      className="rounded-xl border border-gray-200 p-5 flex flex-col gap-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-lg font-bold text-dark">{nazwa}</h4>
        <span
          data-testid="e3b-wynik"
          data-kolor={kolor}
          role="img"
          aria-label={etykietaKategorii(nazwa, wynik)}
          className={`w-16 h-16 shrink-0 rounded-full border-4 grid place-items-center text-xl font-bold ${KLASY_KOLORU[kolor]}`}
        >
          {wynik ?? BRAK_LICZBY}
        </span>
      </div>
      {children}
    </li>
  );
};

const AuditSzczegoly: React.FC<Props> = ({ data, email, onReset }) => {
  const c = data.client as SzczegolyKlienta;
  const k = kategorieKlienta(c);
  const poprawki = najwazniejszePoprawki(c);
  const tytul = typeof c.seo?.title === 'string' && c.seo.title.trim() ? c.seo.title : null;

  return (
    <motion.div
      key="szczegoly"
      data-testid="szczegoly"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="w-full max-w-5xl mx-auto space-y-6"
    >
      <p
        data-testid="e3b-t13"
        role="status"
        className="rounded-2xl border-2 border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-slate-900"
      >
        {podziekowanie(email)}
      </p>

      <div className="bg-white rounded-2xl border border-gray-200 p-6 md:p-10">
        <h2 className="text-2xl font-bold text-dark tracking-tight">{E3B.naglowek}</h2>

        <section aria-label={E3B.kategorieEtykieta} className="mt-6">
          <ul className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Kafelek nazwa={E3B.szybkosc} wynik={k.szybkosc} />
            <Kafelek nazwa={E3B.dostepnosc} wynik={k.dostepnosc} />
            <Kafelek nazwa={E3B.bezpieczenstwo} wynik={k.bezpieczenstwo}>
              <ul
                data-testid="e3b-naglowki"
                aria-label={E3B.naglowkiEtykieta}
                className="space-y-1"
              >
                {POZYCJE_NAGLOWKOW.map((p) => {
                  const st = stanNaglowka(c.security_headers, p);
                  return (
                    <li
                      key={p}
                      data-naglowek={p}
                      data-stan={st}
                      className="flex justify-between gap-3 text-sm text-slate-700"
                    >
                      <span>{NAZWY_NAGLOWKOW[p]}</span>
                      <span
                        className={
                          st === 'ok'
                            ? 'font-semibold text-emerald-800 whitespace-nowrap'
                            : st === 'nie_zmierzono'
                              ? 'text-slate-600 whitespace-nowrap'
                              : 'font-semibold text-red-800 whitespace-nowrap'
                        }
                      >
                        {STAN_NAGLOWKA[st]}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Kafelek>
            <Kafelek nazwa={E3B.seo} wynik={k.seo}>
              <p data-testid="e3b-tytul" className="text-sm text-slate-700 break-words">
                {tytul === null ? (
                  E3B.brakTytulu
                ) : (
                  <>
                    <span className="font-semibold">{E3B.tytulStrony}</span>{' '}
                    <span data-testid="e3b-tytul-tekst">{tytul}</span>
                  </>
                )}
              </p>
            </Kafelek>
          </ul>
        </section>

        <section aria-labelledby="e3b-poprawki" className="mt-8">
          <h3 id="e3b-poprawki" className="text-xl font-bold text-dark">
            {E3B.poprawkiNaglowek}
          </h3>
          {poprawki.length > 0 ? (
            <ol
              data-testid="e3b-poprawki"
              className="mt-3 space-y-2 list-decimal pl-6 text-slate-800"
            >
              {poprawki.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-slate-700">{E3B.brakPoprawek}</p>
          )}
        </section>

        <div className="mt-8">
          <Button
            variant="outline"
            onClick={onReset}
            className="w-full lg:w-auto min-h-12 justify-center rounded-xl"
          >
            <RotateCcw className="mr-2" size={18} aria-hidden="true" /> {E3B.jeszczeRaz}
          </Button>
        </div>
      </div>
    </motion.div>
  );
};

export default AuditSzczegoly;
