// MIX-3995: kampanie wideo na YouTube wypadły z oferty. Oferta, rysunek kanałów i wiedza czatu ich
// nie wymieniają. Artykuły poradnikowe (data/content/articles) mogą o YouTube pisać dalej.
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { OFFERS_CONTENT } from '../../data/content/offers';
import { SalesFunnelVisual } from '../../components/visuals/offers/OfferVisuals';
import { DOKUMENTY_WIEDZY } from '../../functions/api/_asystent/wiedza';

const YOUTUBE = /you[\s-]*tube/i;

describe('oferta bez YouTube', () => {
  it('treść strony z ofertą nie wymienia YouTube', () => {
    expect(JSON.stringify(OFFERS_CONTENT)).not.toMatch(YOUTUBE);
  });

  it('wiedza czatu nie wymienia YouTube', () => {
    expect(DOKUMENTY_WIEDZY.length).toBeGreaterThan(10);
    expect(JSON.stringify(DOKUMENTY_WIEDZY)).not.toMatch(YOUTUBE);
    expect(DOKUMENTY_WIEDZY.find((d) => d.id === '/marketing/google-ads/')?.tresc).toBe(
      'Reklamy w Google: Search, Display i Shopping.',
    );
  });

  it('public/llms.txt (źródło wiedzy czatu) nie wymienia YouTube', () => {
    const llms = fs.readFileSync(path.resolve(__dirname, '../../public/llms.txt'), 'utf8');
    expect(llms).toContain('/marketing/google-ads/): kampanie SEM, Search, Display, Shopping\n');
    expect(llms).not.toMatch(YOUTUBE);
  });

  it.each(['startup', 'enterprise'] as const)('rysunek (%s) nie wymienia YouTube', (scale) => {
    const { container } = render(<SalesFunnelVisual scale={scale} />);
    expect(container.textContent).toContain('Google Ads');
    expect(container.textContent).not.toMatch(YOUTUBE);
  });

  it('rysunek kanałów: trzy kafle, ostatni na całą szerokość (bez pustego pola)', () => {
    const { container } = render(<SalesFunnelVisual scale="enterprise" />);
    const siatka = container.querySelector('.grid.grid-cols-2')!;
    const kafle = Array.from(siatka.children);
    expect(kafle.map((k) => k.textContent)).toEqual([
      'Google Ads',
      'Meta Ads',
      'E-mail / automation',
    ]);
    expect(kafle[2].classList.contains('last:col-span-2')).toBe(true);
  });

  it('źródła czatu (functions/api/_asystent) nie wymieniają YouTube', () => {
    const dir = path.resolve(__dirname, '../../functions/api/_asystent');
    const pliki = (fs.readdirSync(dir, { recursive: true }) as string[]).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
    );
    expect(pliki).toContain('wiedza.ts');
    for (const f of pliki) {
      expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).not.toMatch(YOUTUBE);
    }
  });
});
