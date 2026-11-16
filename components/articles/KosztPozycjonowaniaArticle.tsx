import React from 'react';
import { Calculator } from 'lucide-react';
import SalesSeoArticle from './SalesSeoArticle';
import { KOSZT_SEO_ARTICLE } from '../../data/content/articles/sales-seo';

/** „Ile kosztuje pozycjonowanie strony” (MIX-1856). Trasa tylko przy VITE_MM_ARTYKULY_SPRZEDAZ=1. */
const KosztPozycjonowaniaArticle: React.FC = () => (
  <SalesSeoArticle content={KOSZT_SEO_ARTICLE} icon={Calculator} accentColor="#3F3D91" />
);

export default KosztPozycjonowaniaArticle;
