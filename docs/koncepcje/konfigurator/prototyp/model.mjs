// Logika prototypu: opcje, reguły, cena i treść zapytania. Bez DOM, wspólna dla 2D i 3D.
// Wszystkie ceny i reguły są PRZYKŁADOWE (produkt nie istnieje) i strona musi to mówić.

export const MATERIALY = {
  laminat: {
    nazwa: 'Laminat',
    stawkaM2: 220,
    maxDlugosc: 200,
    wykonczenia: {
      bialy: { nazwa: 'Biały', kolor: '#e7e4de' },
      grafit: { nazwa: 'Grafit', kolor: '#4a4f57' },
      piaskowy: { nazwa: 'Piaskowy', kolor: '#c9b79c' },
    },
  },
  jesion: {
    nazwa: 'Jesion',
    stawkaM2: 520,
    maxDlugosc: 220,
    drewno: true,
    wykonczenia: {
      naturalny: { nazwa: 'Naturalny', kolor: '#d3ae7a' },
      bielony: { nazwa: 'Bielony', kolor: '#ded0b8' },
    },
  },
  dab: {
    nazwa: 'Dąb lity',
    stawkaM2: 780,
    maxDlugosc: 240,
    drewno: true,
    wykonczenia: {
      naturalny: { nazwa: 'Naturalny', kolor: '#b4834d' },
      wedzony: { nazwa: 'Wędzony', kolor: '#6d4a30' },
    },
  },
};

export const NOGI = {
  czarne: { nazwa: 'Czarne', kolor: '#22262d', doplata: 0 },
  biale: { nazwa: 'Białe', kolor: '#eceef0', doplata: 0 },
  stal: { nazwa: 'Stal surowa', kolor: '#8b939d', doplata: 120 },
};

export const WYMIARY = {
  dlugosc: { nazwa: 'Długość', min: 120, max: 240, krok: 10 },
  szerokosc: { nazwa: 'Szerokość', min: 60, max: 100, krok: 5 },
};

/** Limit tekstu przenoszonego do formularza kontaktu (HANDOFF_TEXT_MAX w serwisie). */
export const HANDOFF_LIMIT = 1500;
export const CENA_PODSTAWY = 450;
export const PROG_BELKI = 180;
export const CENA_BELKI = 140;
export const DOMYSLNA = {
  material: 'jesion',
  wykonczenie: 'naturalny',
  nogi: 'czarne',
  dlugosc: 160,
  szerokosc: 80,
};

const ma = (obiekt, klucz) => Object.prototype.hasOwnProperty.call(obiekt, klucz);

function przytnij(wartosc, { min, max, krok }, domyslna) {
  const n = typeof wartosc === 'number' && Number.isFinite(wartosc) ? wartosc : domyslna;
  const skok = min + Math.round((n - min) / krok) * krok;
  return Math.min(max, Math.max(min, skok));
}

/** Konfiguracja zawsze wykonalna + zdania dla człowieka o tym, co zostało zmienione. */
export function normalizuj(wejscie) {
  const w = wejscie ?? {};
  const uwagi = [];
  const material = ma(MATERIALY, w.material) ? w.material : DOMYSLNA.material;
  const m = MATERIALY[material];
  const wykonczenie = ma(m.wykonczenia, w.wykonczenie)
    ? w.wykonczenie
    : Object.keys(m.wykonczenia)[0];
  const nogi = ma(NOGI, w.nogi) ? w.nogi : DOMYSLNA.nogi;
  let dlugosc = przytnij(w.dlugosc, WYMIARY.dlugosc, DOMYSLNA.dlugosc);
  const szerokosc = przytnij(w.szerokosc, WYMIARY.szerokosc, DOMYSLNA.szerokosc);
  if (dlugosc > m.maxDlugosc) {
    dlugosc = m.maxDlugosc;
    uwagi.push(`${m.nazwa}: blat najwyżej ${m.maxDlugosc} cm, skróciliśmy długość.`);
  }
  return { konfiguracja: { material, wykonczenie, nogi, dlugosc, szerokosc }, uwagi };
}

export const maBelke = (k) => k.dlugosc > PROG_BELKI;

export function wycen(k) {
  const m = MATERIALY[k.material];
  const powierzchnia = (k.dlugosc * k.szerokosc) / 10000;
  const pozycje = [
    { nazwa: 'Stelaż i montaż', kwota: CENA_PODSTAWY },
    {
      nazwa: `Blat ${powierzchnia.toFixed(2).replace('.', ',')} m²`,
      kwota: Math.round(powierzchnia * m.stawkaM2),
    },
  ];
  if (NOGI[k.nogi].doplata)
    pozycje.push({ nazwa: 'Nogi: stal surowa', kwota: NOGI[k.nogi].doplata });
  if (maBelke(k))
    pozycje.push({ nazwa: `Belka wzmacniająca (powyżej ${PROG_BELKI} cm)`, kwota: CENA_BELKI });
  return { pozycje, suma: pozycje.reduce((s, p) => s + p.kwota, 0) };
}

export function opisKonfiguracji(k) {
  const m = MATERIALY[k.material];
  return [
    'Konfiguracja z demo konfiguratora (produkt i ceny przykładowe):',
    `- Stół ${k.dlugosc} × ${k.szerokosc} cm`,
    `- Blat: ${m.nazwa}, ${m.wykonczenia[k.wykonczenie].nazwa.toLowerCase()}`,
    `- Nogi: ${NOGI[k.nogi].nazwa.toLowerCase()}`,
    `- Belka wzmacniająca: ${maBelke(k) ? 'tak' : 'nie'}`,
    `- Cena przykładowa: ${wycen(k).suma} zł`,
  ].join('\n');
}
