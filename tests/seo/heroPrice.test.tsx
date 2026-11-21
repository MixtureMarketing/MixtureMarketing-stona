// MIX-1327: orientacyjna cena w hero strony głównej, za przełącznikiem VITE_MM_HERO_PRICE
// (domyślnie wyłączony). Decyzja Jakuba 21.11: P2 A (jedna linia pod przyciskami), P3 A („netto”),
// P4 A (jeden link do /wycena/).
// Kryteria: wyłączony = HTML strony głównej identyczny z wzorcem sprzed zmiany
// (tests/fixtures/mix1269/home-flag-off.json, ten sam render co w homeSeo.test.tsx); włączony =
// dokładne brzmienie, jeden link do /wycena/ z opisową nazwą, poza tą linią strona bez zmian,
// axe bez serious/critical; kwoty = najniższa cena pakietu w migawce Sanity
// (tests/fixtures/mix1327/sanity-pricing.json), bez sieci.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import axe from 'axe-core';
import { renderHomeSeo, snapshotHome, type HomeSnapshot } from '../helpers/homeSeoPage';
import { isHeroPriceEnabled } from '../../config/flags';
import { HERO_PRICE_COPY, HERO_PRICE_ITEMS, formatPln } from '../../config/heroPrice';
import {
  compareHeroPrices,
  minPrices,
  parsePrice,
  readHeroItems,
  type HeroPriceSection,
} from '../../scripts/lib/heroPriceSanity.mjs';

const mk = vi.hoisted(() => (name: string) => async () => {
  const R = await import('react');
  return { default: () => R.createElement('div', { 'data-mock': name, 'data-testid': name }) };
});
vi.mock('../../services/cmsService', () => ({
  cmsService: { getArticles: () => Promise.resolve([]) },
}));
vi.mock('../../components/visuals/hero/MixtureField', mk('field'));
vi.mock('../../components/common/StickyMobileBar', () => ({ default: () => null }));
vi.mock('../../components/sections/WhyUs', mk('whyus'));
vi.mock('../../components/sections/LeadMagnet', mk('leadmagnet'));
vi.mock('../../components/sections/KnowledgeBaseTeaser', mk('kb'));
vi.mock('../../components/sections/FinalBand', mk('final'));

const root = path.resolve(__dirname, '../..');
const BASE: HomeSnapshot = JSON.parse(
  fs.readFileSync(path.join(root, 'tests/fixtures/mix1269/home-flag-off.json'), 'utf8'),
);
const SANITY: HeroPriceSection[] = JSON.parse(
  fs.readFileSync(path.join(root, 'tests/fixtures/mix1327/sanity-pricing.json'), 'utf8'),
).result;

/** Brzmienie zatwierdzone przez Jakuba (karta MIX-1327, 21.11), co do znaku po zamianie twardych spacji. */
const EXACT =
  'Orientacyjnie: landing page od 2 500 zł · strona firmowa od 5 500 zł · sklep od 9 500 zł netto. Policz swoją wycenę →';

/** Wartości, przy których zmian ma NIE być (allowlista: tylko dokładnie „1”). */
const OFF: Array<string | undefined> = [undefined, '', '0', 'false', 'true', 'TRUE', ' 1', '1 '];

const stubFlag = (v: string | undefined) =>
  vi.stubEnv('VITE_MM_HERO_PRICE', v as unknown as string);

/** Jak w homeSeo.test.tsx: bez stanu przewijania (`--p`, `--page-p`), reszta co do znaku. */
const stable = (html: string) =>
  html.replace(/ ?--(?:page-)?p: [0-9.]+;/g, '').replace(/ style=""/g, '');

const firstDiff = (a: string, b: string) => {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `pierwsza różnica na znaku ${i}: …${a.slice(Math.max(0, i - 80), i + 80)}… ≠ …${b.slice(Math.max(0, i - 80), i + 80)}…`;
};

const norm = (t: string | null | undefined) =>
  (t ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Nazwa dostępna linku: tekst bez części aria-hidden. */
const accName = (a: Element) => {
  const c = a.cloneNode(true) as Element;
  c.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  return norm(c.getAttribute('aria-label') ?? c.textContent);
};

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  document.head.innerHTML = '';
  document.title = '';
});

describe('isHeroPriceEnabled', () => {
  it.each(OFF)('%p = wyłączony', (v) => {
    stubFlag(v);
    expect(isHeroPriceEnabled()).toBe(false);
  });
  it('„1” = włączony', () => {
    stubFlag('1');
    expect(isHeroPriceEnabled()).toBe(true);
  });
});

describe('przełącznik wyłączony', () => {
  it.each(OFF)('wartość %s: strona główna identyczna z wzorcem sprzed zmiany', async (v) => {
    stubFlag(v);
    const { container } = await renderHomeSeo();
    const snap = snapshotHome(container);
    const [got, want] = [stable(snap.html), stable(BASE.html)];
    expect(got, firstDiff(got, want)).toBe(want);
    expect(snap.title).toBe(BASE.title);
    expect(snap.description).toBe(BASE.description);
    expect(container.querySelector('[data-hero-price]')).toBeNull();
    expect(container.textContent).not.toContain(HERO_PRICE_COPY.lead);
  });
});

describe('przełącznik włączony', () => {
  it('jedna linia z dokładnym brzmieniem', async () => {
    stubFlag('1');
    const { container } = await renderHomeSeo();
    const lines = container.querySelectorAll('[data-hero-price]');
    expect(lines).toHaveLength(1);
    expect(lines[0].tagName).toBe('P');
    expect(norm(lines[0].textContent)).toBe(EXACT);
    // Kwoty nie łamią się między liniami (twarde spacje w „2 500 zł”).
    expect(lines[0].textContent).toContain('2\u00a0500\u00a0zł');
    expect(container.textContent).not.toMatch(/abonament|zł\/mc|zł\/mies/i);
  });

  it('dokładnie jeden link w linii: /wycena/ z opisową nazwą', async () => {
    stubFlag('1');
    const { container } = await renderHomeSeo();
    const links = container.querySelectorAll('[data-hero-price] a');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/wycena/');
    expect(accName(links[0])).toBe('Policz swoją wycenę');
    // Bez spacji na brzegach części widocznej dla czytnika (Chrome nie przycina jej w nazwie linku).
    const visible = [...links[0].childNodes].filter(
      (n) => !(n instanceof Element && n.getAttribute('aria-hidden') === 'true'),
    );
    expect(visible.map((n) => n.textContent).join('')).toBe('Policz swoją wycenę');
    expect(links[0].querySelector('[aria-hidden="true"]')?.textContent).toBe(' →');
  });

  it('miejsce: pod przyciskami hero, przed linkiem „Rzeszów i cała Polska”', async () => {
    stubFlag('1');
    const { container } = await renderHomeSeo();
    const line = container.querySelector('[data-hero-price]')!;
    const prev = line.previousElementSibling!;
    expect(prev.textContent).toContain('Darmowy audyt strony w 60 sekund');
    expect(prev.textContent).toContain('Oblicz wycenę projektu');
    expect(line.nextElementSibling?.getAttribute('href')).toBe('/miasto/rzeszow/');
    expect(line.closest('section')?.querySelector('h1')).not.toBeNull();
  });

  it('poza linią ceny HTML identyczny z wzorcem', async () => {
    stubFlag('1');
    const { container } = await renderHomeSeo();
    const live = container.cloneNode(true) as HTMLElement;
    live.querySelector('[data-hero-price]')!.remove();
    const [got, want] = [stable(live.innerHTML), stable(BASE.html)];
    expect(got, firstDiff(got, want)).toBe(want);
  });

  it('axe (wcag2a/aa): 0 naruszeń serious/critical', async () => {
    stubFlag('1');
    const { container } = await renderHomeSeo();
    const res = await axe.run(container, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
      rules: { 'color-contrast': { enabled: false } },
    });
    const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => v.id)).toEqual([]);
  });
});

describe('kwoty zgodne z cennikiem Sanity (migawka, bez sieci)', () => {
  it('migawka ma trzy sekcje i najniższe ceny 2500 / 5500 / 9500', () => {
    expect(minPrices(SANITY)).toEqual({
      'landing-page': 2500,
      'corporate-website': 5500,
      ecommerce: 9500,
    });
  });

  it('każda kwota w config/heroPrice.ts = najniższa cena pakietu w swojej kategorii', () => {
    expect(HERO_PRICE_ITEMS.map((i) => i.category)).toEqual([
      'landing-page',
      'corporate-website',
      'ecommerce',
    ]);
    expect(compareHeroPrices(HERO_PRICE_ITEMS, SANITY)).toEqual([]);
  });

  it('skrypt czyta z pliku treści te same kwoty co aplikacja', () => {
    const src = fs.readFileSync(path.join(root, 'config/heroPrice.ts'), 'utf8');
    expect(readHeroItems(src)).toEqual(
      HERO_PRICE_ITEMS.map(({ category, from }) => ({ category, from })),
    );
  });

  it('rozbieżność i brak kategorii są zgłaszane', () => {
    const changed = SANITY.map((s) =>
      s.category === 'ecommerce'
        ? { ...s, packages: [...(s.packages ?? []), { price: '8 900', title: 'x' }] }
        : s,
    );
    expect(compareHeroPrices(HERO_PRICE_ITEMS, changed)).toEqual([
      'ecommerce: hero 9500, Sanity od 8900',
    ]);
    const missing = SANITY.filter((s) => s.category !== 'landing-page');
    expect(compareHeroPrices(HERO_PRICE_ITEMS, missing)).toEqual([
      'landing-page: brak sekcji albo kwoty w Sanity',
    ]);
  });

  it('parsePrice: „Wycena” i puste pomijane, spacje i „zł” dozwolone', () => {
    expect(parsePrice('5 500')).toBe(5500);
    expect(parsePrice('2500')).toBe(2500);
    expect(parsePrice('9\u00a0500 zł')).toBe(9500);
    expect(parsePrice(1500)).toBe(1500);
    expect(parsePrice('Wycena')).toBeNull();
    expect(parsePrice('od 2500')).toBeNull();
    expect(parsePrice('')).toBeNull();
    expect(parsePrice('0')).toBeNull();
    expect(parsePrice(null)).toBeNull();
  });

  it('formatPln: grupy tysięcy i „zł” z twardą spacją', () => {
    expect(formatPln(2500)).toBe('2\u00a0500\u00a0zł');
    expect(formatPln(12500)).toBe('12\u00a0500\u00a0zł');
    expect(formatPln(950)).toBe('950\u00a0zł');
    expect(formatPln(1000000)).toBe('1\u00a0000\u00a0000\u00a0zł');
  });
});
