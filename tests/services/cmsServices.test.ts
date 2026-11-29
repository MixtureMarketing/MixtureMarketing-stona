import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchWithCache = vi.fn();
vi.mock('../../services/cms/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/cms/client')>();
  return { ...actual, fetchWithCache: (...args: unknown[]) => fetchWithCache(...args) };
});

import { CmsUnavailableError } from '../../services/cms/client';
import { articleService } from '../../services/cms/articleService';
import { caseStudyService } from '../../services/cms/caseStudyService';
import { pseoService, dedupeIndustriesBySlug } from '../../services/cms/pseoService';

const bySlug: Array<[string, (s: string) => Promise<unknown>]> = [
  ['getArticleBySlug', (s) => articleService.getArticleBySlug(s)],
  ['getCaseStudyBySlug', (s) => caseStudyService.getCaseStudyBySlug(s)],
  ['getIndustryBySlug', (s) => pseoService.getIndustryBySlug(s)],
  ['getLocationBySlug', (s) => pseoService.getLocationBySlug(s)],
];

describe('serwisy CMS — „brak dokumentu” vs „błąd pobrania”', () => {
  beforeEach(() => {
    fetchWithCache.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it.each(bySlug)('%s: null z Sanity → null', async (_name, fn) => {
    fetchWithCache.mockResolvedValueOnce(null);
    await expect(fn('x')).resolves.toBeNull();
  });

  it.each(bySlug)('%s: wyjątek Sanity → CmsUnavailableError (nie null)', async (_name, fn) => {
    fetchWithCache.mockRejectedValueOnce(new Error('HTTP 429'));
    await expect(fn('x')).rejects.toBeInstanceOf(CmsUnavailableError);
  });
});

describe('getIndustryList — hub /branza/', () => {
  beforeEach(() => {
    fetchWithCache.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('deduplikuje po slugu (wygrywa pełniejszy dokument) i sortuje po nazwie', async () => {
    fetchWithCache.mockResolvedValueOnce([
      {
        _id: 'a',
        name: 'E-commerce',
        slug: 'e-commerce',
        forWho: 'Dla branży E-commerce',
        painPointCount: null,
      },
      {
        _id: 'b',
        name: 'Deweloperzy',
        slug: 'deweloperzy',
        forWho: 'Firmy deweloperskie',
        painPointCount: 3,
      },
      {
        _id: 'c',
        name: 'E-commerce',
        slug: 'e-commerce',
        forWho: 'Producenci odzieży',
        painPointCount: 3,
      },
    ]);
    const list = await pseoService.getIndustryList();
    expect(list.map((i) => i._id)).toEqual(['b', 'c']);
  });

  it('wyjątek Sanity → CmsUnavailableError (nie pusta lista)', async () => {
    fetchWithCache.mockRejectedValueOnce(new Error('HTTP 503'));
    await expect(pseoService.getIndustryList()).rejects.toBeInstanceOf(CmsUnavailableError);
  });

  it('pomija wiersze bez sluga lub nazwy; przy remisie zostaje pierwszy', () => {
    const out = dedupeIndustriesBySlug([
      { _id: '1', name: 'A', slug: 'a' },
      { _id: '2', name: 'A bis', slug: 'a' },
      { _id: '3', name: '', slug: 'b' },
      { _id: '4', name: 'C', slug: '' },
    ]);
    expect(out.map((i) => i._id)).toEqual(['1']);
  });
});

// MIX-1266 (audyt P9): publiczne slugi branż zamiast błędnych slugów z CMS.
describe('pseoService — aliasy slugów branż', () => {
  beforeEach(() => {
    fetchWithCache.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('getIndustryBySlug(publiczny) pyta CMS o slug dokumentu', async () => {
    fetchWithCache.mockResolvedValueOnce({ _id: 'x', name: 'Usługi B2B' });
    await pseoService.getIndustryBySlug('uslugi-b2b');
    expect(fetchWithCache).toHaveBeenCalledTimes(1);
    expect(fetchWithCache.mock.calls[0][1]).toEqual({ slug: 'usugi-b2b' });
  });

  it.each(['usugi-b2b', 'saas--startups'])(
    'getIndustryBySlug(stary błędny „%s”) → null bez pytania CMS (adres idzie 301, nie jako kopia)',
    async (legacy) => {
      await expect(pseoService.getIndustryBySlug(legacy)).resolves.toBeNull();
      expect(fetchWithCache).not.toHaveBeenCalled();
    },
  );

  it('zwykły slug idzie do CMS bez zmian', async () => {
    fetchWithCache.mockResolvedValueOnce(null);
    await pseoService.getIndustryBySlug('e-commerce');
    expect(fetchWithCache.mock.calls[0][1]).toEqual({ slug: 'e-commerce' });
  });

  it('getIndustryList zwraca kafelki z publicznymi slugami', async () => {
    fetchWithCache.mockResolvedValueOnce([
      { _id: 'a', name: 'Usługi B2B', slug: 'usugi-b2b', painPointCount: 1 },
      { _id: 'b', name: 'SaaS i startupy', slug: 'saas--startups', painPointCount: 1 },
      { _id: 'c', name: 'E-commerce', slug: 'e-commerce', painPointCount: 1 },
    ]);
    const slugs = (await pseoService.getIndustryList()).map((i) => i.slug).sort();
    expect(slugs).toEqual(['e-commerce', 'saas-startups', 'uslugi-b2b']);
  });
});

describe('zgoda klienta na nazwę i logo — zapytania GROQ case study', () => {
  const CLIENT = '"client": select(clientConsent == true => client, null)';
  const LOGO = '"clientLogo": select(clientConsent == true => clientLogo, null)';

  beforeEach(() => {
    fetchWithCache.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  const listQuery = async (category?: string) => {
    fetchWithCache.mockResolvedValueOnce([]);
    await caseStudyService.getCaseStudies(category);
    return String(fetchWithCache.mock.calls[0][0]);
  };
  const slugQuery = async () => {
    fetchWithCache.mockResolvedValueOnce(null);
    await caseStudyService.getCaseStudyBySlug('x');
    return String(fetchWithCache.mock.calls[0][0]);
  };

  it.each([undefined, 'web'])(
    'lista (kategoria %s): client i logo tylko przez select(clientConsent == true',
    async (cat) => {
      const q = await listQuery(cat);
      expect(q).toContain(CLIENT);
      expect(q).toContain(LOGO);
    },
  );

  it('lista: nie pobiera client ani clientLogo wprost (bez zgody wyciekłyby imiona osób prywatnych)', async () => {
    const q = await listQuery();
    expect(q).not.toMatch(/^\s*client,?\s*$/m);
    expect(q).not.toMatch(/^\s*clientLogo,?\s*$/m);
    expect(q.match(/\bclient\b/g)?.length).toBe(2); // "client" jako klucz + w select
  });

  it('po slugu: po `...` nadpisuje client i clientLogo selectem ze zgodą', async () => {
    const q = await slugQuery();
    const spread = q.indexOf('...,');
    expect(spread).toBeGreaterThan(-1);
    expect(q.indexOf(CLIENT)).toBeGreaterThan(spread);
    expect(q.indexOf(LOGO)).toBeGreaterThan(spread);
  });

  it('po slugu: parametr $slug dalej przekazany', async () => {
    await slugQuery();
    expect(fetchWithCache.mock.calls[0][1]).toEqual({ slug: 'x' });
  });
});

describe('zgoda klienta — client/clientLogo wyłącznie wewnątrz select(clientConsent == true', () => {
  beforeEach(() => {
    fetchWithCache.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  /** Tekst zapytania bez bramek zgody i bez samych kluczy "client"/"clientLogo". */
  const bezBramek = (q: string) =>
    q
      .replace(/select\(clientConsent == true => (client|clientLogo), null\)/g, '')
      .replace(/"(client|clientLogo)":/g, '');

  const zapytania: Array<[string, () => Promise<unknown>]> = [
    ['lista', () => caseStudyService.getCaseStudies()],
    ['lista z kategorią', () => caseStudyService.getCaseStudies('web')],
    ['po slugu', () => caseStudyService.getCaseStudyBySlug('x')],
  ];

  it.each(zapytania)(
    '%s: po usunięciu select(...) nie zostaje surowe client/clientLogo',
    async (_n, fn) => {
      fetchWithCache.mockResolvedValueOnce(null);
      await fn();
      const q = String(fetchWithCache.mock.calls[0][0]);
      expect(q).toContain('clientConsent == true => client, null');
      expect(bezBramek(q)).not.toMatch(/\bclient(Logo)?\b/);
    },
  );

  it.each(zapytania)('%s: każde client/clientLogo ma bramkę (po jednym kluczu)', async (_n, fn) => {
    fetchWithCache.mockResolvedValueOnce(null);
    await fn();
    const q = String(fetchWithCache.mock.calls[0][0]);
    expect(q.match(/"client":/g)).toHaveLength(1);
    expect(q.match(/"clientLogo":/g)).toHaveLength(1);
    expect(q.match(/select\(clientConsent == true/g)).toHaveLength(2);
  });

  it('sam test bramki łapie dopisane surowe pole (kontrola testu)', () => {
    const zly = '{ "klient": client, "client": select(clientConsent == true => client, null) }';
    expect(bezBramek(zly)).toMatch(/\bclient\b/);
  });
});

/**
 * MIX-1322 r4 (K2): bramka zgody fail-closed liczona z tekstu zapytania. Ewaluator zna tylko
 * formę `select(<pole> <op> <literał> => <wartość>, null)` z semantyką GROQ: porównanie z
 * brakującym polem albo null daje null, a `select` bierze gałąź wyłącznie przy wyniku `true`.
 * Inna forma zapytania = błąd testu (np. dopisanie `|| true` albo surowe `client`).
 */
describe('zgoda klienta — brak / false / null ukrywa nazwę i logo, tylko true pokazuje', () => {
  type Doc = Record<string, unknown>;
  const SELECT = /^select\((\w+) (==|!=) (true|false) => (\w+), null\)$/;

  /** `==` w GROQ: brak pola = null; null == null → true; różne typy → false. */
  const groqEq = (a: unknown, b: unknown): boolean => (a ?? null) === b;

  /** Wartość klucza `"pole": <wyrażenie>` z zapytania, policzona dla dokumentu. */
  const projectField = (q: string, key: string, doc: Doc): unknown => {
    const lines = q.split('\n').map((l) => l.trim().replace(/,$/, ''));
    const hits = lines.filter((l) => l.startsWith(`"${key}":`) || l === key);
    if (hits.length !== 1) throw new Error(`${key}: ${hits.length} projekcji`);
    const expr = hits[0].slice(`"${key}":`.length).trim();
    const m = SELECT.exec(expr);
    if (!m) throw new Error(`${key}: nieznana forma „${expr}”`);
    const [, field, op, lit, value] = m;
    const eq = groqEq(doc[field], lit === 'true');
    const cond = op === '==' ? eq : !eq;
    return cond === true ? (doc[value] ?? null) : null;
  };

  const DOC: Doc = { client: 'Firma Prywatna', clientLogo: { asset: { _ref: 'image-a-1x1-png' } } };
  const NEGATYWNE: Array<[string, Doc]> = [
    ['brak clientConsent', { ...DOC }],
    ['clientConsent = false', { ...DOC, clientConsent: false }],
    ['clientConsent = null', { ...DOC, clientConsent: null }],
  ];
  const zapytania: Array<[string, () => Promise<unknown>]> = [
    ['lista', () => caseStudyService.getCaseStudies()],
    ['po slugu', () => caseStudyService.getCaseStudyBySlug('x')],
  ];
  const queryOf = async (fn: () => Promise<unknown>) => {
    fetchWithCache.mockReset();
    fetchWithCache.mockResolvedValueOnce(null);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fn();
    return String(fetchWithCache.mock.calls[0][0]);
  };

  for (const [nazwa, fn] of zapytania) {
    it.each(NEGATYWNE)(`${nazwa}: %s → client i clientLogo = null`, async (_n, doc) => {
      const q = await queryOf(fn);
      expect(projectField(q, 'client', doc)).toBeNull();
      expect(projectField(q, 'clientLogo', doc)).toBeNull();
    });

    it(`${nazwa}: clientConsent = true → nazwa i logo`, async () => {
      const q = await queryOf(fn);
      const doc = { ...DOC, clientConsent: true };
      expect(projectField(q, 'client', doc)).toBe('Firma Prywatna');
      expect(projectField(q, 'clientLogo', doc)).toEqual(DOC.clientLogo);
    });
  }

  it('kontrola ewaluatora: odwrócona bramka przepuszcza nazwę, surowe pole = błąd', () => {
    const odwrocona = '"client": select(clientConsent != true => client, null)';
    expect(projectField(odwrocona, 'client', { ...DOC, clientConsent: false })).toBe(
      'Firma Prywatna',
    );
    // brak zgody przy „!= false”: null != false → true, nazwa by wyciekła
    const luzna = '"client": select(clientConsent != false => client, null)';
    expect(projectField(luzna, 'client', DOC)).toBe('Firma Prywatna');
    expect(() => projectField('client,', 'client', DOC)).toThrow(/nieznana forma/);
  });
});
