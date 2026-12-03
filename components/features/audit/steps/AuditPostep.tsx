import React from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, CircleDashed, MinusCircle, XCircle } from 'lucide-react';
import { displayHost } from '../displayHost';
import type { KrokAudytu, KrokAudytuId } from '../../../../services/auditService';
import { E2, ETYKIETY_KROKOW, licznikSekund, statusKroku } from '../audytTeksty';
import { PROG_T6_S } from '../audytNaZywo';
import { isAudytPlacesEnabled } from '../../../../config/flags';

/**
 * MIX-2449 (Z7) + MIX-2553 (Z9), spec MIX-1315 E2: pomiar na żywo za flagą VITE_MM_AUDYT_NA_ZYWO.
 * Lista kroków zapala się w kolejności, w jakiej serwer je UKOŃCZYŁ (strumień NDJSON z run_audit);
 * pasek = odsetek ukończonych kroków (tylko ze strumienia). Jedyny zegar na ekranie to licznik
 * sekund od 0 (spec E2) i T6 po PROG_T6_S s — nie zapala żadnego kroku.
 * Telefon: licznik, pod nim lista. Komputer: lista po lewej, „Co sprawdzamy i po co” po prawej.
 * Treści z audytTeksty.ts.
 */

const KOLEJNOSC: readonly KrokAudytuId[] = ['pre_psi', 'html', 'psi', 'score', 'maps'];

/**
 * MIX-2586 (K1): przy wyłączonym Places serwer nie wysyła kroku `maps` (0 zapytań), więc lista
 * i pasek go nie czekają; linia `maps` ze strumienia i tak się pokaże (niezgodne przełączniki).
 */
export function krokiDoPokazania(
  placesWlaczone: boolean,
  gotowe: ReadonlySet<KrokAudytuId>,
): readonly KrokAudytuId[] {
  return KOLEJNOSC.filter((id) => id !== 'maps' || placesWlaczone || gotowe.has('maps'));
}

/** Pełne sekundy od zamontowania ekranu (licznik E2). */
function useSekundyOdStartu(): number {
  const [s, setS] = React.useState(0);
  React.useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setS(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return s;
}

interface AuditPostepProps {
  targetUrl: string;
  /** Kroki w kolejności nadejścia ze strumienia (= kolejność ukończenia na serwerze). */
  kroki: KrokAudytu[];
}

const AuditPostep: React.FC<AuditPostepProps> = ({ targetUrl, kroki }) => {
  const minelo = useSekundyOdStartu();
  // Pierwsza linia danego kroku wygrywa (powtórka ze strumienia nie dubluje wiersza).
  const ukonczone = kroki.filter((k, i) => kroki.findIndex((x) => x.step === k.step) === i);
  const gotowe = new Set(ukonczone.map((k) => k.step));
  const kolejnosc = krokiDoPokazania(isAudytPlacesEnabled(), gotowe);
  const oczekujace = kolejnosc.filter((id) => !gotowe.has(id));
  const procent = Math.round((ukonczone.length / kolejnosc.length) * 100);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      data-testid="postep-na-zywo"
      className="bg-white rounded-2xl border border-gray-200 p-6 md:p-12 w-full max-w-5xl mx-auto relative overflow-hidden"
    >
      <div
        className="absolute top-0 left-0 w-full h-1.5 bg-gray-100"
        role="progressbar"
        aria-label={E2.etykietaPaska}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={procent}
      >
        <div className="h-full bg-success transition-[width]" style={{ width: `${procent}%` }} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7">
          <h2 className="text-2xl font-bold text-dark mb-2 tracking-tight">{E2.naglowek}</h2>
          <p className="text-slate-700 mb-4">
            {E2.sprawdzamy}{' '}
            <span className="text-secondary font-semibold">{displayHost(targetUrl)}</span>
          </p>
          <p data-testid="licznik-sekund" className="text-4xl font-bold text-dark tabular-nums">
            <span className="sr-only">{E2.etykietaLicznika} </span>
            {licznikSekund(minelo)}
          </p>
          {minelo >= PROG_T6_S && (
            <p
              data-testid="e2-t6"
              role="status"
              className="mt-2 text-sm font-semibold text-amber-900"
            >
              {E2.dlugo}
            </p>
          )}

          <ol className="space-y-3 mt-6" aria-live="polite" data-testid="kroki-ukonczone">
            {ukonczone.map((k) => {
              const Ikona =
                k.status === 'ok' ? CheckCircle2 : k.status === 'error' ? XCircle : MinusCircle;
              return (
                <li key={k.step} data-krok={k.step} className="flex items-center gap-3 text-[15px]">
                  <Ikona
                    size={20}
                    aria-hidden
                    className={
                      k.status === 'ok'
                        ? 'text-emerald-700 shrink-0'
                        : k.status === 'error'
                          ? 'text-red-700 shrink-0'
                          : 'text-gray-500 shrink-0'
                    }
                  />
                  <span className="text-dark font-semibold">{ETYKIETY_KROKOW[k.step]}</span>
                  <span className="ml-auto text-slate-600 tabular-nums text-[13px] whitespace-nowrap">
                    {statusKroku(k.status, k.elapsed_ms)}
                  </span>
                </li>
              );
            })}
          </ol>
          {oczekujace.length > 0 && (
            <ul className="space-y-3 mt-3" data-testid="kroki-w-toku">
              {oczekujace.map((id) => (
                <li key={id} className="flex items-center gap-3 text-[15px] text-slate-600">
                  <CircleDashed size={20} aria-hidden className="shrink-0" />
                  <span>{ETYKIETY_KROKOW[id]}</span>
                  <span className="ml-auto text-[13px] whitespace-nowrap">{E2.wToku}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside
          data-testid="e2-po-co"
          aria-labelledby="e2-po-co-naglowek"
          className="lg:col-span-5 rounded-xl bg-slate-50 border border-slate-200 p-5"
        >
          <h3 id="e2-po-co-naglowek" className="text-lg font-bold text-dark">
            {E2.poCoNaglowek}
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-700 list-disc pl-5">
            {E2.poCo.map((z) => (
              <li key={z}>{z}</li>
            ))}
          </ul>
        </aside>
      </div>
    </motion.div>
  );
};

export default AuditPostep;
