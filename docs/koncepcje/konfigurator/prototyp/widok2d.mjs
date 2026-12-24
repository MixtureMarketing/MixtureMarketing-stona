// Podgląd 2D: rzut ukośny liczony z wymiarów (cm), bez grafik rastrowych.
import { MATERIALY, NOGI, maBelke } from './model.mjs';

const NS = 'http://www.w3.org/2000/svg';
const WYSOKOSC = 75;

function el(nazwa, atrybuty, rodzic) {
  const e = document.createElementNS(NS, nazwa);
  for (const [k, v] of Object.entries(atrybuty)) e.setAttribute(k, v);
  rodzic?.appendChild(e);
  return e;
}

export function utworz2d(pojemnik) {
  const svg = el('svg', { viewBox: '-20 -20 340 200', role: 'img', width: '100%', height: '100%' });
  pojemnik.appendChild(svg);
  return {
    ustaw(k) {
      svg.replaceChildren();
      const m = MATERIALY[k.material];
      const blat = m.wykonczenia[k.wykonczenie].kolor;
      const noga = NOGI[k.nogi].kolor;
      const L = k.dlugosc;
      const gx = k.szerokosc * 0.55;
      const gy = k.szerokosc * 0.38;
      const x0 = (300 - L - gx) / 2;
      const y0 = 60;
      // punkt na planie blatu: a = wzdłuż długości, b = w głąb (0..1)
      const p = (a, b, dy = 0) => `${x0 + a + gx * b},${y0 + gy * (1 - b) + dy}`;
      const wielokat = (punkty, fill) =>
        el(
          'polygon',
          { points: punkty.join(' '), fill, stroke: '#111827', 'stroke-width': 0.4 },
          svg,
        );
      const slupek = (a, b) => {
        const [x, y] = p(a, b, 4).split(',').map(Number);
        el(
          'rect',
          {
            x: x - 2.5,
            y,
            width: 5,
            height: WYSOKOSC,
            fill: noga,
            stroke: '#111827',
            'stroke-width': 0.4,
          },
          svg,
        );
      };
      slupek(8, 0.9);
      slupek(L - 8, 0.9);
      if (maBelke(k))
        wielokat([p(8, 0.5, 8), p(L - 8, 0.5, 8), p(L - 8, 0.5, 15), p(8, 0.5, 15)], noga);
      slupek(8, 0.1);
      slupek(L - 8, 0.1);
      wielokat([p(0, 0), p(L, 0), p(L, 1), p(0, 1)], blat);
      if (m.drewno) {
        for (let i = 1; i < 8; i++) {
          const [x1, y1] = p(2, i / 8).split(',');
          const [x2, y2] = p(L - 2, i / 8).split(',');
          el(
            'line',
            {
              x1,
              y1,
              x2,
              y2,
              stroke: '#3b2412',
              'stroke-opacity': 0.28,
              'stroke-width': 0.7,
              'stroke-dasharray': `${20 + i * 7} 3`,
            },
            svg,
          );
        }
      }
      wielokat([p(0, 0), p(L, 0), p(L, 0, 4), p(0, 0, 4)], blat);
      wielokat([p(L, 0), p(L, 1), p(L, 1, 4), p(L, 0, 4)], blat);
      const podpis = (tekst, x, y) => {
        const t = el(
          'text',
          { x, y, 'font-size': 10, 'text-anchor': 'middle', fill: '#1f2937' },
          svg,
        );
        t.textContent = tekst;
      };
      podpis(`${L} cm`, x0 + L / 2, y0 + gy + WYSOKOSC + 18);
      podpis(`${k.szerokosc} cm`, x0 + L + gx / 2 + 18, y0 + gy / 2 + 10);
      svg.setAttribute(
        'aria-label',
        `Stół ${L} na ${k.szerokosc} cm, blat ${m.nazwa}, nogi ${NOGI[k.nogi].nazwa}`,
      );
    },
  };
}
