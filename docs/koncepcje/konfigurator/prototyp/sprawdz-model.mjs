// Sprawdzenie reguł i ceny prototypu: `node --test sprawdz-model.mjs` (bez zależności).
// Nazwa bez „.test.”, żeby nie weszło do zestawu strony: to kod koncepcji, nie produktu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DOMYSLNA,
  HANDOFF_LIMIT,
  MATERIALY,
  NOGI,
  maBelke,
  normalizuj,
  opisKonfiguracji,
  wycen,
} from './model.mjs';

const z = (zmiany) => normalizuj({ ...DOMYSLNA, ...zmiany });

test('domyślna konfiguracja przechodzi bez zmian i bez uwag', () => {
  assert.deepEqual(normalizuj(DOMYSLNA), { konfiguracja: DOMYSLNA, uwagi: [] });
});

test('śmieci zamiast konfiguracji dają konfigurację wykonalną', () => {
  for (const w of [
    undefined,
    null,
    {},
    { material: 'toString', nogi: '__proto__', dlugosc: '200' },
  ]) {
    const { konfiguracja: k } = normalizuj(w);
    assert.ok(Object.hasOwn(MATERIALY, k.material));
    assert.ok(Object.hasOwn(NOGI, k.nogi));
    assert.equal(k.dlugosc, DOMYSLNA.dlugosc);
  }
});

test('wykończenie spoza materiału zmienia się na pierwsze z materiału', () => {
  assert.equal(
    z({ material: 'laminat', wykonczenie: 'wedzony' }).konfiguracja.wykonczenie,
    'bialy',
  );
});

test('wymiary: przycięte do zakresu i skoku', () => {
  assert.equal(z({ dlugosc: 10 }).konfiguracja.dlugosc, 120);
  assert.equal(z({ material: 'dab', dlugosc: 999 }).konfiguracja.dlugosc, 240);
  assert.equal(z({ dlugosc: 164 }).konfiguracja.dlugosc, 160);
  assert.equal(z({ szerokosc: 83 }).konfiguracja.szerokosc, 85);
  assert.equal(z({ szerokosc: 999 }).konfiguracja.szerokosc, 100);
  assert.equal(z({ szerokosc: 1 }).konfiguracja.szerokosc, 60);
  assert.equal(z({ szerokosc: NaN }).konfiguracja.szerokosc, 80);
});

test('logika warunkowa: laminat skraca blat i mówi dlaczego', () => {
  const w = z({ material: 'laminat', dlugosc: 240 });
  assert.equal(w.konfiguracja.dlugosc, 200);
  assert.equal(w.uwagi.length, 1);
  assert.match(w.uwagi[0], /Laminat.*200 cm/);
  assert.deepEqual(z({ material: 'laminat', dlugosc: 200 }).uwagi, []);
});

test('belka dopiero powyżej 180 cm i wchodzi do ceny', () => {
  assert.equal(maBelke(z({ dlugosc: 180 }).konfiguracja), false);
  assert.equal(maBelke(z({ dlugosc: 190 }).konfiguracja), true);
  assert.equal(wycen(z({ dlugosc: 180 }).konfiguracja).suma, 450 + 749);
  assert.equal(wycen(z({ dlugosc: 190 }).konfiguracja).suma, 450 + 790 + 140);
});

test('cena: powierzchnia razy stawka, dopłata za nogi, suma = pozycje', () => {
  assert.equal(wycen(DOMYSLNA).suma, 450 + 666);
  const w = wycen(z({ nogi: 'stal' }).konfiguracja);
  assert.equal(w.suma, 450 + 666 + 120);
  assert.equal(
    w.suma,
    w.pozycje.reduce((s, p) => s + p.kwota, 0),
  );
});

test('treść zapytania niesie całą konfigurację i mieści się w limicie formularza', () => {
  const k = z({ material: 'dab', wykonczenie: 'wedzony', nogi: 'stal', dlugosc: 240 }).konfiguracja;
  const t = opisKonfiguracji(k);
  for (const fragment of [
    '240 × 80 cm',
    'Dąb lity',
    'wędzony',
    'stal surowa',
    'Belka wzmacniająca: tak',
    `${wycen(k).suma} zł`,
    'przykładowe',
  ]) {
    assert.ok(t.includes(fragment), fragment);
  }
  assert.ok(t.length <= HANDOFF_LIMIT);
});
