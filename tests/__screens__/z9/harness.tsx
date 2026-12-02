// MIX-2553 (Z9, K3): strona do zrzutów 390 px i 1440 px ekranów audytu na żywo z fikstur
// (bez PSI, bez sieci). Ekran z `?ekran=E1|E5|E2|E3a|E3b`; używa scripts/zrzuty-z9.mjs.
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../../../index.css';
import Container from '../../../components/common/Container';
import AuditStartNaZywo from '../../../components/features/audit/AuditStartNaZywo';
import AuditPostep from '../../../components/features/audit/steps/AuditPostep';
import AuditWynikOgolny from '../../../components/features/audit/AuditWynikOgolny';
import AuditSzczegoly from '../../../components/features/audit/AuditSzczegoly';
import { E5 } from '../../../components/features/audit/audytTeksty';
import type { AuditResult } from '../../../services/auditService';

const nic = () => undefined;
const stop = (e: React.FormEvent) => e.preventDefault();

const SZCZEGOLY = {
  client: {
    url: 'https://sklep-rowerowy.pl/',
    total_score: 72,
    metrics: {
      lcp_value: 3.1,
      speed_score: 41,
      scores: { performance: 41, accessibility: 88, seo: 92, best_practices: 70 },
      opportunities: [
        { id: 'uses-optimized-images', title: 'x', savings: 2100 },
        { id: 'render-blocking-resources', title: 'x', savings: 900 },
      ],
    },
    // A11: tytuł z kodem HTML ma się pokazać dosłownie.
    seo: { title: 'Rowery <img src=x onerror=alert(1)> Rzeszów', h1: null, description: null },
    security_headers: {
      hsts: 'ok',
      csp: 'brak',
      x_content_type_options: 'ok',
      referrer_policy: 'zly',
      permissions_policy: 'brak',
      ochrona_ramek: 'ok',
      przekierowanie_https: 'nie_zmierzono',
    },
  },
} as unknown as AuditResult;

function Ekran({ ekran }: { ekran: string }) {
  switch (ekran) {
    case 'E5':
      return (
        <AuditStartNaZywo
          url="https://sklep-rowerowy.pl"
          setUrl={nic}
          companyName=""
          setCompanyName={nic}
          onSubmit={stop}
          error={E5.limit}
        />
      );
    case 'E2':
      return (
        <AuditPostep
          targetUrl="https://sklep-rowerowy.pl"
          kroki={[
            { step: 'pre_psi', status: 'ok', elapsed_ms: 700 },
            { step: 'html', status: 'ok', elapsed_ms: 1900 },
            { step: 'maps', status: 'skipped', elapsed_ms: 2100 },
          ]}
        />
      );
    case 'E3a':
      return (
        <AuditWynikOgolny
          ogolny={{
            client: { url: 'https://sklep-rowerowy.pl/', total_score: 72 },
            audit_id: 'ab'.repeat(32),
          }}
          email=""
          setEmail={nic}
          telefon=""
          setTelefon={nic}
          zgoda={false}
          setZgoda={nic}
          onSubmit={stop}
          wysylanie={false}
          blad={null}
        />
      );
    case 'E3b':
      return <AuditSzczegoly data={SZCZEGOLY} email="jan@example.com" onReset={nic} />;
    default:
      return (
        <AuditStartNaZywo
          url=""
          setUrl={nic}
          companyName=""
          setCompanyName={nic}
          onSubmit={stop}
          error={null}
        />
      );
  }
}

const ekran = new URLSearchParams(window.location.search).get('ekran') ?? 'E1';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  // Tło jak w AuditWizard (szare + ciemny skos), żeby zrzut pokazywał prawdziwy kontekst.
  <main className="min-h-screen bg-gray-50 flex flex-col relative overflow-hidden">
    <div className="absolute top-0 left-0 w-full h-[500px] bg-dark skew-y-3 origin-top-left z-0"></div>
    <Container className="relative z-10 py-12 flex-1 flex flex-col justify-center">
      <div data-ekran={ekran}>
        <Ekran ekran={ekran} />
      </div>
    </Container>
  </main>,
);
