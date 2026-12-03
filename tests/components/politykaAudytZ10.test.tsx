// MIX-2590 (audyt na żywo Z10): dopisek RODO o bezpłatnym audycie na stronie polityki prywatności,
// za przełącznikiem VITE_MM_AUDYT_NA_ZYWO.
//  - K1: tekst dla odwiedzającego = zaakceptowany plik docs/rodo/audyt-polityka-dopisek.md, z którego
//    usuwamy WYŁĄCZNIE: nagłówek szkicu (wszystko przed pierwszym `---`), znaczniki źródeł [K1], [S1]…,
//    akapit „Uwaga do szkicu (nie dla odwiedzającego)” i część po drugim `---` (źródła). Porównanie
//    blok po bloku (h2, h3, p, li) w kolejności, po ujednoliceniu białych znaków.
//  - K2: flaga inna niż '1' = brak sekcji i brak jej tekstu; '1' = sekcja jest.
//  - K3: w pliku zmieniona wyłącznie linia statusu (sha256 reszty = zaakceptowany plik acaef7754ade675e).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PrivacyPolicy from '../../components/pages/PrivacyPolicy';

vi.mock('../../components/common/Seo', () => ({ default: () => null }));

const ROOT = path.resolve(__dirname, '../..');
const PLIK = path.join(ROOT, 'docs/rodo/audyt-polityka-dopisek.md');
const DANE = path.join(ROOT, 'data/audytPolitykaDopisek.ts');
const ZAAKCEPTOWANY_SHA256 = 'acaef7754ade675eb68b4ca32e2554ac7d5e1305e949bbb907e7aa06848b04cc';
const STATUS_SZKICU =
  'Status: SZKIC do akceptacji właściciela (decyzja P5 = A, źródło [S9]). Tekst nie jest jeszcze na stronie.';
const STATUS_AKCEPTACJI = 'Status: ZAAKCEPTOWANY 2.12 (MIX-1058 p.25 pkt 3).';
const UWAGA_SZKICU = 'Uwaga do szkicu (nie dla odwiedzającego)';

afterEach(() => {
  vi.unstubAllEnvs();
});

const norm = (t: string) => t.replace(/\s+/g, ' ').trim();

/** Bloki tekstu dla odwiedzającego z pliku: [rodzaj, tekst], po usunięciu tylko tego, co wolno. */
function blokiZPliku(): [string, string][] {
  const linie = fs.readFileSync(PLIK, 'utf8').split('\n');
  const a = linie.indexOf('---');
  const b = linie.indexOf('---', a + 1);
  expect(a).toBeGreaterThan(0);
  expect(b).toBeGreaterThan(a);
  const bloki: [string, string][] = [];
  let cur: [string, string] | null = null;
  const zamknij = () => {
    if (cur) bloki.push(cur);
    cur = null;
  };
  for (const ln of linie.slice(a + 1, b)) {
    if (!ln.trim()) zamknij();
    else if (ln.startsWith('### ')) {
      zamknij();
      bloki.push(['h3', ln.slice(4)]);
    } else if (ln.startsWith('## ')) {
      zamknij();
      bloki.push(['h2', ln.slice(3)]);
    } else if (ln.startsWith('- ')) {
      zamknij();
      cur = ['li', ln.slice(2)];
    } else if (cur) cur[1] += ' ' + ln;
    else cur = ['p', ln];
  }
  zamknij();
  return bloki
    .filter(([, t]) => !t.startsWith(UWAGA_SZKICU))
    .map(([k, t]) => [k, norm(t.replace(/\s*\[[KS]\d+\]/g, '').replace(/\*\*([^*]+)\*\*/g, '$1'))]);
}

function renderStrona() {
  return render(
    <MemoryRouter initialEntries={['/privacy-policy/']}>
      <PrivacyPolicy />
    </MemoryRouter>,
  );
}

describe('Z10 K1: tekst sekcji = zaakceptowany plik bez znaczników', () => {
  it('flaga 1: bloki h2/p/h3/li sekcji w kolejności równe plikowi', () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { container } = renderStrona();
    const sekcja = container.querySelector('[data-testid="polityka-audyt-dopisek"]');
    expect(sekcja).not.toBeNull();
    const naStronie = Array.from(sekcja!.querySelectorAll('h2, h3, p, li')).map(
      (el) => [el.tagName.toLowerCase(), norm(el.textContent ?? '')] as [string, string],
    );
    const oczekiwane = blokiZPliku();
    // Zakres: tytuł, wstęp i 6 punktów; 27 pozycji listy i 1 akapit (punkt 6).
    expect(oczekiwane[0]).toEqual(['h2', 'Bezpłatny audyt strony („Audyt 360”)']);
    expect(oczekiwane.filter(([k]) => k === 'h3').map(([, t]) => t.slice(0, 2))).toEqual([
      '1.',
      '2.',
      '3.',
      '4.',
      '5.',
      '6.',
    ]);
    expect(oczekiwane.filter(([k]) => k === 'li')).toHaveLength(27);
    expect(naStronie).toEqual(oczekiwane);
    // Cały tekst sekcji (także poza h2/h3/p/li, np. dodatkowy <span>) = suma bloków z pliku.
    const bezBialych = (t: string) => t.replace(/\s+/g, '');
    expect(bezBialych(sekcja!.textContent ?? '')).toBe(
      bezBialych(oczekiwane.map(([, t]) => t).join('')),
    );
    // Etykiety pogrubione jak w pliku (**Co:** …).
    expect(sekcja!.querySelectorAll('li > strong')).toHaveLength(27);
    expect(sekcja!.id).toBe('audyt-360-dane');
  });

  it('flaga 1: na stronie nie ma znaczników źródeł ani uwagi do szkicu', () => {
    vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
    const { container } = renderStrona();
    const tekst = container.textContent ?? '';
    expect(tekst).toContain('Bezpłatny audyt strony („Audyt 360”)');
    expect(tekst).not.toMatch(/\[[KS]\d/);
    expect(tekst).not.toContain('Uwaga do szkicu');
    expect(tekst).not.toContain('Źródła');
  });

  it('moduł danych nie zawiera znaczników [K…]/[S…] ani tekstu spoza części dla odwiedzającego', () => {
    const zrodlo = fs.readFileSync(DANE, 'utf8');
    expect(zrodlo).not.toMatch(/\[[KS]\d/);
    expect(zrodlo).not.toContain('Uwaga do szkicu');
    expect(zrodlo).not.toContain('functions/api');
    expect(zrodlo).not.toContain('SPEC-MIX-1315');
  });
});

describe('Z10 K2: przełącznik', () => {
  for (const raw of [undefined, '', '0', 'true', ' 1']) {
    it(`VITE_MM_AUDYT_NA_ZYWO=${JSON.stringify(raw)}: brak sekcji i jej tekstu`, () => {
      if (raw !== undefined) vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', raw);
      const { container } = renderStrona();
      expect(container.querySelector('[data-testid="polityka-audyt-dopisek"]')).toBeNull();
      expect(container.querySelector('#audyt-360-dane')).toBeNull();
      expect(container.textContent).not.toContain('Audyt 360');
      expect(container.textContent).not.toContain('HMAC');
    });
  }

  for (const rodo of ['', '1']) {
    it(`VITE_RODO_KLAUZULA=${JSON.stringify(rodo)}, flaga 1: sekcja jest, po klauzuli i przed stopką`, () => {
      vi.stubEnv('VITE_RODO_KLAUZULA', rodo);
      vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', '1');
      const { container } = renderStrona();
      const sekcje = Array.from(container.querySelectorAll('section'));
      expect(sekcje[sekcje.length - 1].getAttribute('data-testid')).toBe('polityka-audyt-dopisek');
      expect(
        sekcje.filter((s) => s.matches('[data-testid="polityka-audyt-dopisek"]')),
      ).toHaveLength(1);
    });
  }
});

describe('Z10 K3: plik zaakceptowany, zmieniona tylko linia statusu', () => {
  it('linia 3 = status akceptacji, reszta bajt w bajt jak zaakceptowany plik', () => {
    const tresc = fs.readFileSync(PLIK, 'utf8');
    const linie = tresc.split('\n');
    expect(linie[2]).toBe(STATUS_AKCEPTACJI);
    expect(linie.filter((l) => l.startsWith('Status:'))).toHaveLength(1);
    linie[2] = STATUS_SZKICU;
    const sha = crypto.createHash('sha256').update(linie.join('\n'), 'utf8').digest('hex');
    expect(sha).toBe(ZAAKCEPTOWANY_SHA256);
  });
});
