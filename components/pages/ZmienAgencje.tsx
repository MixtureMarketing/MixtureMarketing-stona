import React, { useRef } from 'react';
import { CheckCircle2, MessageCircle } from 'lucide-react';
import { useModal } from '../../context/ModalContext';
import Seo from '../common/Seo';
import StandardHero from '../common/StandardHero';
import BaseCta from '../common/BaseCta';
import Container from '../common/Container';
import FaqSection from '../sections/FaqSection';
import AuditWizard from '../features/audit/AuditWizard';
import {
  ZMIEN_AGENCJE_CONTENT as CONTENT,
  ZMIEN_AGENCJE_PATH,
} from '../../data/content/pages/zmien-agencje';

/**
 * Strona „Zmień agencję” (MIX-1335). UKRYTA do testu Jakuba: `noindex`, trasa tylko w
 * `prerenderOnlyRoutes` (poza sitemapą i llms.txt), bez linku w menu i stopce.
 * Audyt: ten sam kreator i ten sam endpoint co /audyt-360/ (MIX-1315), w trybie `osadzony`
 * (nagłówek H2 zamiast H1, bez startu z linku `?url=`). Bez drugiej implementacji audytu.
 * Publikacja: zdjąć `noindex`, przenieść trasę do `routes` (decyzja Jakuba po akceptacji treści).
 */
const ZmienAgencje: React.FC = () => {
  const { openModal } = useModal();
  const audytRef = useRef<HTMLElement>(null);

  const openRozmowa = () => openModal('consultation');
  const doAudytu = () => {
    const sekcja = audytRef.current;
    if (!sekcja) return;
    sekcja.scrollIntoView({ behavior: 'smooth', block: 'start' });
    sekcja.querySelector<HTMLInputElement>('input[type="url"]')?.focus({ preventScroll: true });
  };

  return (
    <div className="bg-white animate-fade-in font-sans selection:bg-primary/30">
      <Seo
        title={CONTENT.seo.title}
        description={CONTENT.seo.description}
        canonical={ZMIEN_AGENCJE_PATH}
        noindex
        breadcrumbs={[
          { name: 'Strona Główna', item: '/' },
          { name: 'Zmiana agencji', item: ZMIEN_AGENCJE_PATH },
        ]}
      />
      {/* FAQPage JSON-LD emituje wyłącznie FaqSection (StandardFaq); `faq=` w <Seo> zdublowałoby blok. */}

      <StandardHero
        title={CONTENT.hero.title}
        description={CONTENT.hero.description}
        ctaPrimaryText={CONTENT.hero.ctaAudit}
        ctaPrimaryOnClick={doAudytu}
        ctaSecondaryText={CONTENT.hero.ctaRozmowa}
        ctaSecondaryOnClick={openRozmowa}
        ctaSecondaryIcon={MessageCircle}
      />

      <section
        ref={audytRef}
        id="pomiar"
        className="relative scroll-mt-20 bg-gray-50"
        aria-labelledby="za-pomiar"
      >
        <Container className="pt-16 md:pt-20">
          <div className="max-w-3xl">
            <h2
              id="za-pomiar"
              className="text-3xl font-extrabold tracking-tight text-balance text-dark md:text-4xl"
            >
              {CONTENT.audyt.title}
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-gray-700">
              {CONTENT.audyt.description}
            </p>
          </div>
        </Container>
        <AuditWizard osadzony />
      </section>

      <section className="relative bg-white py-20 md:py-28" aria-labelledby="za-kroki">
        <Container>
          <div className="max-w-3xl">
            <h2
              id="za-kroki"
              className="text-3xl font-extrabold tracking-tight text-balance text-dark md:text-4xl"
            >
              {CONTENT.kroki.title}
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-gray-700">
              {CONTENT.kroki.description}
            </p>
          </div>
          <ol className="mt-12 divide-y divide-gray-100 rounded-3xl border border-gray-200 bg-white shadow-sm">
            {CONTENT.kroki.items.map((krok, i) => (
              <li key={krok.title} className="flex gap-6 px-6 py-8 md:gap-10 md:px-10">
                <span
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-3xl leading-none font-extrabold tracking-tight text-accent-dark tabular-nums md:text-4xl"
                >
                  {i + 1}
                </span>
                <div>
                  <h3 className="text-lg font-extrabold tracking-tight text-balance text-dark md:text-xl">
                    {krok.title}
                  </h3>
                  <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-gray-700">
                    {krok.desc}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <section className="relative bg-light-gray py-20 md:py-28" aria-labelledby="za-twoje">
        <Container>
          <h2
            id="za-twoje"
            className="max-w-3xl text-3xl font-extrabold tracking-tight text-balance text-dark md:text-4xl"
          >
            {CONTENT.twojeStrony.title}
          </h2>
          <ul className="mt-10 max-w-3xl space-y-5">
            {CONTENT.twojeStrony.items.map((tekst) => (
              <li key={tekst} className="flex items-start gap-4">
                <CheckCircle2
                  size={22}
                  className="mt-0.5 shrink-0 text-secondary"
                  aria-hidden="true"
                />
                <p className="text-[16px] leading-relaxed text-gray-700">{tekst}</p>
              </li>
            ))}
          </ul>
        </Container>
      </section>

      <FaqSection title="Najczęstsze pytania" items={CONTENT.faqs} bgClassName="bg-white" />

      <BaseCta
        title={CONTENT.cta.title}
        description={CONTENT.cta.description}
        buttonText={CONTENT.cta.button}
        icon={MessageCircle}
        onClick={openRozmowa}
        variant="dark"
      />
    </div>
  );
};

export default ZmienAgencje;
