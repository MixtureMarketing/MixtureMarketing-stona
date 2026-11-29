// MIX-2409 (SPEC-MIX-1315 Z1, forma A14): host audytowanej strony na ekranie zawsze w formie
// ASCII (punycode xn--), więc homograf IDN nie udaje cudzej marki; bliźniak: zwykła nazwa
// pokazuje się bez zmian.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { displayHost } from '@/components/features/audit/displayHost';
import AuditHeader from '@/components/features/audit/dashboard/AuditHeader';
import AuditProgress from '@/components/features/audit/steps/AuditProgress';

// „аpple.com” z cyrylicką „а” (U+0430) — wygląda jak apple.com.
const HOMOGRAPH = 'https://аpple.com/';
const HOMOGRAPH_ASCII = 'xn--pple-43d.com';

describe('displayHost (A14)', () => {
  it.each([
    [HOMOGRAPH, HOMOGRAPH_ASCII],
    ['аpple.com', HOMOGRAPH_ASCII],
    ['https://żabka.pl/oferta/', 'xn--abka-99a.pl/oferta'],
    ['https://firma.pl/', 'firma.pl'],
    ['https://firma.pl/oferta?utm=1#a', 'firma.pl/oferta'],
    ['http://FIRMA.pl', 'firma.pl'],
  ])('%s → %s', (input, expected) => {
    expect(displayHost(input)).toBe(expected);
  });

  it('znak odwracający kierunek tekstu w ścieżce pokazany jako kod procentowy', () => {
    const shown = displayHost('https://firma.pl/‮gnp.exe');
    expect(shown).not.toMatch(/[‪-‮⁦-⁩]/);
    expect(shown).toBe('firma.pl/%E2%80%AEgnp.exe');
  });

  it.each([
    ['https://google.com@apple.com/', 'apple.com'],
    ['https://google.com:haslo@apple.com/oferta', 'apple.com/oferta'],
    ['google.com@apple.com', 'apple.com'],
  ])('atak: dane logowania przed hostem (%s) → sam host, bez „@”', (input, expected) => {
    const shown = displayHost(input);
    expect(shown).toBe(expected);
    expect(shown).not.toContain('@');
    expect(shown).not.toContain('google');
  });

  it('napis nie do sparsowania: tylko drukowalne ASCII', () => {
    expect(displayHost('https://а b c')).toMatch(/^[\x20-\x7e]*$/);
  });
});

describe('ekrany audytu pokazują host w punycode (A14)', () => {
  it('atak: nagłówek wyniku z homografem → xn--, bez cyrylicy na ekranie', () => {
    const { container } = render(<AuditHeader url={HOMOGRAPH} onReset={() => {}} />);
    expect(screen.getByText(new RegExp(HOMOGRAPH_ASCII))).toBeTruthy();
    expect(container.textContent).not.toContain('аpple');
  });

  it('atak: nagłówek wyniku z danymi logowania udającymi markę → widać tylko prawdziwy host', () => {
    const { container } = render(
      <AuditHeader url="https://google.com@apple.com/" onReset={() => {}} />,
    );
    expect(container.textContent).toContain('apple.com');
    expect(container.textContent).not.toContain('@');
    expect(container.textContent).not.toContain('google.com');
  });

  it('bliźniak: zwykła nazwa w nagłówku bez zmian', () => {
    render(<AuditHeader url="https://firma.pl/" onReset={() => {}} />);
    expect(screen.getByText(/firma\.pl · analiza mobilna/)).toBeTruthy();
  });

  it('atak: ekran pomiaru z homografem (adres wpisany, przed odpowiedzią serwera) → xn--', () => {
    const { container } = render(
      <AuditProgress targetUrl={'аpple.com'} onComplete={vi.fn()} isDataReady={false} />,
    );
    expect(container.textContent).toContain(HOMOGRAPH_ASCII);
    expect(container.textContent).not.toContain('аpple');
  });
});
