import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/services/cmsService', () => ({
  urlFor: (src: { asset: { _ref: string } }) => ({
    width: (w: number) => ({ url: () => `https://cdn.test/${src.asset._ref}?w=${w}` }),
  }),
}));

import CaseStudyContent from '../../components/templates/case-study/CaseStudyContent';
import type { SanityCaseStudy, SanityImage } from '../../types/sanity';

const img = (ref: string, alt?: string): SanityImage => ({
  _type: 'image',
  asset: { _ref: ref, _type: 'reference' },
  alt,
});

const base: SanityCaseStudy = {
  _id: '1',
  title: 'Projekt',
  slug: { current: 'projekt' },
  category: 'web',
};

const renderContent = (project: Partial<SanityCaseStudy>) =>
  render(<CaseStudyContent project={{ ...base, ...project }} onAssetClick={() => {}} />);

const beforeAfter = {
  before: img('image-aaa-1600x900-png', 'Przed zmianą'),
  after: img('image-bbb-1600x900-png', 'Po zmianie'),
  caption: 'Strona główna: 2025 i dziś',
};

describe('CaseStudyContent — suwak przed/po', () => {
  it('z oboma obrazami: nagłówek h2 „Przed i po” między Rozwiązaniem a Efektem', () => {
    renderContent({ beforeAfter });
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Wyzwanie', 'Rozwiązanie', 'Przed i po', 'Efekt']);
    expect(screen.getByRole('slider', { name: 'Porównanie: przed i po' })).toBeInTheDocument();
  });

  it.each([
    ['brak beforeAfter', undefined],
    ['pusty obiekt', {}],
    ['tylko „przed”', { before: beforeAfter.before }],
    ['tylko „po”', { after: beforeAfter.after }],
    ['obraz bez zasobu', { ...beforeAfter, after: { _type: 'image' } as unknown as SanityImage }],
  ])('bez sekcji i suwaka: %s', (_nazwa, ba) => {
    renderContent({ beforeAfter: ba });
    expect(screen.queryByRole('heading', { name: 'Przed i po' })).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
  });
});

describe('CaseStudyContent — liczby efektu z dowodem (proofStats)', () => {
  const stats = [
    { label: 'Czas ładowania', value: '1,2 s', source: 'PageSpeed Insights, 3.11.2026, mobile' },
    { label: 'Wynik SEO', value: '98', source: 'Lighthouse, 3.11.2026' },
  ];

  it.each(['web', 'marketing', 'design'] as const)(
    'kategoria %s: liczba i źródło widoczne',
    (c) => {
      renderContent({ category: c, proofStats: stats });
      expect(screen.getByRole('region', { name: 'Efekt w liczbach' })).toBeInTheDocument();
      expect(screen.getByText('1,2 s')).toBeInTheDocument();
      expect(screen.getByText('PageSpeed Insights, 3.11.2026, mobile')).toBeInTheDocument();
      expect(screen.getByText('Lighthouse, 3.11.2026')).toBeInTheDocument();
    },
  );

  it.each([undefined, []])('bez sekcji, gdy proofStats = %j', (ps) => {
    renderContent({ proofStats: ps });
    expect(screen.queryByRole('region', { name: 'Efekt w liczbach' })).toBeNull();
  });

  it('pomija wpisy bez źródła, wartości lub etykiety; same niepełne = brak sekcji', () => {
    renderContent({
      proofStats: [
        { label: 'A', value: '1' },
        { label: 'B', source: 'x' },
        { value: '3', source: 'y' },
        { label: 'D', value: '  ', source: 'z' },
      ],
    });
    expect(screen.queryByRole('region', { name: 'Efekt w liczbach' })).toBeNull();
  });

  it('zostawia komplet, odrzuca niepełny', () => {
    renderContent({ proofStats: [{ label: 'Bez źródła', value: '77%' }, ...stats] });
    expect(screen.queryByText('77%')).toBeNull();
    expect(screen.getByText('1,2 s')).toBeInTheDocument();
  });

  it('pokazuje najwyżej 3 liczby', () => {
    renderContent({
      proofStats: [1, 2, 3, 4].map((n) => ({ label: `L${n}`, value: `W${n}`, source: `Z${n}` })),
    });
    expect(screen.getByText('W3')).toBeInTheDocument();
    expect(screen.queryByText('W4')).toBeNull();
  });

  it('KPI marketingu dalej działają obok proofStats i bez przypisu', () => {
    renderContent({
      category: 'marketing',
      kpi: [{ label: 'ROAS', value: '1200%' }],
      proofStats: stats,
    });
    expect(screen.getByText('1200%')).toBeInTheDocument();
    expect(screen.getByText('1,2 s')).toBeInTheDocument();
  });
});

describe('CaseStudyContent — ramka telefonu', () => {
  it('z zrzutem: sekcja „Na telefonie” z przewijanym regionem i linkiem do strony', () => {
    renderContent({
      phoneScreenshot: img('image-ccc-390x4200-png', 'Zrzut'),
      websiteUrl: 'https://niepodzielni.com/',
    });
    expect(screen.getByRole('heading', { level: 2, name: 'Na telefonie' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /Podgląd strony w telefonie/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Otwórz działającą stronę/ })).toBeInTheDocument();
  });

  it('bez zrzutu: brak sekcji, nawet gdy jest websiteUrl', () => {
    renderContent({ websiteUrl: 'https://niepodzielni.com/' });
    expect(screen.queryByRole('heading', { name: 'Na telefonie' })).toBeNull();
    expect(screen.queryByRole('region', { name: /Podgląd strony w telefonie/ })).toBeNull();
  });
});
