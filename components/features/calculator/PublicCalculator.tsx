// Orkiestrator publicznego kalkulatora — spina hook (stan/fetch/submit) z widgetem Turnstile
// (invisible-execute, reużyty z fixa lead-capture) i renderem stanów: loading / błąd ładowania /
// formularz / wynik. Zero logiki liczenia po stronie UI (silnik żyje na serwerze).
import React, { useEffect, useRef, useState } from 'react';
import { useHideCookieOver, FORM_CONTROLS } from './useHideCookieOver';
import { usePublicCalculator } from '../../../hooks/usePublicCalculator';
import { useLivePriceRange } from '../../../hooks/useLivePriceRange';
import TurnstileWidget from '../contact/TurnstileWidget';
import type { TurnstileWidgetHandle } from '../../../utils/turnstile';
import { SITE_CONFIG } from '../../../config/site';
import { PUBLIC_QUOTE_TURNSTILE_ACTION } from '../../../lib/estimation/turnstileAction';
import CalculatorForm from './CalculatorForm';
import LivePriceBar from './LivePriceBar';
import { pickAnswers } from './formLogic';
import ConfigPreview from './ConfigPreview';
import {
  isBookingEmbedEnabled,
  isConfigLinkEnabled,
  isConfigPreviewEnabled,
  isLeadConfigEnabled,
  isLivePriceBarEnabled,
  isNewClientTimelineEnabled,
  isResultContactEnabled,
} from './livePrice';
import NewClientTimeline from './NewClientTimeline';
import { buildHandoff, withP4Texts } from './calculatorHandoff';
import ConfigLinkButtons from './ConfigLinkButtons';
import { buildConfigLinkUrl, encodeConfigLink, readConfigLink } from './configLink';
import CalculatorResult from './CalculatorResult';
import { useResultMemory } from './resultMemory';
import BookingEmbed from './BookingEmbed';
import { CalculatorLoading, CalculatorLoadError } from './CalculatorStates';
import { CALC_SHELL, calcGrid, isProjectAsideEnabled } from './calcUi';
import { ProjectAside } from './CalculatorParts';

const PublicCalculator: React.FC = () => {
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  // MIX-4092: powrót Wstecz (np. ze strony kontaktu) na ten sam wpis historii odtwarza wynik.
  // „Policz jeszcze raz” (faza `ready`) kasuje zapamiętany wynik.
  const { restored, remember } = useResultMemory();
  const c = usePublicCalculator(turnstileRef, restored);
  useEffect(() => {
    if (c.phase === 'done' && c.result) {
      const { questions, answers, email, phone, result } = c;
      remember({ questions, answers, email, phone, result });
    } else if (c.phase === 'ready') remember(null);
  });
  // Turnstile (api.js ~85 kB) dopiero przy pierwszej interakcji z kalkulatorem, nie przy
  // wejściu na stronę; submit i tak poczeka na skrypt (getToken w trybie defer).
  // MIX-1466: ta sama pierwsza interakcja zamawia z góry token Turnstile dla podglądu ceny (warm),
  // żeby pierwsza zmiana odpowiedzi nie czekała na Turnstile (~1,5 s na Preview).
  const [touched, setTouched] = useState(false);
  const prepareCaptcha = () => {
    turnstileRef.current?.prepare?.();
    setTouched(true);
  };
  // MIX-2832: jeden wygląd (układ A, jasna karta). Prawa kolumna „Twój projekt” tylko, gdy podgląd
  // ceny liczy (calcUi.isProjectAsideEnabled); stany ładowania i błędu w tej samej siatce i karcie
  // co krok pytań (bez skoku układu po załadowaniu pytań).
  const withAside = isProjectAsideEnabled();
  const card = (node: React.ReactNode) => (
    <div data-calc-layout="a" className={calcGrid(withAside)}>
      <div className={CALC_SHELL}>{node}</div>
    </div>
  );

  // Pasek widełek na żywo (MIX-1385): za przełącznikiem, domyślnie wyłączony; tylko w trakcie
  // wypełniania (na ekranie wyniku widełki pokazuje CalculatorResult).
  const filling = c.phase === 'ready' || c.phase === 'submitting';
  const liveEnabled = isLivePriceBarEnabled() && filling;
  // Podgląd konfiguracji (MIX-1790): osobny przełącznik; lista „Twój zakres" przychodzi w tej
  // samej odpowiedzi podglądu, więc zapytania idą, gdy włączony jest którykolwiek z dwóch.
  const configEnabled = isConfigPreviewEnabled() && filling;
  const live = useLivePriceRange({
    enabled: liveEnabled || configEnabled,
    answers: pickAnswers(c.questions, c.answers),
    // Token po kolei z wysyłką; w trakcie wysyłki odmowa (wyścig Turnstile, MIX-1412).
    getCaptchaToken: c.getPreviewToken,
    warm: touched,
  });

  // Link do konfiguracji (MIX-1791): za przełącznikiem VITE_MM_CONFIG_LINK. Wyłączony = parametr
  // `k` nie jest czytany i nie ma przycisków. Odczyt raz, po załadowaniu pytań; odpowiedzi idą
  // przez setAnswer, więc pasek ceny i podgląd zachowują się jak po ręcznych odpowiedziach.
  const linkOn = isConfigLinkEnabled();
  // Po odtworzonym wyniku odpowiedzi są już w stanie; `?k=` nie może ich nadpisać.
  const linkRead = useRef(restored !== null);
  const { phase, questions, setAnswer } = c;
  useEffect(() => {
    if (!linkOn || linkRead.current || phase !== 'ready') return;
    linkRead.current = true;
    const r = readConfigLink(window.location.search, questions);
    if (!r.ok) return;
    for (const [code, value] of Object.entries(r.answers)) setAnswer(code, value);
  }, [linkOn, phase, questions, setAnswer]);
  const linkK = linkOn && filling ? encodeConfigLink(c.questions, c.answers) : null;

  // Ekran wyniku z przejściem do kontaktu (MIX-1815): za przełącznikiem VITE_MM_RESULT_CONTACT.
  // Włączony = pytania z tekstami P4 i „Umów rozmowę” niesie konfigurację (stan historii, nie
  // adres) do /contact/; link ?k= tylko, gdy włączony jest też link do konfiguracji (Z7).
  const resultOn = isResultContactEnabled();
  const shownQuestions = resultOn ? withP4Texts(c.questions) : c.questions;
  // Z11 r2: przycisk ciasteczek nie zasłania opcji, pól ani przycisków kroków (390 px).
  // Otoczka z formRef jest tylko przy włączonym przełączniku (niżej), więc bez niego hak nic nie
  // mierzy; `filling` ponawia pomiar, gdy formularz pojawia się po załadowaniu pytań.
  const formRef = useRef<HTMLDivElement>(null);
  useHideCookieOver(formRef, filling, 'formCookie', FORM_CONTROLS);
  const handoff = (() => {
    if (!resultOn || c.phase !== 'done' || !c.result) return null;
    const k = linkOn ? encodeConfigLink(c.questions, c.answers) : null;
    const link = k ? buildConfigLinkUrl(window.location.href, k) : null;
    return buildHandoff(shownQuestions, c.answers, c.result.priceRange, c.email, link);
  })();

  const form = filling ? (
    <CalculatorForm
      visible={resultOn ? withP4Texts(c.visible) : c.visible}
      answers={c.answers}
      setAnswer={c.setAnswer}
      errors={c.errors}
      email={c.email}
      setEmail={c.setEmail}
      websiteVerify={c.websiteVerify}
      setWebsiteVerify={c.setWebsiteVerify}
      submitError={c.submitError}
      submitErrorKind={c.submitErrorKind}
      submitting={c.phase === 'submitting'}
      onSubmit={c.submit}
      leadConfig={isLeadConfigEnabled()}
      phone={c.phone}
      setPhone={c.setPhone}
      // Pasek ceny tylko poniżej lg (od lg cenę pokazuje prawa kolumna).
      liveBar={liveEnabled ? <LivePriceBar state={live} /> : null}
      aside={withAside ? <ProjectAside state={live} /> : null}
      configPreview={
        configEnabled ? <ConfigPreview goal={c.answers.project_goal} scope={live.scope} /> : null
      }
      configLink={
        linkK ? <ConfigLinkButtons link={buildConfigLinkUrl(window.location.href, linkK)} /> : null
      }
    />
  ) : null;

  return (
    // MIX-2832: data-calc-ui="light" (był "new" dla granatowego wyglądu); sondy szukają samego
    // atrybutu [data-calc-ui], karty i siatka są niżej (CalculatorLayout, CalculatorResult).
    <div data-calc-ui="light" onFocusCapture={prepareCaptcha} onPointerDownCapture={prepareCaptcha}>
      <TurnstileWidget
        ref={turnstileRef}
        siteKey={SITE_CONFIG.contact.turnstileSiteKey}
        action={PUBLIC_QUOTE_TURNSTILE_ACTION}
        defer
      />

      {c.phase === 'loading' && card(<CalculatorLoading />)}

      {c.phase === 'loadError' &&
        card(<CalculatorLoadError onRetry={() => window.location.reload()} />)}

      {c.phase === 'done' && c.result && (
        <CalculatorResult
          priceRange={c.result.priceRange}
          onReset={c.reset}
          timeline={isNewClientTimelineEnabled() ? <NewClientTimeline /> : null}
          // MIX-1814 (Z9): ramka harmonogramu dopiero na ekranie wyniku (po zapisie leada).
          booking={
            isBookingEmbedEnabled() ? (onStatus) => <BookingEmbed onStatus={onStatus} /> : null
          }
          handoff={handoff}
        />
      )}

      {/* Z11 r2: otoczka do pomiaru tylko przy włączonym przełączniku (bez niej DOM jak dziś). */}
      {form &&
        (resultOn ? (
          <div ref={formRef} data-testid="calc-form-box">
            {form}
          </div>
        ) : (
          form
        ))}
    </div>
  );
};

export default PublicCalculator;
