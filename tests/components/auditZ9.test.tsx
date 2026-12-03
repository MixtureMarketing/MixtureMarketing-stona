import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  AuditError,
  auditService,
  type AuditOgolny,
  type AuditResult,
} from '@/services/auditService';
import AuditStartNaZywo from '@/components/features/audit/AuditStartNaZywo';
import AuditPostep from '@/components/features/audit/steps/AuditPostep';
import AuditWynikOgolny from '@/components/features/audit/AuditWynikOgolny';
import AuditSzczegoly from '@/components/features/audit/AuditSzczegoly';
import {
  E1,
  E2,
  E3A,
  E3B,
  E4,
  E5,
  ETYKIETY_KROKOW,
  NAZWY_NAGLOWKOW,
  czesciowy,
  podziekowanie,
} from '@/components/features/audit/audytTeksty';
import {
  PROG_T6_S,
  komunikatBleduNaZywo,
  najwazniejszePoprawki,
  type SzczegolyKlienta,
} from '@/components/features/audit/audytNaZywo';

/**
 * MIX-2553 (Z9, spec MIX-1315 sekcja 5): ekrany E1, E2, E3a, E3b, E4, E5 audytu na żywo.
 * K1 treść i układ ekranów, P6 = C (bez porównania); K2 treści z jednego pliku (skan AST);
 * K3 axe 0 serious/critical na każdym ekranie (jsdom; kontrast w zrzutach przeglądarki);
 * K4 A11: `<title>` z HTML pokazany dosłownie, bez elementu i bez wykonania.
 */

const ROOT = resolve(__dirname, '../..');
const zrodlo = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

// ---------- K2: skan literałów ----------
/** Komponenty ekranów (i ich logika) — żaden nie może mieć własnej treści dla użytkownika. */
const PLIKI_EKRANOW = [
  'components/features/audit/AuditStartNaZywo.tsx',
  'components/features/audit/steps/AuditPostep.tsx',
  'components/features/audit/AuditWynikOgolny.tsx',
  'components/features/audit/AuditSzczegoly.tsx',
  'components/features/audit/audytNaZywo.ts',
  // MIX-2585 (K4, uwaga 3 weryfikatora MIX-2579): przycisk T15 (Z15) — treść tylko z audytTeksty.ts.
  'components/features/audit/AudytWejscie.tsx',
];
/** Atrybuty techniczne (nie treść): wartości pomijane. */
const ATRYBUTY_TECHNICZNE = new Set([
  'className',
  'key',
  'id',
  'htmlFor',
  'type',
  'name',
  'autoComplete',
  'inputMode',
  'autoCapitalize',
  'autoCorrect',
  'variant',
  'role',
  'aria-labelledby',
  'aria-live',
]);
/** Atrybuty czytane albo widziane przez człowieka: każda litera = naruszenie. */
const ATRYBUTY_TRESCI = new Set(['aria-label', 'placeholder', 'title', 'alt', 'aria-description']);
/** Wyjątki aria-only (K2): pusta — także etykiety dla czytnika są w audytTeksty.ts. */
const DOZWOLONE_ARIA: readonly string[] = [];

const DIAKRYTYKI = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
const ZDANIE = /[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+\s+\S/;

function atrybut(n: ts.Node): ts.JsxAttribute | null {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) return p;
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) return null;
  }
  return null;
}

/**
 * MIX-2585 r2 (K4, mutanty D5/D7 weryfikatora): literał wstawiony wprost jako dziecko JSX
 * (`{360}`, `{'Audyt'}`, także w `( )`, gałęzi `? :` i prawej stronie `&& || ??`) jest treścią
 * widoczną dla użytkownika, nawet bez litery i diakrytyku.
 */
function dzieckoJsx(n: ts.Node): boolean {
  let c: ts.Node = n;
  for (let p = n.parent; p; c = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p)) continue;
    if (ts.isConditionalExpression(p) && p.condition !== c) continue;
    if (
      ts.isBinaryExpression(p) &&
      p.right === c &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(p.operatorToken.kind)
    )
      continue;
    return ts.isJsxExpression(p) && (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent));
  }
  return false;
}

/**
 * Wyjątki: liczby i znaki w JSX, które nie są treścią dla użytkownika (plik + tekst + powód).
 * MIX-2585 r2: pusta — w plikach ekranów nie ma takich miejsc; każdy nowy wpis wymaga powodu.
 */
const DOZWOLONE_ZNAKI_JSX: readonly { plik: string; tekst: string; powod: string }[] = [];
const dozwolonyZnak = (plik: string, tekst: string) =>
  DOZWOLONE_ZNAKI_JSX.some((w) => w.plik === plik && w.tekst === tekst);

function literalyTresci(plik: string, kod: string): string[] {
  const sf = ts.createSourceFile(plik, kod, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const sprawdz = (n: ts.Node, tekst: string) => {
    if (ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent)) return;
    if (ts.isExternalModuleReference(n.parent)) return;
    if (ts.isCallExpression(n.parent) && n.parent.expression.kind === ts.SyntaxKind.ImportKeyword)
      return;
    const a = atrybut(n);
    const nazwa = a ? a.name.getText(sf) : '';
    if (a && (ATRYBUTY_TECHNICZNE.has(nazwa) || nazwa.startsWith('data-'))) return;
    if (DOZWOLONE_ARIA.includes(tekst)) return;
    if (a && ATRYBUTY_TRESCI.has(nazwa) && /\p{L}/u.test(tekst)) out.push(tekst);
    else if (DIAKRYTYKI.test(tekst) || ZDANIE.test(tekst)) out.push(tekst);
  };
  const idz = (n: ts.Node) => {
    if (ts.isJsxText(n)) {
      // MIX-2585 r2: także cyfry (`<span>60</span>`), nie tylko litery.
      const t = n.text.trim();
      if (/[\p{L}\p{N}]/u.test(t) && !dozwolonyZnak(plik, t)) out.push(t);
    } else if (ts.isNumericLiteral(n) || ts.isBigIntLiteral(n)) {
      if (dzieckoJsx(n) && !dozwolonyZnak(plik, n.text)) out.push(n.text);
    } else if (
      (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) &&
      dzieckoJsx(n) &&
      /[\p{L}\p{N}]/u.test(n.text)
    ) {
      if (!dozwolonyZnak(plik, n.text)) out.push(n.text);
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      sprawdz(n, n.text);
    } else if (ts.isTemplateExpression(n)) {
      sprawdz(n, [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' '));
    }
    ts.forEachChild(n, idz);
  };
  idz(sf);
  return out;
}

describe('K2: widoczne treści tylko z audytTeksty.ts', () => {
  it.each(PLIKI_EKRANOW)('%s: zero literałów treści', (p) => {
    expect(literalyTresci(p, zrodlo(p))).toEqual([]);
  });

  it('skaner łapie tekst w JSX, w atrybucie aria i w zwykłym napisie (kontrola skanera)', () => {
    const kod = `const A = () => (<div aria-label="Wynik"><p>Sprawdź stronę</p><b>{'Pomiar w toku'}</b><i className="text-sm font-bold">{x}</i></div>);`;
    expect(literalyTresci('x.tsx', kod)).toEqual(['Wynik', 'Sprawdź stronę', 'Pomiar w toku']);
  });

  it('MIX-2585 r2: skaner łapie liczby i krótkie napisy wstawione w JSX (mutanty D1–D7)', () => {
    const kod = `const A = () => (<p><span>60</span><small>{360}</small><b>{'Audyt'}</b><i>{'(60 s)'}</i>{x ? 7 : null}{ok && \`2\`}<u>{(5)}</u></p>);`;
    expect(literalyTresci('x.tsx', kod)).toEqual(['60', '360', 'Audyt', '(60 s)', '7', '2', '5']);
  });

  it('MIX-2585 r2: liczby i napisy techniczne (atrybuty, warunki, wywołania) nie są treścią', () => {
    const kod = `const A = () => (<div tabIndex={-1} className="py-8 md:py-10" style={{ zIndex: 20 }} data-x="1">{n > 3 ? <b>{x}</b> : null}{f(2)}{arr[0]}{' '}</div>);`;
    expect(literalyTresci('x.tsx', kod)).toEqual([]);
  });

  it('T1–T6, T9–T16 są w pliku treści (T7, T8 usunięte, P6 = C)', () => {
    const t = zrodlo('components/features/audit/audytTeksty.ts');
    for (const s of [
      E1.naglowek,
      E1.podtytul,
      E1.przycisk,
      E2.dlugo,
      E3A.zacheta,
      E3A.czegoNieNaglowek,
      E4.naglowek,
      E4.przycisk,
      E5.limit,
    ])
      expect(t).toContain(s);
    expect(t).not.toMatch(/Twoja strona obok naszej|Nasza strona: pomiar/);
  });
});

// ---------- fikstury ----------
const OGOLNY: AuditOgolny = {
  client: { url: 'https://sklep.pl/', total_score: 72 },
  audit_id: 'ab'.repeat(32),
};

function szczegoly(nad: Partial<SzczegolyKlienta> = {}): AuditResult {
  const client = {
    url: 'https://sklep.pl/',
    total_score: 72,
    metrics: {
      lcp_value: 3.1,
      speed_score: 41,
      scores: { performance: 41, accessibility: 88, seo: 92, best_practices: 70 },
      opportunities: [
        { id: 'uses-optimized-images', title: 'Efficiently encode images', savings: 2100 },
        { id: 'render-blocking-resources', title: 'Eliminate render-blocking', savings: 900 },
      ],
    },
    seo: { title: 'Sklep z rowerami — Rzeszów', h1: null, description: null },
    security_headers: {
      hsts: 'ok',
      csp: 'brak',
      x_content_type_options: 'ok',
      referrer_policy: 'zly',
      permissions_policy: 'brak',
      ochrona_ramek: 'ok',
      przekierowanie_https: 'nie_zmierzono',
    },
    ...nad,
  };
  return { client } as unknown as AuditResult;
}

const e1 = (error: string | null = null) =>
  render(
    <AuditStartNaZywo
      url=""
      setUrl={() => {}}
      companyName=""
      setCompanyName={() => {}}
      onSubmit={(e) => e.preventDefault()}
      error={error}
    />,
  );

const e3a = (ogolny: AuditOgolny = OGOLNY, blad: string | null = null) =>
  render(
    <AuditWynikOgolny
      ogolny={ogolny}
      email=""
      setEmail={() => {}}
      telefon=""
      setTelefon={() => {}}
      zgoda={false}
      setZgoda={() => {}}
      onSubmit={(e) => e.preventDefault()}
      wysylanie={false}
      blad={blad}
    />,
  );

const e3b = (data: AuditResult = szczegoly()) =>
  render(<AuditSzczegoly data={data} email="jan@firma.pl" onReset={() => {}} />);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------- K1: ekrany ----------
describe('E1 start', () => {
  it('T1–T4, pole z placeholderem, przycisk ≥ 48 px, komputer: pole i przycisk w rzędzie', () => {
    const { container } = e1();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(E1.naglowek);
    expect(screen.getByText(E1.podtytul)).toBeTruthy();
    const pole = screen.getByLabelText(E1.etykietaAdresu) as HTMLInputElement;
    expect(pole.placeholder).toBe(E1.placeholderAdresu);
    const btn = screen.getByRole('button', { name: E1.przycisk });
    expect(btn.className).toMatch(/\bmin-h-12\b/);
    expect(btn.className).toMatch(/\bw-full\b/);
    expect(pole.parentElement?.parentElement?.className).toMatch(/flex-col lg:flex-row/);
    expect(screen.getByTestId('e1-t4').textContent).toContain(E1.drobny);
    expect(screen.getByRole('link', { name: E1.linkPolityki }).getAttribute('href')).toBe(
      E1.adresPolityki,
    );
    expect(container.querySelector('details summary')?.textContent).toBe(E1.gdzieWGoogle);
  });

  it('E5: błąd jako alert nad formularzem', () => {
    e1(E5.limit);
    expect(screen.getByRole('alert').textContent?.trim()).toBe(E5.limit);
  });
});

describe('E5 komunikaty', () => {
  it.each([
    [400, E5.zlyAdres],
    [422, E5.zlyAdres],
    [429, E5.limit],
    [503, E5.googleNieOdpowiedzial],
    [403, E5.weryfikacja],
    [0, E5.siec],
    [500, E5.inny],
  ])('status %i', (status, tekst) => {
    expect(
      komunikatBleduNaZywo(new AuditError(status, 'Invalid URL — blocked host 10.0.0.1')),
    ).toBe(tekst);
  });

  it('(−) odmowa ochrony (400 z powodem z serwera) = ten sam tekst co zły adres, bez powodu', () => {
    const t = komunikatBleduNaZywo(new AuditError(400, 'private address A2'));
    expect(t).toBe(E5.zlyAdres);
    expect(t).not.toMatch(/private|A2/);
  });
});

describe('E2 pomiar', () => {
  it('licznik od 0; T6 dopiero od 25 s (24 s jeszcze nie)', () => {
    vi.useFakeTimers();
    render(<AuditPostep targetUrl="https://sklep.pl" kroki={[]} />);
    expect(screen.getByTestId('licznik-sekund').textContent).toMatch(/0 s$/);
    act(() => vi.advanceTimersByTime(24_000));
    expect(screen.getByTestId('licznik-sekund').textContent).toMatch(/24 s$/);
    expect(screen.queryByTestId('e2-t6')).toBeNull();
    expect(screen.queryByText(E2.dlugo)).toBeNull();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByTestId('e2-t6').textContent).toBe(E2.dlugo);
    expect(PROG_T6_S).toBe(25);
  });

  it('kroki w kolejności ukończenia (T5), „Co sprawdzamy i po co” z 3 zdaniami', () => {
    render(
      <AuditPostep
        targetUrl="https://sklep.pl"
        kroki={[
          { step: 'maps', status: 'ok', elapsed_ms: 1200 },
          { step: 'pre_psi', status: 'ok', elapsed_ms: 1500 },
        ]}
      />,
    );
    const ukonczone = within(screen.getByTestId('kroki-ukonczone')).getAllByRole('listitem');
    expect(ukonczone.map((li) => li.getAttribute('data-krok'))).toEqual(['maps', 'pre_psi']);
    expect(ukonczone[0].textContent).toContain(ETYKIETY_KROKOW.maps);
    const poCo = screen.getByTestId('e2-po-co');
    expect(within(poCo).getAllByRole('listitem')).toHaveLength(3);
    expect(within(poCo).getByRole('heading').textContent).toBe(E2.poCoNaglowek);
  });
});

describe('E3a wynik ogólny + E4', () => {
  it('jedna liczba z kolorem, T16, T9 widoczne bez e-maila; E4 z T11, T12, zgodą pustą', () => {
    e3a();
    expect(screen.getByTestId('wynik-ogolny').textContent).toBe('72');
    expect(screen.getByTestId('wynik-ogolny').getAttribute('data-kolor')).toBe('zolty');
    expect(screen.getByTestId('e3a-t16').textContent).toBe(E3A.zacheta);
    const t9 = screen.getByTestId('e3a-t9');
    expect(within(t9).getByRole('heading').textContent).toBe(E3A.czegoNieNaglowek);
    expect(within(t9).getAllByRole('listitem')).toHaveLength(E3A.czegoNie.length);
    expect(screen.getByText(E4.naglowek)).toBeTruthy();
    expect(screen.getByRole('button', { name: E4.przycisk })).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: E4.zgoda }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.queryByTestId('szczegoly')).toBeNull();
  });

  it('T10 przy wyniku częściowym', () => {
    e3a({ client: { total_score: 60, partial: true, unavailable: ['scrape'] } });
    expect(screen.getByTestId('e3a-t10').textContent).toBe(czesciowy(['treść strony']));
  });

  it('(−) P6 = C: `mm` w odpowiedzi nie daje porównania', () => {
    const { container } = e3a({
      ...OGOLNY,
      mm: { total_score: 97, zmierzono: '2026-12-01T04:00:00Z', nieaktualny: false },
    });
    expect(container.textContent).not.toMatch(/mixturemarketing|97/);
    expect(container.querySelectorAll('[role="img"]')).toHaveLength(1);
  });
});

describe('E3b szczegóły', () => {
  it('T13, 4 kafelki z wynikiem odwiedzającego i kolorem, 7 nagłówków, 3 poprawki', () => {
    const { container } = e3b();
    expect(screen.getByTestId('e3b-t13').textContent).toBe(podziekowanie('jan@firma.pl'));
    const kafelki = screen.getAllByTestId('e3b-kafelek');
    expect(kafelki.map((k) => k.getAttribute('data-kategoria'))).toEqual([
      E3B.szybkosc,
      E3B.dostepnosc,
      E3B.bezpieczenstwo,
      E3B.seo,
    ]);
    const wyniki = screen.getAllByTestId('e3b-wynik');
    expect(wyniki.map((w) => w.textContent)).toEqual(['41', '88', '43', '92']);
    expect(wyniki.map((w) => w.getAttribute('data-kolor'))).toEqual([
      'czerwony',
      'zolty',
      'czerwony',
      'zielony',
    ]);
    const naglowki = within(screen.getByTestId('e3b-naglowki')).getAllByRole('listitem');
    expect(naglowki).toHaveLength(7);
    expect(naglowki.map((n) => n.getAttribute('data-stan'))).toEqual([
      'ok',
      'brak',
      'ok',
      'zly',
      'brak',
      'ok',
      'nie_zmierzono',
    ]);
    expect(naglowki[0].textContent).toContain(NAZWY_NAGLOWKOW.hsts);
    const poprawki = within(screen.getByTestId('e3b-poprawki')).getAllByRole('listitem');
    expect(poprawki).toHaveLength(3);
    expect(poprawki[0].textContent).toBe('Obrazy ważą za dużo — strona ładuje się o 2,1 s dłużej.');
    // P6 = C: bez kolumny „nasz wynik”.
    expect(container.textContent).not.toMatch(/mixturemarketing/i);
    // Obcy tekst z PSI (angielski tytuł) nie trafia na ekran.
    expect(container.textContent).not.toMatch(/Efficiently encode images/);
  });

  it('poprawki: szybkość wg oszczędności, potem braki nagłówków; bez danych = pusta lista', () => {
    const c = szczegoly().client as SzczegolyKlienta;
    expect(najwazniejszePoprawki(c)).toHaveLength(3);
    expect(najwazniejszePoprawki(c)[2]).toMatch(/CSP/);
    expect(najwazniejszePoprawki({} as SzczegolyKlienta)).toEqual([]);
  });

  it('(−) brak nagłówków (scrape nieudany): Bezpieczeństwo „—”, pozycje „nie zmierzono”', () => {
    e3b(szczegoly({ security_headers: null }));
    expect(screen.getAllByTestId('e3b-wynik')[2].textContent).toBe('—');
    const naglowki = within(screen.getByTestId('e3b-naglowki')).getAllByRole('listitem');
    expect(naglowki.every((n) => n.getAttribute('data-stan') === 'nie_zmierzono')).toBe(true);
  });
});

// ---------- K4: A11 ----------
describe('A11: `<title>` z kodem HTML pokazany dosłownie, bez wykonania', () => {
  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).__xss;
  });

  it.each([
    '<img src=x onerror=alert(1)>',
    '<script>window.__xss=1</script>',
    '<svg onload="window.__xss=1"></svg><b>x</b>',
  ])('tytuł %s', async (tytul) => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    const { container } = e3b(szczegoly({ seo: { title: tytul, h1: null, description: null } }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const tekst = screen.getByTestId('e3b-tytul-tekst');
    expect(tekst.textContent).toBe(tytul);
    expect(tekst.children).toHaveLength(0);
    // (svg ikon lucide są legalne; z tytułu nie może powstać żaden element ani atrybut zdarzenia)
    expect(container.querySelector('img, script, b, [onerror], [onload]')).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    expect((window as unknown as Record<string, unknown>).__xss).toBeUndefined();
  });

  it('moduł audytu bez dangerouslySetInnerHTML i innerHTML', () => {
    for (const p of [
      ...PLIKI_EKRANOW,
      'components/features/audit/AuditWizard.tsx',
      'components/features/audit/audytTeksty.ts',
    ])
      expect(zrodlo(p)).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML/,
      );
  });
});

// ---------- K3: axe ----------
async function powazne(el: Element): Promise<string[]> {
  const r = await axe.run(el, { resultTypes: ['violations'] });
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

describe('K3: axe 0 serious/critical na każdym ekranie (jsdom)', () => {
  it.each([
    ['E1', () => e1()],
    ['E5', () => e1(E5.zlyAdres)],
    [
      'E2',
      () =>
        render(
          <AuditPostep
            targetUrl="https://sklep.pl"
            kroki={[{ step: 'html', status: 'ok', elapsed_ms: 900 }]}
          />,
        ),
    ],
    ['E3a+E4', () => e3a()],
    [
      'E4 błąd',
      () => e3a(OGOLNY, 'Wynik audytu wygasł albo nie istnieje. Sprawdź stronę jeszcze raz.'),
    ],
    ['E3b', () => e3b()],
  ])('%s', async (_n, pokaz) => {
    const { container } = pokaz();
    expect(await powazne(container)).toEqual([]);
  });
});

// ---------- przepływ w kreatorze ----------
vi.mock('@/components/features/contact/TurnstileWidget', async () => {
  const R = await import('react');
  return {
    default: R.forwardRef((_p: unknown, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({
        getToken: () => Promise.resolve('tok'),
        reset: () => {},
        prepare: () => {},
      }));
      return null;
    }),
  };
});

describe('kreator za flagą: E1 → E5 przy limicie', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('flaga wł.: E1 nowy; 429 → T14 w E1', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(auditService, 'runAudit').mockRejectedValue(new AuditError(429, 'Too many'));
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    const { container } = render(<AuditWizard />);
    expect(screen.getByTestId('ekran-e1')).toBeTruthy();
    const pole = container.querySelector('input[type="url"]') as HTMLInputElement;
    fireEvent.change(pole, { target: { value: 'https://sklep.pl' } });
    fireEvent.submit(pole.closest('form') as HTMLFormElement);
    expect((await screen.findByRole('alert')).textContent?.trim()).toBe(E5.limit);
  });

  it('flaga wył.: dawny formularz, bez E1 na żywo', async () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '');
    const { default: AuditWizard } = await import('@/components/features/audit/AuditWizard');
    render(<AuditWizard />);
    expect(screen.queryByTestId('ekran-e1')).toBeNull();
  });
});
