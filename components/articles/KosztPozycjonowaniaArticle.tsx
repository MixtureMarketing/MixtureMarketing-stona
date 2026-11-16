import React from 'react';
import { Calculator } from 'lucide-react';
import ArticleShell from './ArticleShell';
import SalesSeoBody, { salesShellProps } from './SalesSeoArticle';
import { KOSZT_SEO_ARTICLE } from '../../data/content/articles/sales-seo';

/** „Ile kosztuje pozycjonowanie strony” (MIX-1856). Trasa tylko przy VITE_MM_ARTYKULY_SPRZEDAZ=1. */
const KosztPozycjonowaniaArticle: React.FC = () => (
  <ArticleShell {...salesShellProps(KOSZT_SEO_ARTICLE)} icon={Calculator} accentColor="#3F3D91">
    <SalesSeoBody content={KOSZT_SEO_ARTICLE} icon={Calculator} />
  </ArticleShell>
);

export default KosztPozycjonowaniaArticle;
