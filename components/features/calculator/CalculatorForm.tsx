// Wielokrokowy formularz kalkulatora — kroki wg GRUP pytań z API (data-driven), ostatni krok
// = kontakt (e-mail + honeypot + submit). Widoczność pytań (visible_if) liczy hook; tu render.
// MIX-1867: pasek postępu z nazwami kroków, pytania bez własnych ramek, przyciski-pigułki, fokus na
// nagłówku kroku po Dalej/Wstecz, osobny komunikat o niedziałającym zabezpieczeniu.
// MIX-2832: jeden wygląd (układ A, jasna kolorystyka; CalculatorLayout). Kroki, walidacja,
// zdarzenia GA4 i wysyłka bez zmian.
// MIX-2842: podsumowanie błędów NAD treścią kroku; po nieudanej walidacji strona przewija się do
// niego (na telefonie 390 px był pod pytaniami, poza ekranem), fokus na pierwszym polu z błędem.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import QuestionField from './QuestionField';
import RodoKlauzulaKrotka from '../../common/RodoKlauzulaKrotka';
import { CONTACT_STEP, firstErrorTarget } from './formLogic';
import { CAPTCHA_START_ERROR, CALC_UI as ui } from './calcUi';
import CalculatorLayout from './CalculatorLayout';
import CalculatorProgress from './CalculatorProgress';
import type { PublicQuestion } from '../../../services/calculatorService';
import type { Answers } from '../../../lib/estimation/types';
import { trackCalculatorStep } from '../../../utils/calculatorTracking';

// Etykiety grup (treść UI, Level 1) — fallback na „Szczegóły", gdy grupa spoza mapy.
const GROUP_LABEL: Record<string, string> = {
  projekt: 'Twój projekt',
  platforma: 'Charakter projektu',
  uzytkownicy: 'Użytkownicy',
  integracje: 'Integracje',
  marketing: 'Marketing',
  realizacja: 'Realizacja',
};
const CONTACT_LABEL = 'Gdzie wysłać widełki';

/** Nazwa kroku (nagłówek i pasek postępu). */
export const stepLabel = (step: string): string =>
  step === CONTACT_STEP ? CONTACT_LABEL : (GROUP_LABEL[step] ?? 'Szczegóły');

const HEADING_CLS =
  'text-2xl md:text-[1.75rem] font-extrabold tracking-tight text-dark focus:outline-none';

interface CalculatorFormProps {
  visible: PublicQuestion[];
  answers: Answers;
  setAnswer: (code: string, value: unknown) => void;
  errors: Record<string, string>;
  email: string;
  setEmail: (v: string) => void;
  websiteVerify: string;
  setWebsiteVerify: (v: string) => void;
  submitError: string | null;
  /** MIX-1867: `captcha` = Turnstile nie oddał tokenu (osobny komunikat z „Odśwież stronę”). */
  submitErrorKind?: 'captcha' | 'server' | null;
  submitting: boolean;
  /** Zwraca błędy walidacji (gdy nie przeszła) — wtedy przechodzimy do kroku z pierwszym błędem. */
  onSubmit: () => Promise<Record<string, string> | null> | void;
  /** Pasek widełek na żywo (MIX-1412): stoi TUŻ PRZED przyciskami Wstecz/Dalej, bo na telefonie
   *  jest `sticky` i nie może ich zasłonić (sticky przesuwa się tylko w górę). */
  liveBar?: React.ReactNode;
  /** Podgląd konfiguracji (MIX-1790): POD przyciskami, więc pasek sticky go nie zasłania. */
  configPreview?: React.ReactNode;
  /** Link do konfiguracji (MIX-1791): pod przyciskami Wstecz/Dalej, nad podglądem. */
  configLink?: React.ReactNode;
  /** MIX-1813 (VITE_MM_LEAD_CONFIG): opcjonalny telefon i przycisk „Wyślij i umów rozmowę”. */
  leadConfig?: boolean;
  phone?: string;
  setPhone?: (v: string) => void;
  /** MIX-1867: odświeżenie strony po błędzie zabezpieczenia (w testach atrapa). */
  onReload?: () => void;
  /** Prawa kolumna „Twój projekt” (od lg); brak = jedna karta. */
  aside?: React.ReactNode;
}

const CalculatorForm: React.FC<CalculatorFormProps> = ({
  visible,
  answers,
  setAnswer,
  errors,
  email,
  setEmail,
  websiteVerify,
  setWebsiteVerify,
  submitError,
  submitErrorKind = null,
  submitting,
  onSubmit,
  liveBar,
  configPreview,
  configLink,
  leadConfig = false,
  phone = '',
  setPhone,
  onReload = () => window.location.reload(),
  aside,
}) => {
  // Uporządkowane, unikalne grupy widocznych pytań + krok kontaktowy na końcu.
  const groups = useMemo(() => {
    const seen: string[] = [];
    for (const q of visible) {
      const g = q.group ?? 'projekt';
      if (!seen.includes(g)) seen.push(g);
    }
    return seen;
  }, [visible]);

  const steps = [...groups, CONTACT_STEP];
  const [stepIdx, setStepIdx] = useState(0);
  const idx = Math.min(stepIdx, steps.length - 1);
  const step = steps[idx];
  const isContact = step === CONTACT_STEP;

  const stepQuestions = isContact ? [] : visible.filter((q) => (q.group ?? 'projekt') === step);

  // Po Dalej/Wstecz fokus idzie na nagłówek nowego kroku (klawiatura i czytnik ekranu zaczynają
  // od góry kroku, a nie od przycisku, który właśnie zniknął).
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);

  // GA4 (MIX-1384): jedno zdarzenie calculator_step na faktyczną zmianę kroku, z handlera
  // (nie z efektu), więc pierwszy render i ponowne renderowanie niczego nie wysyłają.
  const goTo = (target: number, direction: 'next' | 'back' | 'error') => {
    const clamped = Math.max(0, Math.min(target, steps.length - 1));
    if (clamped === idx) return;
    setStepIdx(clamped);
    focusHeading.current = direction !== 'error';
    trackCalculatorStep({
      stepNumber: clamped + 1,
      stepCount: steps.length,
      group: steps[clamped] === CONTACT_STEP ? 'contact' : steps[clamped],
      direction,
    });
  };
  const next = () => goTo(idx + 1, 'next');
  const prev = () => goTo(idx - 1, 'back');

  // Fokus na polu z błędem PO renderze kroku, na którym to pole istnieje.
  const pendingFocus = useRef<string | null>(null);
  const errorsRef = useRef<HTMLDivElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    const id = pendingFocus.current;
    if (!id) {
      if (focusHeading.current) {
        focusHeading.current = false;
        headingRef.current?.focus();
      }
      return;
    }
    pendingFocus.current = null;
    const el = document.getElementById(id);
    if (!el) return;
    // Grupa opcji (radiogroup / group) → fokus na zaznaczonej albo pierwszej opcji.
    const target =
      el instanceof HTMLInputElement
        ? el
        : (el.querySelector<HTMLElement>('[aria-checked="true"], [aria-pressed="true"]') ??
          el.querySelector<HTMLElement>('button'));
    // MIX-2842: najpierw podsumowanie błędów na górę widoku (stoi tuż nad pierwszym polem kroku),
    // potem fokus bez drugiego skoku przewijania. Bez podsumowania: zwykły fokus (przewija sam).
    const summary = errorsRef.current;
    if (summary && typeof summary.scrollIntoView === 'function') {
      summary.scrollIntoView({ block: 'start' });
      target?.focus({ preventScroll: true });
    } else {
      target?.focus();
    }
  }, [focusRequest, idx]);

  const handleSubmit = async () => {
    const errs = await onSubmit();
    if (!errs) return;
    const t = firstErrorTarget(steps, visible, errs);
    if (!t) return;
    pendingFocus.current = t.fieldId;
    goTo(t.stepIdx, 'error');
    setFocusRequest((n) => n + 1);
  };

  // Podsumowanie brakujących odpowiedzi — widoczne na każdym kroku, dopóki są błędy
  // (błąd pola gaśnie przy jego zmianie, więc lista jest aktualna).
  const errorLabels = visible.filter((q) => errors[q.code]).map((q) => q.text);
  if (errors.email) errorLabels.push('adres e-mail');

  const captchaFailed = submitError !== null && submitErrorKind === 'captcha';

  const questionsEl = !isContact && (
    <div className="space-y-8">
      <h2 ref={headingRef} tabIndex={-1} className={HEADING_CLS}>
        {stepLabel(step)}
      </h2>
      {stepQuestions.map((q) => (
        <QuestionField
          key={q.code}
          question={q}
          value={answers[q.code]}
          onChange={setAnswer}
          error={errors[q.code]}
        />
      ))}
    </div>
  );

  const contactEl = isContact && (
    <div className="space-y-4">
      <h2 ref={headingRef} tabIndex={-1} className={HEADING_CLS}>
        {CONTACT_LABEL}
      </h2>
      <div className="space-y-3">
        <label htmlFor="calc-email" className={ui.label}>
          Twój e-mail
        </label>
        <input
          id="calc-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? 'calc-email-err calc-email-help' : 'calc-email-help'}
          placeholder="np. jan@firma.pl"
          className={ui.input}
        />
        {errors.email && (
          <p id="calc-email-err" className={ui.error}>
            {errors.email}
          </p>
        )}
        <p id="calc-email-help" className={ui.help}>
          Użyjemy go tylko do kontaktu w sprawie tej wyceny.
        </p>
      </div>

      {leadConfig && setPhone && (
        <div className="space-y-2">
          <label htmlFor="calc-phone" className={ui.label}>
            Telefon (opcjonalnie)
          </label>
          <input
            id="calc-phone"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            maxLength={32}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="np. +48 600 700 800"
            className={ui.input}
          />
        </div>
      )}

      {/* Honeypot — ukryte pole; wypełnia je tylko bot. */}
      <input
        type="text"
        name="website_verify"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={websiteVerify}
        onChange={(e) => setWebsiteVerify(e.target.value)}
        className="absolute left-[-9999px] h-0 w-0 opacity-0"
      />

      {submitError && !captchaFailed && (
        <p role="alert" className={ui.alert}>
          {submitError}
        </p>
      )}
      {captchaFailed && (
        <div
          role="alert"
          data-testid="calc-captcha-error"
          className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${ui.alert}`}
        >
          <span>{CAPTCHA_START_ERROR}</span>
          <button
            type="button"
            onClick={onReload}
            className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-full border border-red-700/40 px-5 font-extrabold text-red-800 hover:border-red-800"
          >
            Odśwież stronę
          </button>
        </div>
      )}
    </div>
  );

  const errorsEl = errorLabels.length > 0 && (
    // scroll-mt-24: stały pasek nawigacji ma 80 px (h-20), komunikat nie może pod nim zniknąć.
    <div ref={errorsRef} role="alert" className={`scroll-mt-24 ${ui.alert}`}>
      Uzupełnij, żeby poznać widełki: {errorLabels.join('; ')}
    </div>
  );

  const buttonsEl = (
    <div className="flex items-center justify-between gap-3 border-t border-gray-100 pt-6">
      <button
        type="button"
        onClick={prev}
        disabled={idx === 0 || submitting}
        className={ui.btnBack}
      >
        <ArrowLeft size={18} aria-hidden="true" />
        Wstecz
      </button>

      {!isContact ? (
        <button type="button" onClick={next} className={ui.btnPrimary}>
          Dalej
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          aria-busy={submitting ? true : undefined}
          className={ui.btnPrimary}
        >
          {submitting && (
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
            />
          )}
          {submitting ? 'Liczę…' : leadConfig ? 'Wyślij i umów rozmowę' : 'Poznaj widełki'}
        </button>
      )}
    </div>
  );

  // MIX-2793 r2 (W11): klauzula na białej karcie = ton jasny (ciemny tekst), nigdy biały na bieli.
  const rodoEl = isContact && <RodoKlauzulaKrotka variant="calculator" tone="light" />;

  return (
    <CalculatorLayout
      submitting={submitting}
      progress={<CalculatorProgress current={idx} labels={steps.map(stepLabel)} />}
      body={
        <>
          {errorsEl}
          {questionsEl}
          {contactEl}
        </>
      }
      liveBar={liveBar}
      buttons={buttonsEl}
      configLink={configLink}
      rodo={rodoEl}
      configPreview={configPreview}
      aside={aside}
    />
  );
};

export default CalculatorForm;
