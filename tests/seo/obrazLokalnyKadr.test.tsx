// MIX-3373, test odbioru K3: zdjęcia lokalne (localImage) muszą dawać adres z w/h kadru 16:9,
// żeby bramka scripts/lib/proportions.mjs (evaluate/cropBox) nie odrzucała karty i hero PsychON.
import React from 'react';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, afterEach } from 'vitest';

import PortfolioGrid from '@/components/features/portfolio/PortfolioGrid';
import CaseStudyHero from '@/components/templates/case-study/CaseStudyHero';
import { urlFor, localImage } from '@/services/cms/client';
import { PSYCHON_CASE_STUDY, PSYCHON_IMAGE_SRC } from '@/data/realizacje/psychon';
import { cropBox, evaluate } from '../../scripts/lib/proportions.mjs';

afterEach(() => cleanup());

const RATIO = 16 / 9;

function cardSrc(): string {
  const { container } = render(
    <MemoryRouter>
      <PortfolioGrid projects={[PSYCHON_CASE_STUDY]} loading={false} />
    </MemoryRouter>,
  );
  const img = container.querySelector('.vt-lista img[data-card-photo], img[data-card-photo]');
  expect(img).not.toBeNull();
  return img!.getAttribute('src')!;
}

function heroSrc(): string {
  const { container } = render(
    <MemoryRouter initialEntries={['/portfolio/psychon/']}>
      <CaseStudyHero project={PSYCHON_CASE_STUDY} />
    </MemoryRouter>,
  );
  const img = container.querySelector('img[fetchpriority="high"], img[fetchPriority="high"]');
  expect(img).not.toBeNull();
  return img!.getAttribute('src')!;
}

describe('K3: adres zdjęcia PsychON ma kadr 16:9 (w/h)', () => {
  it('K3 karta: w/h o stosunku 1.7778 +-0.01, ścieżka = PSYCHON_IMAGE_SRC', () => {
    const src = cardSrc();
    expect(new URL(src, 'http://x').pathname).toBe(PSYCHON_IMAGE_SRC);
    const box = cropBox(src)!;
    expect(box.urlRatio).not.toBeNull();
    expect(Math.abs(box.urlRatio! - RATIO)).toBeLessThanOrEqual(0.01);
  });

  it('K3 hero: w/h o stosunku 1.7778 +-0.01, ścieżka = PSYCHON_IMAGE_SRC', () => {
    const src = heroSrc();
    expect(new URL(src, 'http://x').pathname).toBe(PSYCHON_IMAGE_SRC);
    const box = cropBox(src)!;
    expect(box.urlRatio).not.toBeNull();
    expect(Math.abs(box.urlRatio! - RATIO)).toBeLessThanOrEqual(0.01);
  });

  it('K3 karta i hero mają ten sam crop box (plik, rect, crop, fit)', () => {
    const c = cropBox(cardSrc())!;
    cleanup();
    const h = cropBox(heroSrc())!;
    expect(c.file).toBe('psychon-pulpit-uczestnika.webp');
    expect(c.fit).toBe('crop');
    expect({ file: h.file, rect: h.rect, crop: h.crop, fit: h.fit }).toEqual({
      file: c.file,
      rect: c.rect,
      crop: c.crop,
      fit: c.fit,
    });
  });

  it('K3 evaluate z tymi src (oba viewporty) daje []', () => {
    const card = cardSrc();
    cleanup();
    const hero = heroSrc();
    const rows = ['mobile', 'desktop'].map((vp) => ({
      vp,
      cardRatios: [RATIO],
      cardSrc: card,
      hero: { ratio: RATIO, src: hero },
    }));
    expect(evaluate(rows, ['mobile', 'desktop'])).toEqual([]);
  });
});

describe('K3: urlFor dla zdjęcia lokalnego', () => {
  it('K3 ogólny: width+height+fit(crop) = ta sama ścieżka i kadr 16:9', () => {
    const url = urlFor(localImage('/x/y.webp')).width(800).height(450).fit('crop').url();
    expect(new URL(url, 'http://x').pathname).toBe('/x/y.webp');
    const box = cropBox(url)!;
    expect(box.file).toBe('y.webp');
    expect(box.urlRatio).not.toBeNull();
    expect(Math.abs(box.urlRatio! - RATIO)).toBeLessThan(0.01);
  });

  it('K3 negatywna (zielona także na bazie): sama szerokość = sama ścieżka, bez zapytania', () => {
    expect(urlFor(localImage('/x/y.webp')).width(1920).url()).toBe('/x/y.webp');
  });
});

// MIX-3375: testy na 2 mutanty, które przeżyły w weryfikacji MIX-3373 (V2 i V4 w werdykcie).
describe('MIX-3375: localBuilder — kolejność wywołań i toString', () => {
  it('V2: height przed width zachowuje oba wymiary (w=800, h=450)', () => {
    const url = urlFor(localImage('/x/y.webp')).height(450).width(800).fit('crop').url();
    const q = new URL(url, 'http://x').searchParams;
    expect(q.get('w')).toBe('800');
    expect(q.get('h')).toBe('450');
    expect(q.get('fit')).toBe('crop');
  });

  // Jawne toString(): String(b) i `${b}` idą przez Symbol.toPrimitive, którego Proxy nie obsługuje.
  it('V4: toString() buildera daje ten sam adres co url()', () => {
    const b = urlFor(localImage('/x/y.webp')).width(800).height(450).fit('crop');
    expect(b.toString()).toBe('/x/y.webp?w=800&h=450&fit=crop');
    expect(b.toString()).toBe(b.url());
  });
});
