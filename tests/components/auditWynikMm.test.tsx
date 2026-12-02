import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AuditOgolny } from '@/services/auditService';
import AuditWynikOgolny from '@/components/features/audit/AuditWynikOgolny';

/**
 * MIX-2448 (Z8) → MIX-2553 (Z9): decyzja P6 = C (MIX-2514) — BEZ porównania z naszą stroną.
 * Serwer przy zasadzie C nie wysyła `mm`; ekran E3a i tak go nie pokazuje, gdyby przyszedł
 * (T7, T8 i liczba mixturemarketing.pl usunięte).
 */
afterEach(() => vi.restoreAllMocks());

const KAT = { szybkosc: 91, dostepnosc: 80, seo: 100, bezpieczenstwo: 86 };
const baza: AuditOgolny = { client: { url: 'https://sklep.pl/', total_score: 72 } };

function pokaz(ogolny: AuditOgolny) {
  return render(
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
      blad={null}
    />,
  );
}

describe('AuditWynikOgolny — P6 = C, bez porównania (Z9)', () => {
  it('(−) `mm` w odpowiedzi: brak liczby, daty, T7 i nazwy naszej strony; wynik odwiedzającego jest', () => {
    const { container } = pokaz({
      ...baza,
      mm: {
        total_score: 92,
        kategorie: KAT,
        zmierzono: '2026-11-30T04:17:00.000Z',
        nieaktualny: true,
      },
    });
    expect(screen.queryByTestId('wynik-mm')).toBeNull();
    expect(screen.queryByTestId('wynik-mm-liczba')).toBeNull();
    expect(screen.queryByTestId('wynik-t7')).toBeNull();
    const tekst = container.textContent ?? '';
    expect(tekst).not.toMatch(/mixturemarketing\.pl/i);
    expect(tekst).not.toMatch(/Twoja strona obok naszej/);
    expect(tekst).not.toMatch(/Nasza strona/);
    expect(tekst).not.toMatch(/Nieaktualny pomiar/);
    expect(tekst).not.toContain('92');
    expect(screen.getByTestId('wynik-ogolny').textContent).toBe('72');
    expect(container.querySelectorAll('[data-testid="wynik-ogolny"]')).toHaveLength(1);
  });

  it('bez `mm`: ten sam ekran, jedna liczba', () => {
    pokaz(baza);
    expect(screen.queryByTestId('wynik-mm')).toBeNull();
    expect(screen.getByTestId('wynik-ogolny').textContent).toBe('72');
  });
});
