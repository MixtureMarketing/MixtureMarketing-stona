import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../services/cmsService', () => ({
  urlFor: (src: { asset: { _ref: string } }) => ({
    width: (w: number) => ({
      url: () => `https://cdn.test/${src.asset._ref}?w=${w}`,
      height: (h: number) => ({ url: () => `https://cdn.test/${src.asset._ref}?w=${w}&h=${h}` }),
    }),
  }),
}));

import PortfolioGrid from '../../components/features/portfolio/PortfolioGrid';
import type { SanityCaseStudy, SanityImage } from '../../types/sanity';

const logo: SanityImage = {
  _type: 'image',
  asset: { _ref: 'image-logo-200x200-png', _type: 'reference' },
};

const project = (over: Partial<SanityCaseStudy>): SanityCaseStudy => ({
  _id: 'p1',
  title: 'Projekt Alfa',
  // Lista zwraca "slug": slug.current, czyli string (typ opisuje dokument pełny).
  slug: 'projekt-alfa' as unknown as SanityCaseStudy['slug'],
  category: 'web',
  ...over,
});

const renderGrid = (projects: SanityCaseStudy[]) =>
  render(
    <MemoryRouter>
      <PortfolioGrid projects={projects} loading={false} />
    </MemoryRouter>,
  );

describe('PortfolioGrid — nazwa klienta', () => {
  it('bez client: „Klient poufny”', () => {
    renderGrid([project({ client: null })]);
    expect(screen.getByText('Klient poufny')).toBeInTheDocument();
  });

  it.each([undefined, ''])('client = %j też daje „Klient poufny”', (c) => {
    renderGrid([project({ client: c })]);
    expect(screen.getByText('Klient poufny')).toBeInTheDocument();
  });

  it('z client: pokazuje nazwę i nie pokazuje „Klient poufny”', () => {
    renderGrid([project({ client: 'Niepodzielni' })]);
    expect(screen.getByText('Niepodzielni')).toBeInTheDocument();
    expect(screen.queryByText('Klient poufny')).toBeNull();
  });

  it('mieszana lista: każda karta według własnych danych', () => {
    renderGrid([
      project({ _id: 'a', client: 'Firma A' }),
      project({ _id: 'b', client: null }),
      project({ _id: 'c', client: null }),
    ]);
    expect(screen.getByText('Firma A')).toBeInTheDocument();
    expect(screen.getAllByText('Klient poufny')).toHaveLength(2);
  });
});

describe('PortfolioGrid — logo klienta', () => {
  it('nazwa + logo: małe logo na karcie', () => {
    renderGrid([project({ client: 'Niepodzielni', clientLogo: logo })]);
    expect(screen.getByTestId('client-logo')).toBeInTheDocument();
  });

  it('nazwa bez logo: brak logo', () => {
    renderGrid([project({ client: 'Niepodzielni' })]);
    expect(screen.queryByTestId('client-logo')).toBeNull();
  });

  it('logo bez nazwy (brak zgody): logo nie wycieka na kartę', () => {
    renderGrid([project({ client: null, clientLogo: logo })]);
    expect(screen.queryByTestId('client-logo')).toBeNull();
    expect(screen.getByText('Klient poufny')).toBeInTheDocument();
  });
});
