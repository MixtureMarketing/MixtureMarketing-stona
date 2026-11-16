import React from 'react';
import { MapPin } from 'lucide-react';
import SalesSeoArticle from './SalesSeoArticle';
import { SEO_LOKALNE_ARTICLE } from '../../data/content/articles/sales-seo';

/** „SEO lokalne dla małej firmy” (MIX-1856). Trasa tylko przy VITE_MM_ARTYKULY_SPRZEDAZ=1. */
const SeoLokalneArticle: React.FC = () => (
  <SalesSeoArticle content={SEO_LOKALNE_ARTICLE} icon={MapPin} accentColor="#0F766E" />
);

export default SeoLokalneArticle;
