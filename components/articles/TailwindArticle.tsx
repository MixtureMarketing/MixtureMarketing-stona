/* eslint-disable @typescript-eslint/no-unused-vars */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Palette,
  Zap,
  Terminal,
  ChevronDown,
  CheckCircle2,
  Rocket,
  Info,
  Layers,
  Code2,
  Layout,
  Smartphone,
  ShieldCheck,
  Star,
  ArrowRight,
} from 'lucide-react';

import AnimateOnScroll from '../common/AnimateOnScroll';
import ScrollRegion from '../common/ScrollRegion';
import SectionHeader from '../common/SectionHeader';
import Button from '../common/Button';
import { LEGACY_ARTICLES as ARTICLES } from '../../services/cms/legacyArticles';
import { TAILWIND_ARTICLE_CONTENT as CONTENT } from '../../data/content/articles/tailwind';
import ArticleUseCases from './shared/ArticleUseCases';
import ArticleContextBox from './shared/ArticleContextBox';
import ArticleShell from './ArticleShell';
import BaseCta from '../common/BaseCta';
import {
  TailwindButtonBuilder,
  LegoVsPlaymobil,
  BootstrapVsTailwindPreview,
} from './visuals/TailwindVisuals';
import { joinTitleLines } from '../../utils/seo/title';

const TailwindArticle = () => {
  const articleData = ARTICLES.find((a) => a.id === 'tailwind-css-przyszlosc-ui');
  const [scrollProgress, setScrollProgress] = useState(0);

  return (
    <ArticleShell
      id="tailwind-css-przyszlosc-ui"
      title={joinTitleLines(CONTENT.header.title.line1, CONTENT.header.title.line2)}
      description={CONTENT.header.subtitle}
      category="tech"
      categoryLabel={CONTENT.header.badge}
      image={articleData?.image || '/assets/images/tailwind-css.png'}
      icon={Palette}
      accentColor="#06B6D4"
      heroVisual={<TailwindButtonBuilder />}
      slug="/baza-wiedzy/tailwind-css-utility-first-przyszlosc-projektowania"
    >
      <ArticleContextBox
        icon={Layout}
        text="Ten artykuł jest częścią serii <strong>Frontend Architecture</strong>."
      >
        <div className="text-sm text-accent-dark font-bold mt-1 flex flex-wrap items-center gap-1">
          Zobacz pełne porównanie:
          <Link
            to="/baza-wiedzy/react-js-najbezpieczniejsza-technologia-dla-biznesu/"
            className="hover:text-secondary underline"
          >
            React
          </Link>{' '}
          vs
          <Link
            to="/baza-wiedzy/nextjs-zloty-standard-aplikacji-webowych/"
            className="hover:text-secondary underline"
          >
            Next.js
          </Link>{' '}
          vs
          <Link
            to="/baza-wiedzy/frontend-bez-tajemnic-kompendium-cto/"
            className="hover:text-secondary underline"
          >
            Vue
          </Link>
          <ArrowRight size={14} />
        </div>
      </ArticleContextBox>

      <AnimateOnScroll>
        <p
          className="lead text-2xl text-secondary mb-12 font-medium leading-relaxed border-l-4 border-primary pl-6 py-2 bg-blue-50/30 rounded-r-xl"
          dangerouslySetInnerHTML={{ __html: CONTENT.lead.highlight }}
        />
        <p dangerouslySetInnerHTML={{ __html: CONTENT.lead.text }} />
      </AnimateOnScroll>

      {/* WHAT IS TAILWIND */}
      <div className="my-24">
        <SectionHeader
          title={CONTENT.whatIs.title}
          subtitle={CONTENT.whatIs.subtitle}
          align="left"
        />
        <p dangerouslySetInnerHTML={{ __html: CONTENT.whatIs.text }} />

        <div className="not-prose">
          <LegoVsPlaymobil />
        </div>
      </div>

      {/* PREVIEW COMPARISON */}
      <div className="my-24">
        <SectionHeader
          title={CONTENT.preview.title}
          subtitle={CONTENT.preview.subtitle}
          align="left"
        />
        <p>{CONTENT.preview.text}</p>

        <div className="not-prose">
          <BootstrapVsTailwindPreview />
        </div>
      </div>

      {/* 4 REASONS SECTION */}
      <div className="my-24">
        <SectionHeader
          title={CONTENT.reasons.title}
          subtitle={CONTENT.reasons.subtitle}
          align="left"
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mt-12 not-prose">
          {CONTENT.reasons.items.map((reason, i) => (
            <div
              key={i}
              className="bg-white p-8 rounded-3xl border border-gray-100 shadow-sm hover:shadow-lg transition-all group"
            >
              <div className="w-12 h-12 bg-gray-50 rounded-xl flex items-center justify-center mb-6 group-hover:scale-110 transition-transform">
                {i === 0 ? (
                  <Palette className="text-pink-500" />
                ) : i === 1 ? (
                  <Zap className="text-amber-500" />
                ) : i === 2 ? (
                  <Rocket className="text-emerald-500" />
                ) : (
                  <Smartphone className="text-blue-500" />
                )}
              </div>
              <h3 className="text-xl font-bold text-dark mb-3">{reason.title}</h3>
              <p className="text-sm text-gray-600 leading-relaxed m-0">{reason.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* COMPARISON TABLE */}
      <div className="my-24">
        <SectionHeader
          title={CONTENT.comparison.title}
          subtitle={CONTENT.comparison.subtitle}
          align="left"
        />
        <ScrollRegion
          label={`Tabela porównawcza: ${CONTENT.comparison.title}`}
          className="overflow-x-auto rounded-2xl border border-gray-200 shadow-lg mt-8 not-prose"
        >
          <table className="w-full text-left bg-white">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="p-4 text-xs font-black uppercase text-gray-500">
                  {CONTENT.comparison.headers[0]}
                </th>
                <th className="p-4 text-xs font-black uppercase text-gray-500">
                  {CONTENT.comparison.headers[1]}
                </th>
                <th className="p-4 text-xs font-black uppercase text-secondary">
                  {CONTENT.comparison.headers[2]}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-sm">
              {CONTENT.comparison.rows.map((row, i) => (
                <tr key={i}>
                  <td className="p-4 font-bold">{row.label}</td>
                  <td className="p-4 text-red-700">{row.v1}</td>
                  <td className="p-4 text-emerald-700 font-bold">{row.v2}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      </div>

      {/* MYTH SECTION */}
      <div className="my-24 bg-[#0B1120] rounded-[3rem] p-10 md:p-16 text-white relative overflow-hidden not-prose">
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary rounded-full blur-[100px] opacity-10"></div>
        <div className="relative z-10 flex flex-col lg:flex-row gap-12 items-center">
          <div className="lg:width-1/2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-primary text-xs font-bold uppercase tracking-wider mb-6">
              <Info size={14} /> Obalamy Mity
            </div>
            <h2 className="text-3xl font-bold text-white mb-6 mt-0">{CONTENT.myth.title}</h2>
            <p
              className="text-white/75 text-lg leading-relaxed mb-8"
              dangerouslySetInnerHTML={{ __html: CONTENT.myth.text1 }}
            />
            <p
              className="text-white/75 text-lg leading-relaxed m-0"
              dangerouslySetInnerHTML={{ __html: CONTENT.myth.text2 }}
            />
          </div>
          <div className="lg:w-1/2 w-full">
            <div className="bg-black/40 rounded-2xl p-6 border border-white/5 font-mono text-xxs md:text-xs text-[#A6ACCD]">
              <div className="flex gap-2 mb-4 opacity-40">
                <div className="w-2 h-2 rounded-full bg-red-500"></div>
                <div className="w-2 h-2 rounded-full bg-yellow-500"></div>
                <div className="w-2 h-2 rounded-full bg-green-500"></div>
              </div>
              <div className="space-y-4">
                <div>
                  <div className="text-slate-400 mb-2">{'//'} Zamiast pisać to wszędzie:</div>
                  <div className="text-blue-400">{`<button class="bg-blue-500 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded">`}</div>
                  <div className="pl-4 text-white">Kliknij mnie</div>
                  <div className="text-blue-400">{`</button>`}</div>
                </div>
                <div className="pt-4 border-t border-white/10">
                  <div className="text-slate-400 mb-2">
                    {'//'} Tworzymy komponent i używamy tak:
                  </div>
                  <div className="text-emerald-400">{`<PrimaryButton>Kliknij mnie</PrimaryButton>`}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SUMMARY & CTA */}
      <BaseCta
        icon={Zap}
        title={CONTENT.cta.title}
        description={CONTENT.cta.text}
        buttonText={CONTENT.cta.primaryBtn}
        buttonLink="/web-development/"
        secondaryButtonText={CONTENT.cta.secondaryBtn}
        secondaryButtonLink="/baza-wiedzy/"
        accentColor="#38BDF8"
        variant="dark"
      />
    </ArticleShell>
  );
};

export default TailwindArticle;
