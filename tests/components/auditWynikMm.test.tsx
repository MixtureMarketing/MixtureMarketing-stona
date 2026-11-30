import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AuditOgolny } from '@/services/auditService';
import AuditWynikOgolny, { formatDatyPomiaru } from '@/components/features/audit/AuditWynikOgolny';

/**
 * MIX-2448 (Z8, spec MIX-1315 E3a): obok wyniku odwiedzającego wynik mixturemarketing.pl z
 * datą pomiaru (T8, pl-PL, Europe/Warsaw), etykietą nieaktualności i tekstem T7; bez `mm` brak
 * całej sekcji porównania.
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

describe('formatDatyPomiaru', () => {
  it('pl-PL, czas Europe/Warsaw: 30.11 04:17 UTC = 05:17 zimą', () => {
    expect(formatDatyPomiaru('2026-11-30T04:17:00.000Z')).toMatch(/^30\.11,? 05:17$/);
  });
  it('czas letni: 15.07 04:17 UTC = 06:17', () => {
    expect(formatDatyPomiaru('2026-07-15T04:17:00.000Z')).toMatch(/^15\.07,? 06:17$/);
  });
  it('(−) nieczytelna data = null', () => {
    expect(formatDatyPomiaru('wczoraj')).toBeNull();
  });
});

describe('AuditWynikOgolny — nasz wynik obok wyniku odwiedzającego (Z8)', () => {
  // m3: data niewidoczna w komponencie musi czerwienić ten test.
  it('świeży wynik: liczba, data pomiaru widoczna dla użytkownika i tekst T7, bez etykiety', () => {
    pokaz({
      ...baza,
      mm: {
        total_score: 92,
        kategorie: KAT,
        zmierzono: '2026-11-30T04:17:00.000Z',
        nieaktualny: false,
      },
    });
    expect(screen.getByTestId('wynik-mm-liczba').textContent).toBe('92');
    expect(screen.getByTestId('wynik-mm-liczba').getAttribute('data-kolor')).toBe('zielony');
    expect(screen.getByTestId('wynik-mm-data').textContent).toMatch(
      /^Nasza strona: pomiar z 30\.11,? 05:17\.$/,
    );
    expect(screen.getByTestId('wynik-t7').textContent).toBe(
      'Twoja strona obok naszej. Ten sam pomiar, to samo narzędzie.',
    );
    expect(screen.queryByTestId('wynik-mm-nieaktualny')).toBeNull();
    // wynik odwiedzającego dalej jest, osobno
    expect(screen.getByTestId('wynik-ogolny').textContent).toBe('72');
  });

  it('nieaktualny wynik: data i etykieta „Nieaktualny pomiar”', () => {
    pokaz({
      ...baza,
      mm: {
        total_score: 61,
        kategorie: KAT,
        zmierzono: '2026-11-28T04:17:00.000Z',
        nieaktualny: true,
      },
    });
    expect(screen.getByTestId('wynik-mm-data').textContent).toMatch(/pomiar z 28\.11,? 05:17/);
    expect(screen.getByTestId('wynik-mm-nieaktualny').textContent).toMatch(/^Nieaktualny pomiar/);
    expect(screen.getByTestId('wynik-mm-liczba').getAttribute('data-nieaktualny')).toBe('tak');
    expect(screen.getByTestId('wynik-mm-liczba').getAttribute('data-kolor')).toBe('zolty');
  });

  it('(−) bez `mm`: brak sekcji porównania i tekstu T7', () => {
    pokaz(baza);
    expect(screen.queryByTestId('wynik-mm')).toBeNull();
    expect(screen.queryByTestId('wynik-t7')).toBeNull();
    expect(screen.queryByText(/Nasza strona: pomiar/)).toBeNull();
    expect(screen.getByTestId('wynik-ogolny').textContent).toBe('72');
  });

  it('(−) `mm` z nieliczbowym wynikiem: bez sekcji', () => {
    pokaz({
      ...baza,
      mm: { total_score: Number.NaN, zmierzono: '2026-11-30T04:17:00.000Z', nieaktualny: false },
    });
    expect(screen.queryByTestId('wynik-mm')).toBeNull();
    expect(screen.queryByTestId('wynik-t7')).toBeNull();
  });

  it('nieczytelna data pomiaru: informacja o braku daty zamiast zgadywania', () => {
    pokaz({ ...baza, mm: { total_score: 80, zmierzono: 'wczoraj', nieaktualny: false } });
    expect(screen.getByTestId('wynik-mm-data').textContent).toBe(
      'Nasza strona: data pomiaru nieznana.',
    );
  });
});
