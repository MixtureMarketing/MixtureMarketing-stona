import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../services/cmsService', () => ({
  urlFor: (src: { asset: { _ref: string } }) => ({
    width: (w: number) => ({
      url: () => `https://cdn.test/${src.asset._ref}?w=${w}`,
      height: (h: number) => ({
        url: () => `https://cdn.test/${src.asset._ref}?w=${w}&h=${h}`,
        // MIX-2517: zdjęcie karty (cardPhotoUrl) dokłada fit('crop')
        fit: (f: string) => ({
          url: () => `https://cdn.test/${src.asset._ref}?w=${w}&h=${h}&fit=${f}`,
        }),
      }),
    }),
  }),
}));

import PortfolioGrid from '../../components/features/portfolio/PortfolioGrid';
import type { SanityCaseStudy, SanityImage } from '../../types/sanity';
import { CARD_PHOTO_SELECTOR } from '../../scripts/lib/proportions.mjs';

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

// MIX-2517: bramka 16:9 (scripts/audit-proportions.mjs) mierzy ramkę zdjęcia karty wybranego przez
// CARD_PHOTO_SELECTOR. Logo klienta (24 px, MIX-1322) leży w tej samej liście `.vt-lista`; zmierzone jako
// karta dawało 11.625 (375 px) i 13.333 (1280 px), czerwony bieg CI na dev 46658069731.
describe('PortfolioGrid — haczyk bramki proporcji (MIX-2517)', () => {
  const photo: SanityImage = {
    _type: 'image',
    asset: { _ref: 'image-foto-2000x1125-jpg', _type: 'reference' },
  };
  const renderMix = () =>
    renderGrid([
      project({
        _id: 'a',
        slug: 'a' as never,
        client: 'Firma A',
        clientLogo: logo,
        mainImage: photo,
      }),
      project({ _id: 'b', slug: 'b' as never, client: null, mainImage: photo }),
      project({ _id: 'c', slug: 'c' as never, client: 'Firma C', clientLogo: logo }),
    ]);

  it('świadek: logo klienta jest w liście `.vt-lista` obok zdjęć kart', () => {
    const { container } = renderMix();
    expect(container.querySelectorAll('.vt-lista img')).toHaveLength(4);
    expect(container.querySelectorAll('.vt-lista [data-testid="client-logo"]')).toHaveLength(2);
  });

  it('selektor bramki łapie tylko zdjęcia kart w ramce 16:9, nigdy logo klienta', () => {
    const { container } = renderMix();
    const hits = [...container.querySelectorAll<HTMLImageElement>(CARD_PHOTO_SELECTOR)];
    expect(hits.map((i) => i.alt)).toEqual(['Projekt Alfa', 'Projekt Alfa']);
    for (const i of hits) {
      expect(i.getAttribute('data-testid')).toBeNull();
      expect(i.getAttribute('src')).toContain('image-foto-2000x1125-jpg');
      expect(i.parentElement?.classList.contains('aspect-[16/9]')).toBe(true);
    }
  });

  it('karta bez zdjęcia nie daje trafienia (bramka nie mierzy zastępczego napisu)', () => {
    const { container } = renderGrid([project({ client: 'Firma C', clientLogo: logo })]);
    expect(container.querySelectorAll(CARD_PHOTO_SELECTOR)).toHaveLength(0);
    expect(screen.getByText('Brak zdjęcia')).toBeInTheDocument();
  });
});
