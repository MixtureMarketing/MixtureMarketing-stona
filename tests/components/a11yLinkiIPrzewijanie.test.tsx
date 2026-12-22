// MIX-3984: dwie usterki z pomiaru axe na produkcji (22.12) i strażnik, żeby nie wróciły gdzie indziej.
//  1. link-in-text-block: link w zdaniu odróżniał się od tekstu samym kolorem -> TextLink
//  2. scrollable-region-focusable: przewijanej tabeli nie dało się dosięgnąć z klawiatury -> ScrollRegion
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { describe, it, expect, vi } from 'vitest';
import { ModalProvider } from '../../context/ModalContext';
import { NotificationProvider } from '../../context/NotificationContext';
import TextLink from '../../components/common/TextLink';
import AgencjaInteraktywnaRzeszow from '../../components/pages/AgencjaInteraktywnaRzeszow';
import PythonArticle from '../../components/articles/PythonArticle';
import CiCdArticle from '../../components/articles/CiCdArticle';
import { PipelineVisual } from '../../components/articles/visuals/CiCdVisuals';
import { PYTHON_ARTICLE_CONTENT } from '../../data/content/articles/python';
import { CICD_ARTICLE_CONTENT } from '../../data/content/articles/cicd';

vi.mock('../../utils/analytics', () => ({ trackEvent: vi.fn() }));

const renderPage = (Page: React.ComponentType) =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <NotificationProvider>
          <ModalProvider>
            <Page />
          </ModalProvider>
        </NotificationProvider>
      </MemoryRouter>
    </HelmetProvider>,
  );

describe('link w zdaniu jest podkreślony na stałe (axe: link-in-text-block)', () => {
  it('TextLink: podkreślenie bez najechania, klasy i atrybuty z miejsca użycia zostają', () => {
    render(
      <MemoryRouter>
        <TextLink to="/x/" className="text-secondary" title="opis">
          tekst
        </TextLink>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'tekst' });
    expect(link).toHaveClass('underline', 'text-secondary');
    expect(link).toHaveAttribute('href', '/x/');
    expect(link).toHaveAttribute('title', 'opis');
  });

  it('/agencja-interaktywna-rzeszow/: „gabinety medyczne”', () => {
    renderPage(AgencjaInteraktywnaRzeszow);
    const link = screen.getByRole('link', { name: 'gabinety medyczne' });
    expect(link).toHaveAttribute('href', '/branza/medycyna/');
    expect(link).toHaveClass('underline', 'text-secondary');
  });
});

describe('przewijana tabela w artykule ma fokus i nazwę (axe: scrollable-region-focusable)', () => {
  it.each([
    ['python-django', PythonArticle, PYTHON_ARTICLE_CONTENT.comparison.title],
    ['ci-cd', CiCdArticle, CICD_ARTICLE_CONTENT.comparison.title],
  ])('%s', (_name, Article, title) => {
    renderPage(Article);
    const region = screen.getByRole('region', { name: `Tabela porównawcza: ${title}` });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveClass('overflow-x-auto');
    expect(within(region).getByRole('table')).toBeInTheDocument();
    // shadow-2xl kontenera nadpisuje globalny pierścień z index.css, dlatego własny w ScrollRegion
    expect(region).toHaveClass(
      'focus-visible:ring-2',
      'focus-visible:ring-secondary',
      'focus-visible:ring-offset-2',
    );
  });
});

it('plakietka „System Live”: biały tekst na emerald-700 (5,4:1), nie na emerald-600 (3,65:1)', () => {
  render(<PipelineVisual />);
  expect(screen.getByText('System Live')).toHaveClass('text-white', 'bg-emerald-700');
});

// --- strażnik źródeł: ta sama usterka w innym artykule albo na innej stronie ---

const SCROLL = /(^|[\s"'`])overflow-(x-)?(auto|scroll)(?=$|[\s"'`])/;
const SHADOW = /(^|[\s"'`])shadow(-\w+)?(?=$|[\s"'`])/;
const HOVER_ONLY = /(^|[\s"'`])hover:underline(?=$|[\s"'`])/;
const ALWAYS_DISTINCT =
  /(^|[\s"'`])(underline|border-b(-\d)?|font-(medium|semibold|bold|extrabold|black))(?=$|[\s"'`])/;
const FOCUSABLE = new Set(['a', 'button', 'input', 'select', 'textarea', 'Link', 'NavLink']);

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

const attr = (el: Opening, source: ts.SourceFile, name: string): string | undefined => {
  const found = el.attributes.properties.find(
    (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === name,
  );
  return found?.initializer?.getText(source);
};

const hasFocusableInside = (node: ts.Node, source: ts.SourceFile): boolean => {
  let found = false;
  const visit = (n: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) &&
      FOCUSABLE.has(n.tagName.getText(source))
    )
      found = true;
    if (!found) ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return found;
};

/** Usterki obu rodzajów w pliku TSX, jako „rodzaj:linia”. */
const findDefects = (code: string): string[] => {
  const source = ts.createSourceFile(
    'x.tsx',
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const defects: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const open = node.openingElement;
      const tag = open.tagName.getText(source);
      const className = attr(open, source, 'className') ?? '';
      const line = source.getLineAndCharacterOfPosition(open.getStart(source)).line + 1;

      const reachable =
        tag === 'ScrollRegion' ||
        (attr(open, source, 'tabIndex') === '{0}' &&
          // cień (box-shadow z klasy) nadpisuje globalny pierścień fokusu: tylko ScrollRegion go ma
          !SHADOW.test(className) &&
          attr(open, source, 'role') !== undefined &&
          attr(open, source, 'aria-label') !== undefined);
      const content = ts.factory.createNodeArray(node.children);
      if (
        SCROLL.test(className) &&
        !reachable &&
        !content.some(
          (child) =>
            (ts.isJsxElement(child) &&
              FOCUSABLE.has(child.openingElement.tagName.getText(source))) ||
            hasFocusableInside(child, source),
        )
      )
        defects.push(`przewijanie:${line}`);

      const inSentence =
        (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)) &&
        node.parent.children.some((c) => ts.isJsxText(c) && /\p{L}{2,}/u.test(c.text));
      if (
        (tag === 'Link' || tag === 'a') &&
        inSentence &&
        HOVER_ONLY.test(className) &&
        !ALWAYS_DISTINCT.test(className)
      )
        defects.push(`link:${line}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return defects;
};

describe('strażnik źródeł', () => {
  it.each([
    ['goły kontener', '<div className="overflow-x-auto"><table /></div>', ['przewijanie:1']],
    [
      'sam tabIndex, bez nazwy',
      '<div tabIndex={0} className="overflow-auto">x</div>',
      ['przewijanie:1'],
    ],
    [
      'ręczny komplet atrybutów',
      '<div tabIndex={0} role="region" aria-label="T" className="overflow-auto">x</div>',
      [],
    ],
    [
      'ręczny komplet z cieniem',
      '<div tabIndex={0} role="region" aria-label="T" className="overflow-auto shadow-lg">x</div>',
      ['przewijanie:1'],
    ],
    ['ScrollRegion', '<ScrollRegion label="T" className="overflow-x-auto">x</ScrollRegion>', []],
    ['przyciski w środku', '<div className="flex overflow-x-auto"><button>a</button></div>', []],
    [
      'link samym kolorem',
      '<p>Zobacz <Link to="/" className="text-primary hover:underline">x</Link></p>',
      ['link:1'],
    ],
    ['link we fragmencie', '<>Zobacz <a href="/" className="hover:underline">x</a></>', ['link:1']],
    [
      'link pogrubiony',
      '<p>Zobacz <Link to="/" className="font-bold hover:underline">x</Link></p>',
      [],
    ],
    ['link poza zdaniem', '<li><Link to="/" className="hover:underline">x</Link></li>', []],
  ])('próbka: %s', (_name, jsx, expected) => {
    expect(findDefects(`const A = () => (${jsx});`)).toEqual(expected);
  });

  it('strony publiczne: 0 przewijanych obszarów bez fokusu i 0 linków w zdaniu samym kolorem', () => {
    const root = path.resolve(__dirname, '../../components');
    const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter(
      // portal = panel za logowaniem, poza pomiarem stron publicznych
      (f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx') && !f.startsWith('portal'),
    );
    expect(files.length).toBeGreaterThan(200);
    const defects = files.flatMap((f) =>
      findDefects(fs.readFileSync(path.join(root, f), 'utf8')).map((d) => `${f} ${d}`),
    );
    expect(defects).toEqual([]);
  });
});
