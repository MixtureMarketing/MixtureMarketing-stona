// MIX-2590 (Z10) K2, noga wyłączona: przy wyłączonej fladze VITE_MM_AUDYT_NA_ZYWO strona polityki
// prywatności ma DOKŁADNIE ten sam DOM co na bazie dev 5244f78 (z klauzulą RODO i bez niej).
// Wzorzec `tests/fixtures/polityka-z10-off.json` zapisał TEN SAM plik testu uruchomiony na bazie
// (bez importów nowego kodu). Brak wzorca = test czerwony; zapis tylko jawnie: M2590_ZAPISZ_WZORZEC=1.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PrivacyPolicy from '../../components/pages/PrivacyPolicy';

vi.mock('../../components/common/Seo', () => ({ default: () => null }));

const WZORZEC = path.resolve(__dirname, '../fixtures/polityka-z10-off.json');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function domStrony(): string {
  // Stopka pokazuje dzisiejszą datę: stała data, żeby wzorzec nie zależał od dnia biegu.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
  const { container } = render(
    <MemoryRouter initialEntries={['/privacy-policy/']}>
      <PrivacyPolicy />
    </MemoryRouter>,
  );
  return container.innerHTML;
}

describe('Z10 K2: flaga wyłączona — DOM polityki prywatności jak w bazie', () => {
  for (const rodo of ['', '1']) {
    for (const raw of [undefined, '', '0', 'true', ' 1']) {
      it(`VITE_RODO_KLAUZULA=${JSON.stringify(rodo)}, VITE_MM_AUDYT_NA_ZYWO=${JSON.stringify(raw)}: DOM = wzorzec bazy`, () => {
        vi.stubEnv('VITE_RODO_KLAUZULA', rodo);
        if (raw !== undefined) vi.stubEnv('VITE_MM_AUDYT_NA_ZYWO', raw);
        const teraz = domStrony();
        const klucz = rodo === '1' ? 'rodo' : 'bezRodo';
        expect(teraz.includes('rodo-klauzula-pelna')).toBe(rodo === '1');
        if (process.env.M2590_ZAPISZ_WZORZEC === '1' && raw === undefined) {
          const stary = fs.existsSync(WZORZEC)
            ? (JSON.parse(fs.readFileSync(WZORZEC, 'utf8')) as Record<string, unknown>)
            : {};
          fs.mkdirSync(path.dirname(WZORZEC), { recursive: true });
          fs.writeFileSync(WZORZEC, JSON.stringify({ ...stary, [klucz]: teraz }, null, 1) + '\n');
        }
        expect(fs.existsSync(WZORZEC), `brak wzorca ${WZORZEC}`).toBe(true);
        const baza = JSON.parse(fs.readFileSync(WZORZEC, 'utf8')) as Record<string, string>;
        expect(teraz).toBe(baza[klucz]);
        expect(teraz).not.toContain('Audyt 360');
      });
    }
  }
});
