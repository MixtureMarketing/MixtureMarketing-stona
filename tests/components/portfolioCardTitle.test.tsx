// MIX-3995: tytuł karty portfolio jest widoczny w całości (bez wielokropka i obcinania linii).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import PortfolioGrid from '@/components/features/portfolio/PortfolioGrid';
import type { SanityCaseStudy } from '@/types';

const TYTUL = 'Długi tytuł realizacji, który nie mieści się w dwóch liniach karty na telefonie';

describe('PortfolioGrid — tytuł karty', () => {
  it('pełny tytuł, nagłówek bez klas obcinających', () => {
    render(
      <MemoryRouter>
        <PortfolioGrid
          loading={false}
          projects={[
            {
              _id: 'p1',
              title: TYTUL,
              slug: 'dlugi' as unknown as SanityCaseStudy['slug'],
              category: 'web',
            } as SanityCaseStudy,
          ]}
        />
      </MemoryRouter>,
    );
    const h3 = screen.getByRole('heading', { level: 3 });
    expect(h3.textContent).toBe(TYTUL);
    expect(h3.className).not.toMatch(/line-clamp|truncate|text-ellipsis|whitespace-nowrap/);
    expect(h3.className).toContain('break-words');
  });

  it('skrót opisu (line-clamp-3) nie rozciąga się z kartą: rośnie jego opakowanie', () => {
    render(
      <MemoryRouter>
        <PortfolioGrid
          loading={false}
          projects={[
            {
              _id: 'p1',
              title: TYTUL,
              slug: 'dlugi' as unknown as SanityCaseStudy['slug'],
              category: 'web',
              excerpt: 'Opis realizacji',
            } as SanityCaseStudy,
          ]}
        />
      </MemoryRouter>,
    );
    const opis = screen.getByText('Opis realizacji');
    expect(opis.className).toContain('line-clamp-3');
    expect(opis.className).not.toContain('flex-grow');
    expect(opis.parentElement!.className).toContain('flex-grow');
  });
});
