// MIX-3995: w nagłówku H1 artykułu nie ma spacji przed dwukropkiem.
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { describe, it, expect, vi } from 'vitest';
import { ModalProvider } from '../../context/ModalContext';
import { NotificationProvider } from '../../context/NotificationContext';
import ArticleShell from '../../components/articles/ArticleShell';

vi.mock('../../utils/analytics', () => ({ trackEvent: vi.fn() }));

/** Tekst H1 tak, jak widzi go gość: ciągi spacji zwinięte do jednej. */
const naglowek = (title: string): string => {
  const { container } = render(
    <HelmetProvider>
      <MemoryRouter>
        <NotificationProvider>
          <ModalProvider>
            <ArticleShell
              id="t"
              title={title}
              description="opis"
              category="seo"
              categoryLabel="SEO"
              image="/x.png"
              accentColor="#3F3D91"
              slug="/baza-wiedzy/t/"
            >
              <p>treść</p>
            </ArticleShell>
          </ModalProvider>
        </NotificationProvider>
      </MemoryRouter>
    </HelmetProvider>,
  );
  return container.querySelector('h1')!.textContent!.replace(/\s+/g, ' ').trim();
};

describe('ArticleShell — nagłówek H1', () => {
  it.each([
    ['Pozycjonowanie strony: ceny SEO', 'Pozycjonowanie strony: ceny SEO'],
    ['Pozycjonowanie strony : ceny SEO', 'Pozycjonowanie strony: ceny SEO'],
    ['Ile kosztuje strona internetowa', 'Ile kosztuje strona internetowa'],
  ])('„%s” → „%s”', (tytul, oczekiwany) => {
    expect(naglowek(tytul)).toBe(oczekiwany);
  });
});
