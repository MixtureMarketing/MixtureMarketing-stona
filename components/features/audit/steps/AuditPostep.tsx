import React from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, CircleDashed, MinusCircle, XCircle } from 'lucide-react';
import { displayHost } from '../displayHost';
import type { KrokAudytu, KrokAudytuId } from '../../../../services/auditService';

/**
 * MIX-2449 (Z7, spec MIX-1315 E2): pomiar na żywo za flagą VITE_MM_AUDYT_NA_ZYWO. Lista kroków
 * zapala się w kolejności, w jakiej serwer je UKOŃCZYŁ (strumień NDJSON z run_audit), a pasek
 * pokazuje odsetek ukończonych kroków. Bez zegarów i bez animacji „na czas”: nic tu nie rośnie
 * samo, każda zmiana na ekranie to linia ze strumienia. Dawny kreator (flaga wył.) ma dalej
 * AuditProgress.
 */

export const ETYKIETY_KROKOW: Record<KrokAudytuId, string> = {
  pre_psi: 'Sprawdzam adres i zabezpieczenia',
  html: 'Łączę się ze stroną i sprawdzam nagłówki bezpieczeństwa',
  psi: 'Google mierzy szybkość, dostępność i SEO na telefonie',
  maps: 'Szukam firmy w Mapach Google',
  score: 'Liczę wynik ogólny',
};

const KOLEJNOSC: readonly KrokAudytuId[] = ['pre_psi', 'html', 'psi', 'maps', 'score'];

const OPIS_STATUSU: Record<KrokAudytu['status'], string> = {
  ok: 'gotowe',
  error: 'nie udało się',
  skipped: 'pominięte',
};

/** Sekundy z jednym miejscem po przecinku (pl-PL), np. 12,3 s. */
export const sekundy = (ms: number) =>
  `${(Math.max(0, ms) / 1000).toLocaleString('pl-PL', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} s`;

interface AuditPostepProps {
  targetUrl: string;
  /** Kroki w kolejności nadejścia ze strumienia (= kolejność ukończenia na serwerze). */
  kroki: KrokAudytu[];
}

const AuditPostep: React.FC<AuditPostepProps> = ({ targetUrl, kroki }) => {
  // Pierwsza linia danego kroku wygrywa (powtórka ze strumienia nie dubluje wiersza).
  const ukonczone = kroki.filter((k, i) => kroki.findIndex((x) => x.step === k.step) === i);
  const gotowe = new Set(ukonczone.map((k) => k.step));
  const oczekujace = KOLEJNOSC.filter((id) => !gotowe.has(id));
  const procent = Math.round((ukonczone.length / KOLEJNOSC.length) * 100);
  const ostatni = ukonczone[ukonczone.length - 1];

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      data-testid="postep-na-zywo"
      className="bg-white rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04),0_24px_60px_-30px_rgba(16,24,40,0.18)] p-8 md:p-14 max-w-3xl mx-auto border border-gray-200 relative overflow-hidden"
    >
      <div
        className="absolute top-0 left-0 w-full h-1 bg-gray-100"
        role="progressbar"
        aria-label="Ukończone kroki pomiaru"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={procent}
      >
        <div className="h-full bg-success transition-[width]" style={{ width: `${procent}%` }} />
      </div>

      <h2 className="text-2xl font-bold text-dark mb-2 tracking-tight">Pomiar w toku…</h2>
      <p className="text-gray-500 mb-1">
        Sprawdzamy: <span className="text-secondary font-semibold">{displayHost(targetUrl)}</span>
      </p>
      <p className="text-[13px] text-gray-400 mb-8">
        Pomiar może potrwać do 60 sekund — prosimy nie zamykać tej karty.
      </p>

      <ol className="space-y-3" aria-live="polite" data-testid="kroki-ukonczone">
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
                    ? 'text-success shrink-0'
                    : k.status === 'error'
                      ? 'text-red-600 shrink-0'
                      : 'text-gray-400 shrink-0'
                }
              />
              <span className="text-dark font-semibold">{ETYKIETY_KROKOW[k.step]}</span>
              <span className="ml-auto text-gray-500 tabular-nums text-[13px]">
                {OPIS_STATUSU[k.status]} · {sekundy(k.elapsed_ms)}
              </span>
            </li>
          );
        })}
      </ol>
      {oczekujace.length > 0 && (
        <ul className="space-y-3 mt-3" data-testid="kroki-w-toku">
          {oczekujace.map((id) => (
            <li key={id} className="flex items-center gap-3 text-[15px] text-gray-400">
              <CircleDashed size={20} aria-hidden className="shrink-0" />
              <span>{ETYKIETY_KROKOW[id]}</span>
              <span className="ml-auto text-[13px]">w toku…</span>
            </li>
          ))}
        </ul>
      )}
      {ostatni && (
        <p className="text-[12px] text-gray-400 mt-6 tabular-nums">
          Ostatni krok ukończony po {sekundy(ostatni.elapsed_ms)} od początku pomiaru.
        </p>
      )}
    </motion.div>
  );
};

export default AuditPostep;
