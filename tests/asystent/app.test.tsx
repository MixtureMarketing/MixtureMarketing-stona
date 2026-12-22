import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// MIX-3842 K4: montaż czatu w App (przełącznik, prerender, chowanie przy formularzu kontaktowym).
vi.mock('react-helmet-async', () => ({ Helmet: () => null }));
const modal = vi.hoisted(() => ({ otwarty: false }));
vi.mock('@/context/ModalContext', () => ({
  useModal: () => ({
    isModalOpen: modal.otwarty,
    modalType: 'contact',
    openModal: vi.fn(),
    closeModal: vi.fn(),
  }),
}));
vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/context/NotificationContext', () => ({
  NotificationProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/context/BreadcrumbLabelContext', () => ({
  BreadcrumbLabelProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/layout/Navbar', () => ({ default: () => <nav data-testid="navbar" /> }));
vi.mock('@/components/layout/Footer', () => ({ default: () => <footer data-testid="footer" /> }));
vi.mock('@/components/common/ScrollToTop', () => ({ default: () => null }));
vi.mock('@/components/common/LazyHydrate', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/common/Breadcrumbs', () => ({ default: () => null }));
vi.mock('@/components/common/ErrorBoundary', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/common/CursorGlow', () => ({ default: () => null }));
vi.mock('@/components/common/CaseStudyTransitions', () => ({
  CaseStudyTransitionsGate: () => null,
}));
vi.mock('@/components/features/CookieBanner', () => ({
  default: () => <div data-testid="cookie-banner" />,
}));
vi.mock('@/services/leadService', () => ({ leadService: { getLead: vi.fn() } }));
vi.mock('@/utils/analytics', () => ({ installContactLinkTracking: () => () => undefined }));
vi.mock('@/utils/seo/organizationSchema', () => ({ getOrganizationSchema: () => ({}) }));
vi.mock('@/config/routes', () => ({ appRoutes: [], hasOwnBreadcrumbs: () => false }));

vi.mock('@/components/features/ContactModal', () => ({ default: () => null }));
vi.mock('@/components/features/asystent/AsystentCzat', () => ({
  default: ({ ukryty }: { ukryty?: boolean }) => (
    <div data-testid="czat" data-ukryty={String(ukryty)} />
  ),
}));

import App from '@/App';

const czaty = () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );
  return [...container.querySelectorAll('[data-testid="czat"]')].map((e) =>
    e.getAttribute('data-ukryty'),
  );
};

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  modal.otwarty = false;
  delete window.isPrerendering;
});

describe('App: czat', () => {
  it('przełącznik włączony: jeden czat, odsłonięty', () => {
    vi.stubEnv('VITE_MM_ASYSTENT', '1');
    expect(czaty()).toEqual(['false']);
  });

  it('otwarty formularz kontaktowy chowa czat', () => {
    vi.stubEnv('VITE_MM_ASYSTENT', '1');
    modal.otwarty = true;
    expect(czaty()).toEqual(['true']);
  });

  it('w prerenderze czatu nie ma', () => {
    vi.stubEnv('VITE_MM_ASYSTENT', '1');
    window.isPrerendering = true;
    expect(czaty()).toEqual([]);
  });

  it('przełącznik wyłączony: czatu nie ma', () => {
    vi.stubEnv('VITE_MM_ASYSTENT', '');
    expect(czaty()).toEqual([]);
  });
});
