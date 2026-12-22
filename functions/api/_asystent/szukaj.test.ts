import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { utworzRejestr } from 'asystent-rdzen';
import { FABRYKI } from './sklad';
import USTAWIENIA from './ustawienia';
import { stronyPytania, tematy, wiedzaOferty } from './szukaj';
import {
  etykietaDaty,
  listaRealizacji,
  miniatura,
  narzedzieArtykulow,
  narzedzieRealizacji,
  wyczyscPamiec,
  type Strona,
} from './tresci';
import { LEGACY_ARTICLES } from '../../../services/cms/legacyArticles';

vi.unmock('@sanity/image-url');

const PROD = 'https://mixturemarketing.pl';
const GLOWNE = ['/offers/', '/web-development/', '/marketing/', '/design/'];

const karty = async (zapytanie: string) => {
  const rejestr = utworzRejestr([await FABRYKI.szukaj_w_ofercie!({} as never)]);
  const w = await rejestr.wywolaj('szukaj_w_ofercie', JSON.stringify({ zapytanie }), {
    dane: undefined,
    signal: new AbortController().signal,
  });
  return (w.karty ?? []).map((k) => new URL(k.url).pathname);
};

describe('MIX-3921 K2: pierwsza karta to właściwa strona', () => {
  it.each([
    ['Co robicie?', '/offers/'],
    ['Czym się zajmuje Mixture Marketing?', '/offers/'],
    ['Jaka jest wasza oferta?', '/offers/'],
    ['Ile kosztuje strona?', '/offers/'],
    ['cena strony', '/offers/'],
    ['Ile to kosztuje?', '/offers/'],
    ['cennik', '/offers/'],
    ['Jakie robicie sklepy internetowe?', '/web-development/ecommerce/'],
    ['Ile kosztuje sklep internetowy?', '/web-development/ecommerce/'],
    ['Ile kosztuje strona firmowa?', '/web-development/corporate/'],
    ['pozycjonowanie', '/marketing/seo/'],
    ['reklama w Google', '/marketing/google-ads/'],
    ['reklamy na Facebooku', '/marketing/meta-ads/'],
    ['Robicie strony internetowe?', '/web-development/'],
    ['Potrzebuję logo', '/design/branding/'],
    ['kontakt', '/contact/'],
    ['robicie apke', '/web-development/custom-app/'],
    ['pozycjonujecie strony?', '/marketing/seo/'],
    ['pozycjonwanie strony', '/marketing/seo/'],
    ['koszt strony wizytowki', '/offers/'],
    ['ile bierzecie za strone', '/offers/'],
    ['jakies cennik macie', '/offers/'],
    ['how much is a website?', '/offers/'],
  ])('%s -> %s (narzędzie i pytanie gościa)', async (pytanie, pierwsza) => {
    expect((await karty(pytanie))[0]).toBe(pierwsza);
    expect(stronyPytania(pytanie)[0]).toBe(pierwsza);
  });

  it('„Co robicie?” = główne strony oferty, cena = oferta i wycena', async () => {
    expect(await karty('Co robicie?')).toEqual(GLOWNE);
    expect((await karty('Ile kosztuje strona?')).slice(0, 2)).toEqual(['/offers/', '/wycena/']);
    expect(stronyPytania('Jakie robicie sklepy internetowe?')).toEqual([
      '/web-development/ecommerce/',
    ]);
  });

  it.each([
    'Jaka jest dziś pogoda?',
    'Podaj przepis na sernik',
    'Kto wygrał wczorajszy mecz?',
    'Ile kosztuje chleb?',
    'Co robicie z moimi danymi?',
    'Gdzie jest najbliższy sklep spożywczy?',
    'Po której stronie drogi jeździ się w Anglii?',
    'Chcę porozmawiać z człowiekiem',
    'Dzień dobry',
    'pokaż',
    '',
  ])('spoza oferty: „%s” bez kart z pytania', (pytanie) => {
    expect(stronyPytania(pytanie)).toEqual([]);
  });

  it.each(['Jaka jest dziś pogoda?', 'Podaj przepis na sernik dla dzieci', 'Ile kosztuje chleb?'])(
    'spoza oferty także przez narzędzie: %s',
    async (pytanie) => {
      expect(await karty(pytanie)).toEqual([]);
    },
  );

  it('długi tekst: najwyżej 4 strony, czytany tylko początek', () => {
    const wszystko = 'robicie sklep seo logo ulotki aplikacje landing page ux';
    expect(stronyPytania(wszystko)).toHaveLength(4);
    expect(tematy(`${'x '.repeat(300)}pozycjonowanie`)).toEqual([]);
  });

  it('limit wyników wiedzy jest zachowany, bez powtórek', async () => {
    const w = await wiedzaOferty.szukaj('cena strony sklepu seo', { limit: 3 });
    expect(w).toHaveLength(3);
    expect(new Set(w.map((x) => x.dokumentId)).size).toBe(3);
  });
});

describe('MIX-3921 K1: opis narzędzia i prompt', () => {
  it('każą wołać wyszukiwanie także przy powtórzonym i uzupełniającym pytaniu', async () => {
    const n = await FABRYKI.szukaj_w_ofercie!({} as never);
    expect(n.definicja.description).toContain('także powtórzonym i uzupełniającym');
    expect(USTAWIENIA.prompt).toContain(
      'także powtórzone i uzupełniające („a sklepy?”, „a ile to?”)',
    );
  });
});

describe('MIX-3921 K3: małe zdjęcia', () => {
  const SANITY = 'https://cdn.sanity.io/images/azuef2ua/production/abc-1200x800.png';
  const parametry = (url: string | undefined) => Object.fromEntries(new URL(url!).searchParams);
  const MALE = { w: '320', h: '180', fit: 'crop', q: '70', auto: 'format' };

  it('adres Sanity bez parametrów i z parametrami: mały, nowoczesny, poprawny', () => {
    expect(parametry(miniatura(SANITY, PROD))).toEqual(MALE);
    const z = miniatura(`${SANITY}?rect=0,0,10,10&w=2000&fm=png&dl=x.png`, PROD);
    expect(parametry(z)).toEqual({ rect: '0,0,10,10', ...MALE });
    expect(z!.split('?')).toHaveLength(2);
    expect(new URL(z!).searchParams.getAll('w')).toEqual(['320']);
  });

  it('obraz z repo bierze wariant 480 webp, który naprawdę istnieje', () => {
    expect(miniatura('/assets/images/CDN.png', PROD)).toBe(`${PROD}/assets/images/CDN-480.webp`);
    expect(miniatura('/portfolio/ai-q-plast/terminal-928.webp', PROD)).toBe(
      `${PROD}/portfolio/ai-q-plast/terminal-928.webp`,
    );
    for (const a of LEGACY_ARTICLES.filter((x) => !x.image.endsWith('/sygnet.png'))) {
      const sciezka = new URL(miniatura(a.image, PROD)!).pathname;
      expect(sciezka).toMatch(/-480\.webp$/);
      expect(existsSync(`public${sciezka}`), sciezka).toBe(true);
    }
  });

  it.each([
    '/assets/images/sygnet.png',
    '',
    'http://cdn.sanity.io/images/a.png',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)',
  ])('„%s” = bez zdjęcia', (obraz) => {
    expect(miniatura(obraz, PROD)).toBeUndefined();
  });

  it('obcy host nie dostaje parametrów i nie udaje Sanity', () => {
    const obcy = 'https://cdn.sanity.io.example.com/a.png';
    expect(miniatura(obcy, PROD)).toBe(obcy);
    expect(new URL(miniatura('//obcy.example/a.png', PROD)!).host).toBe('mixturemarketing.pl');
  });
});

const sciezki: string[] = [];
const strona: Strona = {
  adres: PROD,
  plik: async (sciezka) => {
    sciezki.push(sciezka);
    return sciezka === '/sitemap.xml' ? new Response(`<loc>${PROD}/portfolio/</loc>`) : null;
  },
};
const zSanity = (result: unknown) =>
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ result })));
const wolaj = (n: ReturnType<typeof narzedzieRealizacji>) =>
  utworzRejestr([n]).wywolaj(n.definicja.name, '{}', {
    dane: undefined,
    signal: new AbortController().signal,
  });

describe('MIX-3921 K3-K5: karty z treści', () => {
  beforeEach(() => {
    wyczyscPamiec();
    sciezki.length = 0;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-22T12:00:00Z'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    zSanity([]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('realizacja ze zdjęciem z Sanity: małe parametry, host obrazów Sanity', async () => {
    const mainImage = {
      _type: 'image',
      asset: { _ref: 'image-abc123-1200x800-jpg', _type: 'reference' },
    };
    zSanity([{ _id: 'a', title: 'A', slug: 'a', date: '2026-01-01', mainImage }]);
    const [k] = (await wolaj(narzedzieRealizacji(strona))).karty!;
    const u = new URL(k.obraz!);
    expect(u.host).toBe('cdn.sanity.io');
    expect([u.searchParams.get('w'), u.searchParams.get('h'), u.searchParams.get('q')]).toEqual([
      '320',
      '180',
      '70',
    ]);
    expect(u.searchParams.get('auto')).toBe('format');
  });

  it('adres zdjęcia z CMS nie wychodzi poza host obrazów', async () => {
    const mainImage = { asset: { url: 'https://zly.example/images/x/y/abc-10x10.png' } };
    zSanity([{ _id: 'a', title: 'A', slug: 'a', date: '2026-01-01', mainImage }]);
    const [k] = (await wolaj(narzedzieRealizacji(strona))).karty!;
    expect(k.obraz === undefined || new URL(k.obraz).host === 'cdn.sanity.io').toBe(true);
  });

  it('K4: artykuł ma zdjęcie, gdy ma je strona; bez zdjęcia tylko sygnet', async () => {
    const w = await wolaj(narzedzieArtykulow(strona));
    const sygnet = new Set(
      LEGACY_ARTICLES.filter((a) => a.image.endsWith('/sygnet.png')).map((a) => `${a.slug}/`),
    );
    expect(w.karty!.length).toBeGreaterThan(0);
    for (const k of w.karty!) {
      expect(k.obraz === undefined).toBe(sygnet.has(new URL(k.url).pathname));
    }
  });

  it('K5: trasy z przełącznikami czytane z /sitemap.xml, nie z innego pliku', async () => {
    expect(await listaRealizacji(strona)).not.toBeNull();
    expect(sciezki).toEqual(['/sitemap.xml']);
  });

  it.each([
    ['2026-11-30T23:30:00Z', '1 gru'],
    ['2026-06-30T22:30:00Z', '1 lip'],
    ['2025-12-31T23:30:00Z', '1 sty'],
  ])('K5: data %s po polsku w czasie polskim = %s', (data, etykieta) => {
    expect(etykietaDaty(data)).toBe(etykieta);
  });
});
