import { PortableTextBlock } from '@portabletext/types';

export interface SanityImage {
  _type: 'image';
  asset: {
    _ref: string;
    _type: 'reference';
  };
  alt?: string;
  caption?: string;
}

export type SanityBody = PortableTextBlock[];

// --- CMS Types (Portfolio) ---

export interface SanityTeamMember {
  _id: string;
  name: string;
  role: string;
  image?: SanityImage;
  email?: string;
  linkedin?: string;
}

/** Opinia klienta (MIX-1326): wyłącznie dokumenty z potwierdzoną zgodą na publikację. */
export interface SanityTestimonial {
  _id: string;
  companyName: string;
  industry: string;
  personFirstName: string;
  quote: string;
  logo?: SanityImage;
  /** Link do oryginalnej opinii w Google; tylko https (patrz utils/testimonials.ts). */
  googleReviewUrl?: string;
}

export interface SanityCaseStudy {
  _id: string;
  title: string;
  /** Zapytania GROQ rzutują `"slug": slug.current`, więc w aplikacji slug to zwykły tekst (MIX-1378). */
  slug: string;
  /** Nazwa klienta: GROQ zwraca ją tylko przy `clientConsent == true`, inaczej null. */
  client?: string | null;
  category: 'web' | 'marketing' | 'design';
  subcategory?: string[];
  date?: string;
  excerpt?: string;
  mainImage?: SanityImage;
  clientLogo?: SanityImage | null;
  /** Zgoda na ujawnienie nazwy i logo (pole w CMS; na front nie jest potrzebne). */
  clientConsent?: boolean;

  // Content (Portable Text)
  challenge?: SanityBody;
  solution?: SanityBody;
  result?: SanityBody;

  // Web Specs
  websiteUrl?: string;
  techStack?: string[];
  integrations?: string[];
  performanceScore?: number;

  // Marketing Specs
  kpi?: Array<{ label: string; value: string }>;
  platforms?: string[];

  // Liczby efektu z dowodem (max 3), dla każdej kategorii
  proofStats?: Array<{ label?: string; value?: string; source?: string }>;

  // Design Specs
  tools?: string[];
  typography?: string;

  // Media
  beforeAfter?: {
    before?: SanityImage;
    after?: SanityImage;
    beforeLabel?: string;
    afterLabel?: string;
    caption?: string;
  };
  phoneScreenshot?: SanityImage;
  gallery?: SanityImage[];
  designAssets?: Array<{
    asset: SanityImage;
    caption?: string;
  }>;
  downloads?: Array<{
    asset: { url: string };
    description?: string;
  }>;

  // Relations
  testimonial?: string;
  testimonialAuthor?: string;
  credits?: SanityTeamMember[];
}
