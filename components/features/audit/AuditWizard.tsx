import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { Zap } from 'lucide-react';
import {
  auditService,
  AuditResult,
  type AuditOgolny,
  type KrokAudytu,
} from '../../../services/auditService';
import AuditInputStep from './AuditInputStep';
import AuditEmailGateStep from './AuditEmailGateStep';
import AuditWynikOgolny from './AuditWynikOgolny';
import AuditStartNaZywo from './AuditStartNaZywo';
import { BLEDY_E4 } from './audytTeksty';
import { komunikatBleduNaZywo } from './audytNaZywo';
import Container from '../../common/Container';
import TurnstileWidget from '../contact/TurnstileWidget';
import type { TurnstileWidgetHandle } from '../../../utils/turnstile';
import { SITE_CONFIG } from '../../../config/site';
import { isAudytNaZywoEnabled, isAudytPlacesEnabled } from '../../../config/flags';
import { pustePolaGdzie, zapytanieGdzie, type PolaGdzie } from './AuditGdzieWGoogle';
import { auditGdzieService, type GdzieWGoogleWynik } from '../../../services/auditGdzieService';
import { reportError } from '../../../utils/errorReporter';
import { trackEvent } from '../../../utils/analytics';
import { trackAuditEvent } from '../../../utils/auditEvents';
import AuditPdfNotice from './AuditPdfNotice';
import {
  auditUrlFromNavState,
  releaseAuditDeepLink,
  takeAuditDeepLinkSource,
} from './deepLinkScrub';
import { createTokenPrefetch, type TokenPrefetch } from './auditTokenPrefetch';
import { AUDIT_TURNSTILE_ACTION } from '../../../lib/audit/turnstileAction';
import {
  readDeepLinkUrl,
  auditErrorMessage,
  deliveryFailureReason,
  PDF_NOT_GENERATED,
  type PdfDelivery,
} from './auditDelivery';

// --- COMPONENTS (Lazy Loaded) ---
const AuditProgress = lazy(() => import('./steps/AuditProgress'));
// MIX-2449 (Z7): E2 za flagą — kroki ze strumienia run_audit, bez animacji na czas.
const AuditPostep = lazy(() => import('./steps/AuditPostep'));
const AuditDashboard = lazy(() => import('./steps/AuditDashboard'));
// MIX-2553 (Z9): E3b audytu na żywo (4 kategorie, nagłówki, 3 poprawki), treści z audytTeksty.ts.
const AuditSzczegoly = lazy(() => import('./AuditSzczegoly'));

// EMAIL_GATE + RESULT: dawny kreator (flaga wył.). OGOLNY (E3a + E4) + SZCZEGOLY (E3b): audyt
// na żywo Z2 za flagą VITE_MM_AUDYT_NA_ZYWO (MIX-2447).
type Step = 'INPUT' | 'SCANNING' | 'EMAIL_GATE' | 'RESULT' | 'OGOLNY' | 'SZCZEGOLY';

/** Komunikat E4 po nieudanym capture-lead (404 = wynik wygasł w KV po 24 h albo nieznany id). */
export function komunikatE4(status: number): string {
  if (status === 404) return BLEDY_E4.wygasl;
  if (status === 400) return BLEDY_E4.zlyEmail;
  // 200 bez szczegółów w odpowiedzi: nic nie zmyślamy, prosimy o ponowienie.
  if (status === PDF_NOT_GENERATED) return BLEDY_E4.bezSzczegolow;
  return deliveryFailureReason(status);
}

const Ladowanie: React.FC = () => (
  <div className="flex flex-col items-center justify-center p-20 bg-white rounded-[3rem] shadow-xl h-[600px]">
    <Zap className="animate-spin text-blue-500 mb-4" size={48} />
    <p className="text-gray-500 font-bold">Generowanie raportu...</p>
  </div>
);

interface AuditWizardInnerProps {
  /** Adres z zajawki (stan nawigacji react-routera); pusty, gdy wejście inne. */
  navAuditUrl: string;
  /** Zdejmuje adres ze stanu wpisu historii (odświeżenie/powrót nie startuje audytu ponownie). */
  consumeNavState: () => void;
  /**
   * MIX-1335: kreator osadzony w innej stronie (/zmien-agencje/). Ten sam przepływ i endpointy,
   * ale nagłówek kroku E1 to H2 (strona ma własny H1), bez `min-h-screen` i bez startu z linku
   * `?url=` ani ze stanu nawigacji (czyszczenie adresu gościa przed GA4 działa tylko na
   * /audyt-360/, MIX-2502).
   */
  osadzony?: boolean;
}

const AuditWizardInner: React.FC<AuditWizardInnerProps> = ({
  navAuditUrl,
  consumeNavState,
  osadzony = false,
}) => {
  const naZywo = isAudytNaZywoEnabled();
  // MIX-2532 (Z13): „Gdzie jesteś w Google” tylko razem z audytem na żywo (E3a i audit_id).
  const places = naZywo && isAudytPlacesEnabled();
  const [polaGdzie, setPolaGdzie] = useState<PolaGdzie>(pustePolaGdzie);
  const [gdzie, setGdzie] = useState<GdzieWGoogleWynik | null>(null);
  // Deep-link `?url=` czytany RAZ (bez podwójnego dekodowania — `%` w adresie wywracał stronę).
  // MIX-2502: zapytanie odłożone przez skrypt w <head>; pasek czyszczony przy odczycie.
  // MIX-2507: kolejność źródeł: świeży pasek > stan nawigacji (zajawka) > schowek. Inicjalizator
  // może biec dwa razy (StrictMode/Suspense); odczyt jest idempotentny (czysty pasek → schowek).
  // MIX-1335: osadzony kreator nie czyta żadnego źródła (pasek zostaje dla /audyt-360/).
  const [deepLinkUrl] = useState(() => {
    if (osadzony) return '';
    const bar = takeAuditDeepLinkSource();
    const fromBar = readDeepLinkUrl(bar.search);
    return (bar.fresh && fromBar) || navAuditUrl || fromBar;
  });
  const deepLinkStartRef = useRef(false);
  const [step, setStep] = useState<Step>(deepLinkUrl ? 'SCANNING' : 'INPUT');
  const [companyName, setCompanyName] = useState('');
  const [url, setUrl] = useState(deepLinkUrl);
  const [email, setEmail] = useState('');
  // MIX-2447: run_audit oddaje tylko wynik ogólny + audit_id; szczegóły (AuditResult) przychodzą
  // dopiero z capture-lead po e-mailu.
  const [result, setResult] = useState<AuditOgolny | null>(null);
  // MIX-2449 (Z7): ukończone kroki pomiaru w kolejności nadejścia ze strumienia (tylko flaga wł.).
  const [kroki, setKroki] = useState<KrokAudytu[]>([]);
  const [szczegoly, setSzczegoly] = useState<AuditResult | null>(null);
  const [telefon, setTelefon] = useState('');
  // P4: zgoda marketingowa domyślnie NIEzaznaczona.
  const [zgoda, setZgoda] = useState(false);
  const [wysylanieE4, setWysylanieE4] = useState(false);
  const [bladE4, setBladE4] = useState<string | null>(null);
  const zgloszonoRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfDelivery, setPdfDelivery] = useState<PdfDelivery>({ state: 'idle' });
  // Niewidoczny Turnstile — serwer wymaga tokenu przed wysłaniem raportu mailem.
  const turnstileRef = useRef<TurnstileWidgetHandle | null>(null);
  // Z4 (MIX-2410): token audytu pobierany w tle przy wpisywaniu adresu; po kliknięciu
  // „Sprawdź” żądanie idzie od razu z gotowym tokenem.
  // Tworzony leniwie w obsłudze zdarzeń (nie w renderze); jeden na montowanie kreatora.
  const tokenPrefetchRef = useRef<TokenPrefetch | null>(null);
  const tokenPrefetch = React.useCallback((): TokenPrefetch => {
    if (!tokenPrefetchRef.current) {
      tokenPrefetchRef.current = createTokenPrefetch(() => {
        const handle = turnstileRef.current;
        return handle ? handle.getToken() : Promise.reject(new Error('TURNSTILE_NOT_READY'));
      });
    }
    return tokenPrefetchRef.current;
  }, []);
  const setUrlAndPrefetch = (value: string) => {
    setUrl(value);
    if (value.trim()) tokenPrefetch().prefetch();
  };

  const startScanning = React.useCallback(
    async (targetUrl: string) => {
      setError(null);
      setKroki([]);
      // Turnstile jest jednorazowy: osobny token na audyt (gotowy z tła albo świeży) i osobny
      // (getToken robi reset) na wysyłkę raportu. Brak tokenu = serwer odmówi (403), UI pokaże błąd.
      const captchaToken = await tokenPrefetch().take();
      if (!captchaToken) console.error('audit turnstile failed: brak tokenu');
      try {
        // Flaga wł.: strumień postępu — każdy ukończony krok trafia na E2 od razu, a wynik
        // ogólny przełącza na E3a bez czekania na animację (MIX-2449).
        const data = naZywo
          ? await auditService.runAudit(targetUrl, companyName, captchaToken, (k) =>
              setKroki((prev) => [...prev, k]),
            )
          : await auditService.runAudit(targetUrl, companyName, captchaToken);
        setResult(data);
        if (naZywo) setStep('OGOLNY');
        // Z13: po audycie (dowód audit_id), tylko gdy podano firmę, miasto i choć jedno hasło.
        const zapytanie = places ? zapytanieGdzie(companyName, polaGdzie) : null;
        if (zapytanie && data.audit_id) {
          setGdzie(null);
          void auditGdzieService
            .gdzieWGoogle({ auditId: data.audit_id, ...zapytanie })
            .then((w) => setGdzie(w));
        }
      } catch (err) {
        console.error(err);
        // Status i komunikat serwera (AuditError): 429 z bramki MIX-1324 niesie własny
        // komunikat limitu, 403 captcha też; 400 = „Sprawdź adres URL”.
        // MIX-2553 (E5): flaga wł. = komunikaty E5 (zły adres i odmowa ochrony ten sam tekst).
        setError(naZywo ? komunikatBleduNaZywo(err) : auditErrorMessage(err));
        setStep('INPUT');
      }
    },
    [companyName, tokenPrefetch, naZywo, places, polaGdzie],
  );

  useEffect(() => {
    releaseAuditDeepLink();
    // MIX-2507: adres ze stanu zdejmujemy z wpisu historii po odczycie.
    if (navAuditUrl) consumeNavState();
    if (deepLinkUrl) {
      // MIX-2502 (U1): start z linku liczony raz (ref chroni przed podwójnym efektem StrictMode).
      if (!deepLinkStartRef.current) {
        deepLinkStartRef.current = true;
        trackAuditEvent('audit_start', { entry: 'deep_link' });
      }
      setTimeout(() => startScanning(deepLinkUrl), 0);
    }
    // Uruchamiamy tylko raz na wejsciu z deep-linka (?url=); startScanning zalezy od companyName
    // (pustego przy deep-linku), wiec swiadomie pomijamy je w zaleznosciach.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // MIX-2499 (Z12): audit_result raz na pokazany wynik ogólny (E3a), tylko przedział wyniku.
  useEffect(() => {
    if (step === 'OGOLNY' && result)
      trackAuditEvent('audit_result', { score: result.client.total_score });
  }, [step, result]);

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url) return;
    trackAuditEvent('audit_start');
    setStep('SCANNING');
    startScanning(url);
  };

  const captchaDoLeada = React.useCallback(async (): Promise<string | undefined> => {
    try {
      return await turnstileRef.current?.getToken();
    } catch (err) {
      console.error('audit turnstile failed:', err);
      return undefined;
    }
  }, []);

  // Dawny kreator (flaga wył.): zapis leada + wysyłka PDF do użytkownika. Działa w tle, ale
  // WYNIK trafia do UI: przy porażce (403 captcha, 429, 5xx, sieć, PDF się nie wygenerował)
  // użytkownik widzi komunikat z ponowieniem, zamiast czekać na maila, który nie przyjdzie.
  // MIX-2447: z audit_id (run_audit bez szczegółów) szczegóły przychodzą z capture-lead; PDF-a
  // nie ma z czego zrobić przed e-mailem, więc to zgłoszenie idzie bez załącznika.
  const sendReport = React.useCallback(
    async (data: AuditOgolny, mail: string, isRetry: boolean) => {
      if (data.audit_id) {
        const res = await auditService.captureLead({
          captchaToken: await captchaDoLeada(),
          email: mail,
          url: data.client.url || url,
          companyName: companyName || undefined,
          score: data.client.total_score ?? undefined,
          auditId: data.audit_id,
        });
        if (res.ok && res.data) {
          setSzczegoly(res.data);
          setPdfDelivery({ state: 'idle' });
          return;
        }
        const status = res.ok ? PDF_NOT_GENERATED : res.status;
        reportError('audit_capture_lead', new Error(`capture-lead failed: ${status}`));
        setPdfDelivery({ state: 'failed', status });
        return;
      }
      const pelny = data as AuditResult;
      let pdf: Blob | undefined;
      try {
        const { generateAuditPdf } = await import('../../../services/auditPdfService');
        pdf = await generateAuditPdf(pelny);
      } catch (err) {
        console.error('audit pdf generation failed:', err);
      }
      const res = await auditService.captureLead({
        captchaToken: await captchaDoLeada(),
        email: mail,
        url: pelny.client.url || url,
        companyName: companyName || undefined,
        score: pelny.client.total_score,
        pdf,
      });
      if (res.ok && pdf) {
        setPdfDelivery({ state: 'sent', afterRetry: isRetry });
        return;
      }
      const status = res.ok ? PDF_NOT_GENERATED : res.status;
      reportError('audit_capture_lead', new Error(`capture-lead failed: ${status}`));
      setPdfDelivery({ state: 'failed', status });
    },
    [companyName, url, captchaDoLeada],
  );

  const handleEmailSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    if (result) {
      // GA4 key event (MIX-1300): zgłoszenie audytu = wysłanie bramki e-mail z wynikiem.
      // Bez e-maila i adresu strony; ponowienie wysyłki PDF nie liczy się drugi raz.
      trackEvent('audit_request', {
        source: window.location.pathname,
        score: result.client.total_score,
      });
      setPdfDelivery({ state: 'sending' });
      void sendReport(result, email, false);
    }
    setStep('RESULT');
  };

  // Z2 (MIX-2447), E4: e-mail (wymagany), telefon (opcjonalny), osobna zgoda (domyślnie brak).
  // Szczegóły (E3b) dopiero z odpowiedzi capture-lead; przy błędzie zostajemy na E3a + E4.
  const handleE4Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !result || wysylanieE4) return;
    if (!result.audit_id) {
      setBladE4(komunikatE4(404));
      return;
    }
    if (!zgloszonoRef.current) {
      zgloszonoRef.current = true;
      trackEvent('audit_request', {
        source: window.location.pathname,
        score: result.client.total_score,
      });
    }
    setWysylanieE4(true);
    setBladE4(null);
    const res = await auditService.captureLead({
      captchaToken: await captchaDoLeada(),
      email,
      url: result.client.url || url,
      companyName: companyName || undefined,
      score: result.client.total_score ?? undefined,
      auditId: result.audit_id,
      phone: telefon,
      marketingConsent: zgoda,
    });
    setWysylanieE4(false);
    if (res.ok && res.data) {
      trackAuditEvent('audit_report_request');
      setSzczegoly(res.data);
      setStep('SZCZEGOLY');
      return;
    }
    const status = res.ok ? PDF_NOT_GENERATED : res.status;
    reportError('audit_capture_lead', new Error(`capture-lead failed: ${status}`));
    setBladE4(komunikatE4(status));
  };

  const retryReport = () => {
    if (!result) return;
    setPdfDelivery((d) => (d.state === 'failed' ? { ...d, retrying: true } : d));
    void sendReport(result, email, true);
  };

  // Tylko dawny kreator (flaga wył.): animacja AuditProgress kończy się bramką e-mail.
  const handleAnimationComplete = () => {
    if (result) setStep('EMAIL_GATE');
  };

  const reset = () => {
    setStep('INPUT');
    setResult(null);
    setKroki([]);
    setGdzie(null);
    setSzczegoly(null);
    setBladE4(null);
    setZgoda(false);
    zgloszonoRef.current = false;
    setPdfDelivery({ state: 'idle' });
  };

  // Dawny kreator: pełny wynik od razu (stary kształt bez audit_id) albo dopiero z capture-lead.
  const pelnyWynik: AuditResult | null =
    szczegoly ?? (result && !result.audit_id ? (result as AuditResult) : null);

  // Turnstile (api.js ~85 kB) dopiero przy pierwszej interakcji z kreatorem, nie przy
  // wejściu na stronę; wysyłka leada i tak poczeka na skrypt (getToken w trybie defer).
  const prepareCaptcha = () => turnstileRef.current?.prepare?.();

  return (
    <div
      className={`${osadzony ? '' : 'min-h-screen '}bg-gray-50 flex flex-col relative overflow-hidden`}
      onFocusCapture={prepareCaptcha}
      onPointerDownCapture={prepareCaptcha}
    >
      <TurnstileWidget
        ref={turnstileRef}
        siteKey={SITE_CONFIG.contact.turnstileSiteKey}
        action={AUDIT_TURNSTILE_ACTION}
        defer
      />
      <div className="absolute top-0 left-0 w-full h-[500px] bg-dark skew-y-3 origin-top-left z-0"></div>
      <Container className="relative z-10 py-12 flex-1 flex flex-col justify-center">
        {(step === 'RESULT' || step === 'OGOLNY' || step === 'SZCZEGOLY') && result?.notice && (
          <div
            role="status"
            className="max-w-3xl w-full mx-auto mb-6 rounded-2xl border-2 border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-slate-900"
          >
            {result.notice}
          </div>
        )}
        {step === 'RESULT' && result && (
          <AuditPdfNotice delivery={pdfDelivery} email={email} onRetry={retryReport} />
        )}
        <AnimatePresence mode="wait">
          {/* MIX-2553 (Z9): E1 + E5 audytu na żywo; flaga wył. = dawny formularz. */}
          {step === 'INPUT' && naZywo && (
            <AuditStartNaZywo
              url={url}
              setUrl={setUrlAndPrefetch}
              companyName={companyName}
              setCompanyName={setCompanyName}
              onSubmit={handleUrlSubmit}
              error={error}
              gdzie={places ? { pola: polaGdzie, setPola: setPolaGdzie } : undefined}
              poziomNaglowka={osadzony ? 'h2' : 'h1'}
            />
          )}

          {step === 'INPUT' && !naZywo && (
            <AuditInputStep
              url={url}
              setUrl={setUrlAndPrefetch}
              companyName={companyName}
              setCompanyName={setCompanyName}
              onSubmit={handleUrlSubmit}
              error={error}
              poziomNaglowka={osadzony ? 'h2' : 'h1'}
            />
          )}

          {step === 'SCANNING' && naZywo && (
            <Suspense fallback={null}>
              <AuditPostep targetUrl={url} kroki={kroki} />
            </Suspense>
          )}

          {step === 'SCANNING' && !naZywo && (
            <AuditProgress
              targetUrl={url}
              onComplete={handleAnimationComplete}
              isDataReady={!!result}
            />
          )}

          {step === 'EMAIL_GATE' && (
            <AuditEmailGateStep email={email} setEmail={setEmail} onSubmit={handleEmailSubmit} />
          )}

          {step === 'OGOLNY' && result && (
            <AuditWynikOgolny
              ogolny={result}
              email={email}
              setEmail={setEmail}
              telefon={telefon}
              setTelefon={setTelefon}
              zgoda={zgoda}
              setZgoda={setZgoda}
              onSubmit={handleE4Submit}
              wysylanie={wysylanieE4}
              blad={bladE4}
              gdzie={places ? gdzie : null}
            />
          )}

          {step === 'SZCZEGOLY' && szczegoly && (
            <Suspense fallback={null}>
              <AuditSzczegoly data={szczegoly} email={email} onReset={reset} />
            </Suspense>
          )}

          {step === 'RESULT' && result && (
            <Suspense fallback={<Ladowanie />}>
              {pelnyWynik ? (
                <AuditDashboard data={pelnyWynik} onReset={reset} />
              ) : pdfDelivery.state === 'failed' ? null : (
                <Ladowanie />
              )}
            </Suspense>
          )}
        </AnimatePresence>
      </Container>
    </div>
  );
};

/** Wejście z routerem: adres z zajawki jest w stanie nawigacji (nie w adresie strony). */
const AuditWizardWithRouter: React.FC<{ osadzony: boolean }> = ({ osadzony }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const consumeNavState = React.useCallback(() => {
    // Bieżący (już wyczyszczony) adres z paska, nie location routera (mógłby jeszcze mieć ?url=).
    const { pathname, search, hash } = window.location;
    navigate(pathname + search + hash, { replace: true, state: null });
  }, [navigate]);
  return (
    <AuditWizardInner
      navAuditUrl={auditUrlFromNavState(location.state)}
      consumeNavState={consumeNavState}
      osadzony={osadzony}
    />
  );
};

const noop = () => undefined;

/** Kreator działa też bez routera (testy, osadzenie): wtedy brak stanu nawigacji. */
interface AuditWizardProps {
  /** MIX-1335: kreator osadzony w innej stronie (/zmien-agencje/), opis w AuditWizardInnerProps. */
  osadzony?: boolean;
}

const AuditWizard: React.FC<AuditWizardProps> = ({ osadzony = false }) =>
  useInRouterContext() ? (
    <AuditWizardWithRouter osadzony={osadzony} />
  ) : (
    <AuditWizardInner navAuditUrl="" consumeNavState={noop} osadzony={osadzony} />
  );

export default AuditWizard;
