// MIX-2842: po nieudanej walidacji („Poznaj widełki” bez odpowiedzi) komunikat „Uzupełnij, żeby
// poznać widełki: …” ma być w widoku na telefonie (390 px): stoi NAD treścią kroku, strona
// przewija się do niego (block: start, odstęp na stały pasek 80 px), a fokus trafia na pierwsze
// pole z błędem bez drugiego skoku przewijania.
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { PublicQuestion } from '../../../services/calculatorService';

vi.mock('../../../utils/calculatorTracking', () => ({ trackCalculatorStep: () => {} }));

import CalculatorForm from './CalculatorForm';

const QUESTIONS: PublicQuestion[] = [
  {
    code: 'project_goal',
    text: 'Jaki jest cel projektu?',
    help_text: null,
    answer_type: 'select',
    options: [
      { value: 'sklep', label: 'Sklep' },
      { value: 'wizytowka', label: 'Wizytówka' },
    ],
    visible_if: null,
    group: 'projekt',
    sort_order: 1,
  },
];

const ERRS = { project_goal: 'To pole jest wymagane.' };

const Harness: React.FC<{ errs?: Record<string, string> | null }> = ({ errs = ERRS }) => {
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <CalculatorForm
      visible={QUESTIONS}
      answers={{}}
      setAnswer={() => {}}
      errors={errors}
      email="jan@firma.pl"
      setEmail={() => {}}
      websiteVerify=""
      setWebsiteVerify={() => {}}
      submitError={null}
      submitting={false}
      onSubmit={async () => {
        if (errs) setErrors(errs);
        return errs;
      }}
    />
  );
};

const goToContactAndSubmit = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
  fireEvent.click(screen.getByRole('button', { name: 'Poznaj widełki' }));
};

// tests/setup.ts podmienia HTMLElement.prototype.scrollIntoView na vi.fn(); szpieg na tym samym miejscu.
let scrollSpy: ReturnType<typeof vi.spyOn>;
let focusSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
  scrollSpy.mockClear(); // vi.fn z setup.ts trzyma wywołania z poprzednich testów
  focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');
});
afterEach(() => {
  scrollSpy.mockRestore();
  focusSpy.mockRestore();
});

describe('CalculatorForm — komunikat walidacji w widoku (MIX-2842)', () => {
  it('po nieudanej walidacji przewija do komunikatu (block: start) i ustawia fokus na pierwszej opcji bez przewijania', async () => {
    render(<Harness />);
    goToContactAndSubmit();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/^Uzupełnij, żeby poznać widełki: Jaki jest cel projektu\?$/);
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Sklep'));

    const alertCalls = scrollSpy.mock.contexts.filter((c: unknown) => c === alert);
    expect(alertCalls).toHaveLength(1);
    const idx = scrollSpy.mock.contexts.indexOf(alert);
    expect(scrollSpy.mock.calls[idx][0]).toEqual({ block: 'start' });

    const focusIdx = focusSpy.mock.contexts.indexOf(document.activeElement as HTMLElement);
    expect(focusIdx).toBeGreaterThanOrEqual(0);
    expect(focusSpy.mock.calls[focusIdx][0]).toEqual({ preventScroll: true });
    // kolejność: najpierw przewinięcie, potem fokus
    expect(scrollSpy.mock.invocationCallOrder[idx]).toBeLessThan(
      focusSpy.mock.invocationCallOrder[focusIdx],
    );
  });

  it('komunikat stoi nad nagłówkiem i pytaniami kroku, z odstępem na stały pasek (scroll-mt-24)', async () => {
    render(<Harness />);
    goToContactAndSubmit();
    const alert = await screen.findByRole('alert');
    const heading = screen.getByRole('heading', { name: 'Twój projekt' });
    const group = screen.getByRole('radiogroup', { name: 'Jaki jest cel projektu?' });
    expect(alert.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.className.split(/\s+/)).toContain('scroll-mt-24');
  });

  it('walidacja przeszła (brak błędów): bez przewijania i bez komunikatu', async () => {
    render(<Harness errs={null} />);
    goToContactAndSubmit();
    await Promise.resolve();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(scrollSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Gdzie wysłać widełki' })).toBeInTheDocument();
  });

  it('Dalej/Wstecz bez błędów: fokus na nagłówku kroku, bez przewijania do komunikatu', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Dalej' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Gdzie wysłać widełki' }),
      ),
    );
    expect(scrollSpy).not.toHaveBeenCalled();
  });
});
