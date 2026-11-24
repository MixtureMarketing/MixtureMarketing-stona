/**
 * MIX-1260 (wiersze 14 i 15): PseoIndustryContent renderuje link kontekstowy do
 * /abonament/professional/ tylko dla dwóch branż z mapy INDUSTRY_CONTEXT_LINKS.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, it, expect } from 'vitest';
import PseoIndustryContent from '../../components/templates/pseo/PseoIndustryContent';
import type { SanityIndustry } from '../../services/cmsService';

vi.mock('../../context/ModalContext', () => ({
  useModal: () => ({ openModal: vi.fn() }),
}));
vi.mock('../../components/features/audit/AuditTeaser', () => ({ default: () => null }));
vi.mock('../../components/common/FounderCard', () => ({ default: () => null }));

// Kształt jak z getIndustryBySlug: `"slug": slug.current` daje TEKST, nie obiekt { current }.
const industry = (slug: string | { current: string }): SanityIndustry =>
  ({
    _id: String(slug),
    name: 'Branża testowa',
    slug,
    forWho: 'dla testu',
    painPoints: ['a'],
    techRequirements: ['b'],
    jargon: ['c'],
  }) as unknown as SanityIndustry;

const renderIndustry = (slug: string | { current: string }) =>
  render(
    <MemoryRouter>
      <PseoIndustryContent data={industry(slug)} />
    </MemoryRouter>,
  );

const hrefsTo = (container: HTMLElement, href: string) =>
  Array.from(container.querySelectorAll('a')).filter((a) => a.getAttribute('href') === href);

describe('PseoIndustryContent — link do /abonament/professional/', () => {
  it.each([
    ['gabinety-psychologiczne-i-psychoterapia', 'strona w abonamencie dla gabinetu, zgodna z RODO'],
    ['prawo-finanse', 'strona w abonamencie dla kancelarii'],
  ])('slug %s → link z anchorem "%s"', (slug, anchor) => {
    const { container } = renderIndustry(slug);
    const links = hrefsTo(container, '/abonament/professional/');
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toBe(anchor);
    expect(screen.getByRole('link', { name: anchor })).toBeInTheDocument();
  });

  it.each(['medycyna', 'usugi-b2b', 'e-commerce'])(
    'slug %s → brak linku do /abonament/professional/',
    (slug) => {
      const { container } = renderIndustry(slug);
      expect(hrefsTo(container, '/abonament/professional/')).toHaveLength(0);
    },
  );
});

describe('PseoIndustryContent — postać sluga', () => {
  it('slug jako obiekt { current } też daje link', () => {
    const { container } = renderIndustry({ current: 'prawo-finanse' });
    expect(hrefsTo(container, '/abonament/professional/')).toHaveLength(1);
  });

  it.each(['', 'constructor', 'toString'])(
    'slug %j → brak linku (bez kluczy prototypu)',
    (slug) => {
      const { container } = renderIndustry(slug);
      expect(hrefsTo(container, '/abonament/professional/')).toHaveLength(0);
    },
  );
});
