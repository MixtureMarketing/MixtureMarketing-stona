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

/** Metody, które zamieniają odbiorcę na napis bez zmiany cyfr (`(60).toFixed(0)` = "60"). */
const METODY_NA_NAPIS = new Set([
  'toString',
  'toFixed',
  'toLocaleString',
  'toPrecision',
  'padStart',
  'padEnd',
  'concat',
  'trim',
]);
/** Metody tablicy, których wynik (elementy) trafia do JSX (`{[30, 60].map(...)}`). */
const METODY_TABLICY = new Set(['map', 'flatMap', 'join', 'concat', 'slice', 'filter', 'reverse']);
/** Zdejmuje nawiasy, `as`, `satisfies`, `<T>x` i `!` (publiczne API TS nie ma skipOuterExpressions). */
function zdejmij(e: ts.Expression): ts.Expression {
  let x = e;
  while (
    ts.isParenthesizedExpression(x) ||
    ts.isAsExpression(x) ||
    ts.isSatisfiesExpression(x) ||
    ts.isTypeAssertionExpression(x) ||
    ts.isNonNullExpression(x)
  )
    x = x.expression;
  return x;
}
const napisowy = (e: ts.Expression): boolean => {
  const x = zdejmij(e);
  return (
    ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x) || ts.isTemplateExpression(x)
  );
};
const wywolanieMetody = (p: ts.Node, nazwy: Set<string>, odbiorca: ts.Node) =>
  ts.isPropertyAccessExpression(p) &&
  p.expression === odbiorca &&
  nazwy.has(p.name.text) &&
  ts.isCallExpression(p.parent) &&
  p.parent.expression === p;

type Cel = { gdzie: 'dziecko' } | { gdzie: 'atrybut'; nazwa: string };

/**
 * MIX-2585 r2 (K4, mutanty D5/D7 weryfikatora): literał wstawiony wprost jako dziecko JSX
 * (`{360}`, `{'Audyt'}`, także w `( )`, gałęzi `? :` i prawej stronie `&& || ??`) jest treścią
 * widoczną dla użytkownika, nawet bez litery i diakrytyku.
 * MIX-2733 (A1–A6 weryfikatora MIX-2585): także pod `-`/`+` jednoargumentowym, `as`,
 * `satisfies`, `!`, w `${}` szablonu, w konkatenacji z napisem, w `String()`/`Number()`,
 * jako odbiorca `.toString()`/`.toFixed()`… i jako element tablicy pod `.map()`/`.join()`.
 * Zwraca miejsce, do którego trafia wartość: dziecko JSX, atrybut (nazwa) albo nic.
 */
function celLiteralu(n: ts.Node): Cel | null {
  let c: ts.Node = n;
  let p: ts.Node | undefined = n.parent;
  const wyzej = (nowe: ts.Node) => {
    c = nowe;
    p = nowe.parent;
  };
  while (p) {
    const operatorPrawy =
      ts.isBinaryExpression(p) &&
      p.right === c &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(p.operatorToken.kind);
    // A5: {60 + ''}, {'' + 60}, {60 + ' s'} — konkatenacja z napisem (nie arytmetyka n + 1).
    const konkatenacja =
      ts.isBinaryExpression(p) &&
      p.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      (napisowy(p.left) || napisowy(p.right));
    if (
      ts.isParenthesizedExpression(p) ||
      (ts.isConditionalExpression(p) && p.condition !== c) ||
      operatorPrawy ||
      konkatenacja ||
      // A1: {-60}, {+60}
      (ts.isPrefixUnaryExpression(p) &&
        [ts.SyntaxKind.MinusToken, ts.SyntaxKind.PlusToken].includes(p.operator)) ||
      // A6: {60 as number}, {60 satisfies number}, {<number>60}, {x!}
      ts.isAsExpression(p) ||
      ts.isSatisfiesExpression(p) ||
      ts.isTypeAssertionExpression(p) ||
      ts.isNonNullExpression(p) ||
      // A2: {String(60)}, {Number('60')}
      (ts.isCallExpression(p) &&
        p.arguments.some((a) => a === c) &&
        ts.isIdentifier(p.expression) &&
        ['String', 'Number'].includes(p.expression.text))
    ) {
      wyzej(p);
      continue;
    }
    // A4: {`${60} s`}
    if (ts.isTemplateSpan(p) && p.expression === c) {
      wyzej(p.parent);
      continue;
    }
    // (60).toFixed(0), '60'.padStart(3)
    if (wywolanieMetody(p, METODY_NA_NAPIS, c)) {
      wyzej(p.parent);
      continue;
    }
    // A3: {[30, 60].map((n) => <span key={n}>{n}</span>)}, {[30, 60].join(' / ')}, {[30, 60]}
    if (ts.isArrayLiteralExpression(p)) {
      if (wywolanieMetody(p.parent, METODY_TABLICY, p)) wyzej(p.parent.parent);
      else wyzej(p);
      continue;
    }
    if (ts.isJsxExpression(p)) {
      if (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent)) return { gdzie: 'dziecko' };
      if (ts.isJsxAttribute(p.parent)) return { gdzie: 'atrybut', nazwa: p.parent.name.getText() };
    }
    return null;
  }
  return null;
}
const dzieckoJsx = (n: ts.Node) => celLiteralu(n)?.gdzie === 'dziecko';
/** A7/A8 i `title={60}`: wartość trafia do atrybutu czytanego przez człowieka. */
const wAtrybucieTresci = (n: ts.Node) => {
  const cel = celLiteralu(n);
  return cel?.gdzie === 'atrybut' && ATRYBUTY_TRESCI.has(cel.nazwa);
};

/** Literał z treścią (cyfra albo litera), także po zdjęciu `-`, `as`, nawiasów i w tablicy. */
function literalTresci(e: ts.Expression | undefined): string | null {
  if (!e) return null;
  const x = zdejmij(e);
  if (ts.isNumericLiteral(x) || ts.isBigIntLiteral(x)) return x.text;
  if (ts.isPrefixUnaryExpression(x) && ts.isNumericLiteral(zdejmij(x.operand))) return x.getText();
  if (
    (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) &&
    /[\p{L}\p{N}]/u.test(x.text)
  )
    return x.text;
  if (ts.isTemplateExpression(x)) return x.getText();
  if (ts.isArrayLiteralExpression(x)) {
    const el = x.elements.map((y) => literalTresci(y)).filter((y): y is string => y !== null);
    return el.length ? el.join(', ') : null;
  }
  return null;
}

/**
 * MIX-2733 (A9: `const SEK = 60` + `{SEK}`): stała z literałem w TYM SAMYM pliku, użyta jako
 * dziecko JSX albo w atrybucie treści. Zasięg: najbliższa deklaracja nazwy (parametr funkcji
 * przesłania stałą). Stałe importowane (np. z audytTeksty.ts) nie są tu rozwiązywane: plik
 * treści jest dozwolonym źródłem, a audytNaZywo.ts sam jest skanowany (patrz raport MIX-2733).
 */
function stalaZLiteralem(id: ts.Identifier): ts.VariableDeclaration | null {
  const nazwa = id.text;
  const wiaze = (b: ts.BindingName): boolean =>
    ts.isIdentifier(b)
      ? b.text === nazwa
      : b.elements.some((e) => !ts.isOmittedExpression(e) && wiaze(e.name));
  for (let p: ts.Node | undefined = id.parent; p; p = p.parent) {
    if (ts.isFunctionLike(p) && p.parameters.some((q) => wiaze(q.name))) return null;
    if (ts.isBlock(p) || ts.isSourceFile(p) || ts.isModuleBlock(p)) {
      for (const s of p.statements) {
        if (!ts.isVariableStatement(s)) continue;
        for (const d of s.declarationList.declarations) {
          if (!wiaze(d.name)) continue;
          const stala = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
          return stala && ts.isIdentifier(d.name) && literalTresci(d.initializer) !== null
            ? d
            : null;
        }
      }
    }
  }
  return null;
}

/**
 * Wyjątki: liczby i znaki w JSX, które nie są treścią dla użytkownika (plik + tekst + powód).
 * MIX-2585 r2: pusta — w plikach ekranów nie ma takich miejsc; każdy nowy wpis wymaga powodu.
 * MIX-2733: wpis z pustym (albo z samych spacji) `powod` niczego nie zwalnia i czerwieni test listy.
 */
type WyjatekZnaku = { plik: string; tekst: string; powod: string };
const DOZWOLONE_ZNAKI_JSX: readonly WyjatekZnaku[] = [];
const wyjatekWazny = (w: WyjatekZnaku) => w.powod.trim().length > 0;
const dozwolonyZnak = (
  plik: string,
  tekst: string,
  lista: readonly WyjatekZnaku[] = DOZWOLONE_ZNAKI_JSX,
) => lista.some((w) => wyjatekWazny(w) && w.plik === plik && w.tekst === tekst);

function literalyTresci(
  plik: string,
  kod: string,
  wyjatki: readonly WyjatekZnaku[] = DOZWOLONE_ZNAKI_JSX,
): string[] {
  const sf = ts.createSourceFile(plik, kod, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const dodaj = (t: string) => {
    if (!dozwolonyZnak(plik, t, wyjatki)) out.push(t);
  };
  const sprawdz = (n: ts.Node, tekst: string) => {
    if (ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent)) return;
    if (ts.isExternalModuleReference(n.parent)) return;
    if (ts.isCallExpression(n.parent) && n.parent.expression.kind === ts.SyntaxKind.ImportKeyword)
      return;
    const a = atrybut(n);
    const nazwa = a ? a.name.getText(sf) : '';
    if (a && (ATRYBUTY_TECHNICZNE.has(nazwa) || nazwa.startsWith('data-'))) return;
    if (DOZWOLONE_ARIA.includes(tekst)) return;
    // MIX-2733 (A7/A8): w atrybucie treści także same cyfry (`title="60"`, `aria-label="60"`).
    if (a && ATRYBUTY_TRESCI.has(nazwa) && /[\p{L}\p{N}]/u.test(tekst)) out.push(tekst);
    else if (DIAKRYTYKI.test(tekst) || ZDANIE.test(tekst)) out.push(tekst);
  };
  const idz = (n: ts.Node) => {
    if (ts.isJsxText(n)) {
      // MIX-2585 r2: także cyfry (`<span>60</span>`), nie tylko litery.
      const t = n.text.trim();
      if (/[\p{L}\p{N}]/u.test(t)) dodaj(t);
    } else if (ts.isNumericLiteral(n) || ts.isBigIntLiteral(n)) {
      if (dzieckoJsx(n) || wAtrybucieTresci(n)) dodaj(n.text);
    } else if (
      (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) &&
      dzieckoJsx(n) &&
      /[\p{L}\p{N}]/u.test(n.text)
    ) {
      dodaj(n.text);
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      sprawdz(n, n.text);
    } else if (ts.isTemplateExpression(n)) {
      const tekst = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ');
      // MIX-2733 (A4): szablon jako dziecko JSX z cyfrą albo literą w części stałej (`${x} s`).
      if (dzieckoJsx(n) && /[\p{L}\p{N}]/u.test(tekst)) dodaj(tekst.trim());
      else sprawdz(n, tekst);
    } else if (
      ts.isIdentifier(n) &&
      !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) &&
      (dzieckoJsx(n) || wAtrybucieTresci(n))
    ) {
      // MIX-2733 (A9): stała z literałem z tego pliku wstawiona do JSX.
      const d = stalaZLiteralem(n);
      if (d) dodaj(`${n.text}=${literalTresci(d.initializer)}`);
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

  // MIX-2733 (uwaga 1 weryfikatora MIX-2585): formy A1–A9, które przechodziły skaner.
  const ekran = (jsx: string, przed = '') => `${przed}\nconst A = () => (<p>${jsx}</p>);`;
  it.each([
    ['A1 liczba pod minusem', ekran('{-60}'), ['60']],
    ['A1 liczba pod plusem', ekran('{+60}'), ['60']],
    ['A2 String()', ekran('{String(60)}'), ['60']],
    ['A2 Number()', ekran(`{Number('60')}`), ['60']],
    ['A2 .toFixed() na literale', ekran('{(60).toFixed(0)}'), ['60']],
    [
      'A3 .map po tablicy liczb',
      ekran('{[30, 60].map((n) => <span key={n}>{n}</span>)}'),
      ['30', '60'],
    ],
    ['A3 .join po tablicy liczb', ekran(`{[30, 60].join(' / ')}`), ['30', '60']],
    ['A3 tablica wprost', ekran('{[30, 60]}'), ['30', '60']],
    ['A4 szablon z ${}', ekran('{`${60} s`}'), ['s', '60']],
    ['A4 szablon z samą liczbą w ${}', ekran('{`${60}`}'), ['60']],
    ['A5 konkatenacja z pustym napisem', ekran(`{60 + ''}`), ['60']],
    ['A5 napis + liczba', ekran(`{'' + 60}`), ['60']],
    ['A6 as', ekran('{60 as number}'), ['60']],
    ['A6 satisfies', ekran('{60 satisfies number}'), ['60']],
    ['A7 title', ekran('<i title="60" />'), ['60']],
    ['A7 title w klamrach', ekran('<i title={60} />'), ['60']],
    ['A8 aria-label', ekran('<i aria-label="60" />'), ['60']],
    ['A8 aria-label z szablonu', ekran('<i aria-label={`${60}`} />'), ['60']],
    ['A9 stała liczbowa poza JSX', ekran('{SEK}', 'const SEK = 60;'), ['SEK=60']],
    ['A9 stała napisowa poza JSX', ekran('{SEK}', `const SEK = '60 s';`), ['SEK=60 s']],
    ['A9 stała w szablonie', ekran('{`${SEK}`}', 'const SEK = 60;'), ['SEK=60']],
    ['A9 stała w aria-label', ekran('<i aria-label={SEK} />', 'const SEK = 60;'), ['SEK=60']],
    [
      'A9 stała w ciele komponentu',
      'const A = () => { const SEK = -60; return <p>{SEK}</p>; };',
      ['SEK=-60'],
    ],
  ] as const)('MIX-2733: skaner łapie %s', (_n, kod, oczekiwane) => {
    expect(literalyTresci('x.tsx', kod)).toEqual(oczekiwane);
  });

  it.each([
    ['arytmetyka (wartość liczona, nie literał)', ekran('{i + 1}{n - 1}{n * 2}')],
    ['dowolna funkcja (nie zamiana na napis)', ekran('{f(2)}{x.toFixed(1)}{fmt(60)}')],
    [
      'stała techniczna w className i style',
      ekran('<i className={K} style={{ width: S }} />', `const K = 'text-sm'; const S = 60;`),
    ],
    ['parametr przesłania stałą', ekran('{[a, b].map((n) => <b key={n}>{n}</b>)}', 'const n = 5;')],
    ['stała bez literału i let', ekran('{T}{L}', 'const T = E1.naglowek; let L = 60;')],
    [
      'tablica pod .join w atrybucie technicznym',
      ekran('<i data-x={[1, 2].join()} key={[3].join()} />'),
    ],
    ['liczba w indeksie, warunku i props', ekran('{arr[0]}{n > 3 ? null : null}<K numer={2} />')],
  ])('MIX-2733: bez fałszywego alarmu: %s', (_n, kod) => {
    expect(literalyTresci('x.tsx', kod)).toEqual([]);
  });

  it('MIX-2733: DOZWOLONE_ZNAKI_JSX — niepusty powód w każdym wpisie; pusty niczego nie zwalnia', () => {
    for (const w of DOZWOLONE_ZNAKI_JSX) expect(wyjatekWazny(w), `${w.plik} ${w.tekst}`).toBe(true);
    const kod = ekran('<span>60</span>');
    const z = (powod: string) => [{ plik: 'x.tsx', tekst: '60', powod }];
    expect(literalyTresci('x.tsx', kod, z('jednostka techniczna, nie treść'))).toEqual([]);
    expect(literalyTresci('x.tsx', kod, z(''))).toEqual(['60']);
    expect(literalyTresci('x.tsx', kod, z('   '))).toEqual(['60']);
    expect(wyjatekWazny({ plik: 'x.tsx', tekst: '60', powod: '' })).toBe(false);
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
