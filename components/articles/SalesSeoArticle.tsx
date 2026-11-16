import React from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import ArticleShell from './ArticleShell';
import AnimateOnScroll from '../common/AnimateOnScroll';
import SectionHeader from '../common/SectionHeader';
import StandardFaq from '../common/StandardFaq';
import BaseCta from '../common/BaseCta';
import type {
  SalesArticleContent,
  SalesArticleSection,
} from '../../data/content/articles/sales-seo';

/** Kotwica sekcji FAQ w spisie treści. */
export const FAQ_ANCHOR = 'faq';

/** Spis treści: odnośniki do kotwic sekcji i FAQ (MIX-1856). */
export const SalesArticleToc = ({ content }: { content: SalesArticleContent }) => (
  <nav
    aria-label="Spis treści"
    className="not-prose my-12 rounded-2xl border border-gray-100 bg-gray-50 p-6"
  >
    <p className="m-0 mb-3 text-sm font-bold uppercase tracking-wider text-gray-600">Spis treści</p>
    <ol className="m-0 list-decimal space-y-1.5 pl-5 text-gray-700">
      {content.sections.map((s) => (
        <li key={s.id}>
          <a href={`#${s.id}`} className="text-accent-dark hover:underline">
            {s.title}
          </a>
        </li>
      ))}
      <li>
        <a href={`#${FAQ_ANCHOR}`} className="text-accent-dark hover:underline">
          {content.faq.title}
        </a>
      </li>
    </ol>
  </nav>
);

/** Sekcja tekstowa z kotwicą (nagłówek H2, akapity z zaufanym inline HTML z data/content, punkty). */
const Section = ({ section }: { section: SalesArticleSection }) => (
  <section id={section.id} className="my-16 scroll-mt-28">
    <SectionHeader title={section.title} level="h2" align="left" />
    {section.paragraphs.map((p) => (
      <p key={p} dangerouslySetInnerHTML={{ __html: p }} />
    ))}
    {section.bullets && (
      <ul>
        {section.bullets.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
    )}
  </section>
);

interface SalesSeoArticleProps {
  content: SalesArticleContent;
  icon: LucideIcon;
  accentColor: string;
}

/**
 * Wspólny układ dwóch artykułów sprzedażowych o SEO (MIX-1856), na ArticleShell jak
 * IleKosztujeStronaRzeszowArticle: autor i daty (byline + Article JSON-LD z ArticleShell), wstęp,
 * spis treści, sekcje z kotwicami, FAQ (FAQPage JSON-LD emituje wyłącznie StandardFaq),
 * odnośniki „Zobacz także” i CTA. Tylko przy VITE_MM_ARTYKULY_SPRZEDAZ=1 (trasy w config/routes.tsx).
 */
const SalesSeoArticle: React.FC<SalesSeoArticleProps> = ({ content, icon, accentColor }) => (
  <ArticleShell
    id={content.id}
    title={content.header.title}
    seoTitle={content.header.seoTitle}
    description={content.header.subtitle}
    category="marketing"
    categoryLabel={content.categoryLabel}
    image="/assets/images/sygnet.png"
    icon={icon}
    accentColor={accentColor}
    slug={content.slug}
    publishedDate={content.published}
    updatedDate={content.updated}
  >
    <AnimateOnScroll>
      <p className="lead text-xl md:text-2xl text-secondary mb-8 font-medium leading-relaxed border-l-4 border-primary pl-6 py-3 bg-blue-50/30 rounded-r-xl not-prose">
        {content.lead.highlight}
      </p>
      <p>{content.lead.text}</p>
    </AnimateOnScroll>

    <SalesArticleToc content={content} />

    {content.sections.map((s) => (
      <Section key={s.id} section={s} />
    ))}

    <section id={FAQ_ANCHOR} className="my-16 scroll-mt-28">
      <SectionHeader title={content.faq.title} level="h2" align="left" />
      <div className="not-prose">
        <StandardFaq items={content.faq.items} title="" />
      </div>
    </section>

    <nav aria-label="Zobacz także" className="my-16 not-prose">
      <ul className="flex flex-wrap gap-4">
        {content.links.map((l) => (
          <li key={l.to}>
            <Link
              to={l.to}
              className="inline-block rounded-full border border-gray-200 px-5 py-2 font-semibold text-dark hover:border-primary hover:text-secondary transition-colors"
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>

    <BaseCta
      icon={icon}
      title={content.cta.title}
      description={content.cta.description}
      buttonText={content.cta.primary.label}
      buttonLink={content.cta.primary.to}
      secondaryButtonText={content.cta.secondary.label}
      secondaryButtonLink={content.cta.secondary.to}
    />
  </ArticleShell>
);

export default SalesSeoArticle;
