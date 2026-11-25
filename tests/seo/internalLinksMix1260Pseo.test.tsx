/**
 * MIX-1260 (wiersze 14 i 15): PseoIndustryContent renderuje link kontekstowy do
 * /web-development/corporate/ tylko dla dwóch branż z mapy INDUSTRY_CONTEXT_LINKS.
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

// MIX-2202: /abonament/professional/ usunięta w MIX-1849, cel linku to strona firmowa.
const CEL = '/web-development/corporate/';

const hrefsTo = (container: HTMLElement, href: string) =>
  Array.from(container.querySelectorAll('a')).filter((a) => a.getAttribute('href') === href);

describe('PseoIndustryContent — link do /web-development/corporate/', () => {
  it.each([
    ['gabinety-psychologiczne-i-psychoterapia', 'strona firmowa dla gabinetu, zgodna z RODO'],
    ['prawo-finanse', 'strona firmowa dla kancelarii'],
  ])('slug %s → link z anchorem "%s"', (slug, anchor) => {
    const { container } = renderIndustry(slug);
    const links = hrefsTo(container, CEL);
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toBe(anchor);
    expect(screen.getByRole('link', { name: anchor })).toBeInTheDocument();
  });

  it.each(['medycyna', 'usugi-b2b', 'e-commerce'])(
    'slug %s → brak linku do /web-development/corporate/',
    (slug) => {
      const { container } = renderIndustry(slug);
      expect(hrefsTo(container, CEL)).toHaveLength(0);
    },
  );
});

describe('PseoIndustryContent — postać sluga', () => {
  it('slug jako obiekt { current } też daje link', () => {
    const { container } = renderIndustry({ current: 'prawo-finanse' });
    expect(hrefsTo(container, CEL)).toHaveLength(1);
  });

  it.each(['', 'constructor', 'toString'])(
    'slug %j → brak linku (bez kluczy prototypu)',
    (slug) => {
      const { container } = renderIndustry(slug);
      expect(hrefsTo(container, CEL)).toHaveLength(0);
    },
  );
});
