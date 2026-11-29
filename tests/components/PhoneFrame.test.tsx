import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/services/cmsService', () => ({
  urlFor: (src: { asset: { _ref: string } }) => ({
    width: (w: number) => ({ url: () => `https://cdn.test/${src.asset._ref}?w=${w}` }),
  }),
}));

import PhoneFrame from '../../components/templates/case-study/PhoneFrame';
import type { SanityImage } from '../../types/sanity';

const shot: SanityImage = {
  _type: 'image',
  asset: { _ref: 'image-ccc-390x4200-png', _type: 'reference' },
  alt: 'Pełny zrzut strony w telefonie',
};

describe('PhoneFrame', () => {
  it('przewijany obszar jest regionem z nazwą, fokusowalny i z overflow-y', () => {
    render(<PhoneFrame image={shot} />);
    const region = screen.getByRole('region', { name: 'Podgląd strony w telefonie — przewiń' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region.className).toContain('overflow-y-auto');
    const img = region.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('alt', 'Pełny zrzut strony w telefonie');
    expect(img).toHaveAttribute('width', '390');
    expect(img).toHaveAttribute('height', '4200');
  });

  it('nie używa iframe (strony klientów zabraniają osadzania)', () => {
    const { container } = render(
      <PhoneFrame image={shot} websiteUrl="https://niepodzielni.com/" />,
    );
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('link „Otwórz działającą stronę” z websiteUrl, w nowej karcie z noopener noreferrer', () => {
    render(<PhoneFrame image={shot} websiteUrl="https://niepodzielni.com/" />);
    const link = screen.getByRole('link', { name: /Otwórz działającą stronę/ });
    expect(link).toHaveAttribute('href', 'https://niepodzielni.com/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it.each([undefined, null, '', '   '])('bez linku, gdy websiteUrl = %j', (url) => {
    render(<PhoneFrame image={shot} websiteUrl={url} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'ftp://x.pl', '//x.pl'])(
    'nie linkuje adresu spoza http(s): %s',
    (url) => {
      render(<PhoneFrame image={shot} websiteUrl={url} />);
      expect(screen.queryByRole('link')).toBeNull();
    },
  );

  it('bez alt w CMS używa opisu zastępczego', () => {
    render(<PhoneFrame image={{ ...shot, alt: undefined }} />);
    expect(screen.getByAltText('Zrzut strony w telefonie')).toBeInTheDocument();
  });
});

describe('PhoneFrame — adres musi zaczynać się od http(s)', () => {
  it.each([
    'javascript:alert(1)//http://x',
    ' data:text/html,http://x',
    'vbscript:msgbox(1)#https://x',
    'x https://niepodzielni.com/',
  ])('nie linkuje %j (http w środku napisu nie wystarcza)', (url) => {
    render(<PhoneFrame image={shot} websiteUrl={url} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each([' https://niepodzielni.com/ ', 'HTTP://niepodzielni.com/'])(
    'linkuje poprawny adres %j (spacje przycięte, wielkość liter bez znaczenia)',
    (url) => {
      render(<PhoneFrame image={shot} websiteUrl={url} />);
      expect(screen.getByRole('link')).toHaveAttribute('href', url.trim());
    },
  );
});
