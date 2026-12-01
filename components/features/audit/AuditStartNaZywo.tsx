import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, ArrowRight, Globe } from 'lucide-react';
import Button from '../../common/Button';
import { E1 } from './audytTeksty';
import { PolaGdzieWGoogle, wymaganiaGdzie, type PolaGdzie } from './AuditGdzieWGoogle';

/**
 * MIX-2553 (Z9, spec MIX-1315 E1 + E5): start audytu na żywo za flagą VITE_MM_AUDYT_NA_ZYWO.
 * Telefon: pole i przycisk na pełną szerokość, przycisk ≥ 48 px. Komputer (≥ 1024 px): pole
 * i przycisk w jednym rzędzie. Błąd (E5) pokazywany nad formularzem jako alert.
 * Wszystkie treści z audytTeksty.ts. „Gdzie jesteś w Google (opcjonalnie)” to JEDNA rozwijana
 * sekcja: nazwa firmy, a przy włączonym Places (Z13, MIX-2587 = A) także miasto i hasła (pole
 * `gdzie`). Wypełniona częściowo (miasto albo hasło) = firma, miasto i hasło wymagane (natywne
 * `required`), a sekcja jest wtedy otwarta, żeby walidacja była widoczna.
 */
interface Props {
  url: string;
  setUrl: (url: string) => void;
  companyName: string;
  setCompanyName: (name: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  error: string | null;
  /** MIX-2532 (Z13): pola miasta i haseł; brak = brak pól (przełącznik Places wyłączony). */
  gdzie?: { pola: PolaGdzie; setPola: (p: PolaGdzie) => void };
  /** MIX-1335: kreator osadzony w innej stronie (np. /zmien-agencje/) nie może dać drugiego H1. */
  poziomNaglowka?: 'h1' | 'h2';
}

const POLE =
  'w-full px-4 py-3 rounded-xl border border-gray-300 focus:border-secondary focus:ring-4 focus:ring-secondary/15 outline-none text-[16px]';

const ETYKIETA = 'text-sm font-semibold text-slate-800';

const AuditStartNaZywo: React.FC<Props> = ({
  url,
  setUrl,
  companyName,
  setCompanyName,
  onSubmit,
  error,
  gdzie,
  poziomNaglowka = 'h1',
}) => {
  const Naglowek = poziomNaglowka;
  const [otwarta, setOtwarta] = useState(false);
  const czesciowo = gdzie ? wymaganiaGdzie(gdzie.pola).czesciowo : false;
  return (
    <motion.div
      key="start-na-zywo"
      data-testid="ekran-e1"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="w-full max-w-3xl mx-auto bg-white rounded-2xl border border-gray-200 p-6 md:p-12"
    >
      <Naglowek className="text-3xl md:text-4xl font-extrabold text-dark tracking-tight text-balance">
        {E1.naglowek}
      </Naglowek>
      <p className="mt-3 text-lg text-slate-700">{E1.podtytul}</p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4">
        {error && (
          <div
            role="alert"
            className="p-3.5 bg-red-50 text-red-800 rounded-xl text-sm font-semibold flex items-center gap-2 border border-red-200"
          >
            <AlertTriangle size={17} aria-hidden="true" className="shrink-0" /> {error}
          </div>
        )}
        <label htmlFor="audyt-adres" className="block text-sm font-semibold text-slate-800">
          {E1.etykietaAdresu}
        </label>
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Globe
              aria-hidden="true"
              className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500"
              size={19}
            />
            <input
              id="audyt-adres"
              type="url"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={E1.placeholderAdresu}
              className={`${POLE} pl-12 min-h-12`}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={(e) => {
                // Brak schematu → https:// (jak w dawnym E1); białe znaki obcinane.
                const v = e.target.value.trim();
                if (v && !/^https?:\/\//i.test(v)) setUrl(`https://${v}`);
                else if (v !== e.target.value) setUrl(v);
              }}
              required
            />
          </div>
          <Button
            data-testid="e1-przycisk"
            className="w-full lg:w-auto min-h-12 text-lg justify-center rounded-xl whitespace-nowrap"
          >
            {E1.przycisk} <ArrowRight className="ml-2" size={20} aria-hidden="true" />
          </Button>
        </div>

        <details
          className="rounded-xl border border-gray-200 p-4"
          open={otwarta || czesciowo}
          onToggle={(e) => setOtwarta(e.currentTarget.open)}
          // Przeglądarka nie pokazuje błędu pola w zwiniętej sekcji: przy próbie wysłania z
          // brakującym polem otwieramy ją na miejscu (imperatywnie, bo `open` z propsów mógł
          // się nie zmienić, gdy odwiedzający zwinął sekcję ręcznie).
          onInvalidCapture={(e) => {
            e.currentTarget.open = true;
          }}
        >
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">
            {E1.gdzieWGoogle}
          </summary>
          <label htmlFor="audyt-firma" className={`mt-3 block ${ETYKIETA}`}>
            {E1.etykietaFirmy}
          </label>
          <input
            id="audyt-firma"
            type="text"
            autoComplete="organization"
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            placeholder={E1.placeholderFirmy}
            className={`${POLE} mt-1`}
            required={czesciowo}
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
          />
          {gdzie && (
            <PolaGdzieWGoogle
              pola={gdzie.pola}
              setPola={gdzie.setPola}
              klasaEtykiety={ETYKIETA}
              klasaPola={POLE}
            />
          )}
        </details>

        <p data-testid="e1-t4" className="text-sm text-slate-600">
          {E1.drobny}{' '}
          <a href={E1.adresPolityki} className="underline text-secondary font-semibold">
            {E1.linkPolityki}
          </a>
          .
        </p>
      </form>
    </motion.div>
  );
};

export default AuditStartNaZywo;
