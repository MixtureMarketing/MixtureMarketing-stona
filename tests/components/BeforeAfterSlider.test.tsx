import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/services/cmsService', () => ({
  urlFor: (src: { asset: { _ref: string } }) => ({
    width: (w: number) => ({ url: () => `https://cdn.test/${src.asset._ref}?w=${w}` }),
  }),
}));

import BeforeAfterSlider from '../../components/templates/case-study/BeforeAfterSlider';
import { getImageSize } from '../../components/templates/case-study/imageSize';
import type { SanityImage } from '../../types/sanity';

const img = (ref: string, alt: string): SanityImage => ({
  _type: 'image',
  asset: { _ref: ref, _type: 'reference' },
  alt,
});
const before = img('image-aaa-1600x900-png', 'Strona w 2025');
const after = img('image-bbb-1600x900-png', 'Strona dziś');

describe('BeforeAfterSlider', () => {
  it('startuje na 50% i ma natywny range 0–100 z etykietą', () => {
    render(<BeforeAfterSlider before={before} after={after} />);
    const slider = screen.getByRole('slider', { name: 'Porównanie: przed i po' });
    expect(slider).toHaveAttribute('type', 'range');
    expect(slider).toHaveAttribute('min', '0');
    expect(slider).toHaveAttribute('max', '100');
    expect(slider).toHaveValue('50');
    expect(slider).toHaveAttribute('aria-valuetext', '50% widoku: Przed');
    expect(screen.getByTestId('before-image')).toHaveAttribute('data-clip', 'inset(0 50% 0 0)');
  });

  it('zmiana wartości zmienia clip-path i aria-valuetext', () => {
    render(<BeforeAfterSlider before={before} after={after} />);
    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '62' } });
    expect(slider).toHaveAttribute('aria-valuetext', '62% widoku: Przed');
    expect(screen.getByTestId('before-image')).toHaveAttribute('data-clip', 'inset(0 38% 0 0)');
    fireEvent.change(slider, { target: { value: '0' } });
    expect(screen.getByTestId('before-image')).toHaveAttribute('data-clip', 'inset(0 100% 0 0)');
    fireEvent.change(slider, { target: { value: '100' } });
    expect(screen.getByTestId('before-image')).toHaveAttribute('data-clip', 'inset(0 0% 0 0)');
  });

  it('etykiety domyślne Przed/Po i własne z CMS', () => {
    const { rerender } = render(<BeforeAfterSlider before={before} after={after} />);
    expect(screen.getByText('Przed')).toBeInTheDocument();
    expect(screen.getByText('Po')).toBeInTheDocument();
    rerender(
      <BeforeAfterSlider before={before} after={after} beforeLabel="2025" afterLabel="Dziś" />,
    );
    expect(screen.getByText('2025')).toBeInTheDocument();
    expect(screen.getByText('Dziś')).toBeInTheDocument();
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '50% widoku: 2025');
  });

  it('oba obrazy: lazy, async, z width/height (brak CLS) i alt z CMS', () => {
    render(
      <BeforeAfterSlider before={before} after={after} caption="Strona główna: 2025 i dziś" />,
    );
    const images = screen.getAllByRole('img');
    expect(images).toHaveLength(2);
    for (const i of images) {
      expect(i).toHaveAttribute('loading', 'lazy');
      expect(i).toHaveAttribute('decoding', 'async');
      expect(i).toHaveAttribute('width', '1600');
      expect(i).toHaveAttribute('height', '900');
    }
    expect(screen.getByAltText('Strona w 2025')).toBeInTheDocument();
    expect(screen.getByAltText('Strona dziś')).toBeInTheDocument();
    expect(screen.getByText('Strona główna: 2025 i dziś')).toBeInTheDocument();
  });

  it('bez podpisu nie renderuje figcaption', () => {
    const { container } = render(<BeforeAfterSlider before={before} after={after} />);
    expect(container.querySelector('figcaption')).toBeNull();
  });
});

describe('getImageSize', () => {
  it('czyta wymiary z id zasobu', () => {
    expect(getImageSize(img('image-abc123-800x1200-jpg', ''))).toEqual({
      width: 800,
      height: 1200,
    });
  });
  it.each(['', 'file-abc-pdf', 'image-abc-0x100-png', 'image-abc-axb-png'])(
    'zły format %j → null',
    (ref) => {
      expect(getImageSize(img(ref, ''))).toBeNull();
    },
  );
  it('brak obrazu → null', () => {
    expect(getImageSize(undefined)).toBeNull();
    expect(getImageSize(null)).toBeNull();
  });
});

describe('BeforeAfterSlider — rezerwacja miejsca (CLS) i widoczny fokus', () => {
  const box = () => screen.getByTestId('before-image').parentElement as HTMLElement;

  it('kontener ma aspect-ratio z wymiarów zasobu', () => {
    render(
      <BeforeAfterSlider
        before={img('image-aaa-1904x940-png', 'a')}
        after={img('image-bbb-1904x940-png', 'b')}
      />,
    );
    expect(box().style.aspectRatio.replace(/\s+/g, '')).toBe('1904/940');
    for (const i of screen.getAllByRole('img')) {
      expect(i).toHaveAttribute('width', '1904');
      expect(i).toHaveAttribute('height', '940');
    }
  });

  it('wymiary bierze z „po”, gdy id „przed” jest nieczytelne', () => {
    render(
      <BeforeAfterSlider before={img('zepsute', 'a')} after={img('image-bbb-1200x800-png', 'b')} />,
    );
    expect(box().style.aspectRatio.replace(/\s+/g, '')).toBe('1200/800');
  });

  it('bez wymiarów w id: fallback 16 / 10', () => {
    render(<BeforeAfterSlider before={img('zepsute', 'a')} after={img('tez-zle', 'b')} />);
    expect(box().style.aspectRatio.replace(/\s+/g, '')).toBe('16/10');
    for (const i of screen.getAllByRole('img')) {
      expect(i).toHaveAttribute('width', '16');
      expect(i).toHaveAttribute('height', '10');
    }
  });

  it('input jest peerem uchwytu, a uchwyt rysuje obwódkę na peer-focus-visible', () => {
    render(<BeforeAfterSlider before={before} after={after} />);
    const slider = screen.getByRole('slider');
    const handle = screen.getByTestId('before-after-handle');
    expect(slider.className.split(/\s+/)).toContain('peer');
    expect(handle.className).toMatch(/peer-focus-visible:/);
    expect(slider.nextElementSibling).toBe(handle);
    expect(handle).toHaveAttribute('aria-hidden', 'true');
  });

  it('input nie jest ukryty przed klawiaturą (bez tabindex -1 i disabled)', () => {
    render(<BeforeAfterSlider before={before} after={after} />);
    const slider = screen.getByRole('slider');
    expect(slider).not.toBeDisabled();
    expect(slider).not.toHaveAttribute('tabindex', '-1');
  });
});
