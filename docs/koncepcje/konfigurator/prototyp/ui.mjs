// Kontrolki, cena na żywo i „dodaj do zapytania”. Same natywne pola formularza.
import {
  DOMYSLNA,
  MATERIALY,
  NOGI,
  WYMIARY,
  normalizuj,
  opisKonfiguracji,
  wycen,
} from './model.mjs';

const zl = (n) => `${new Intl.NumberFormat('pl-PL').format(n)} zł`;

export function uruchom(korzen, poZmianie) {
  const $ = (s) => korzen.querySelector(s);
  let { konfiguracja } = normalizuj(DOMYSLNA);

  const radia = (cel, nazwa, opcje) => {
    $(cel).replaceChildren(
      ...Object.entries(opcje).map(([wartosc, o]) => {
        const etykieta = document.createElement('label');
        etykieta.className = 'opcja';
        const pole = Object.assign(document.createElement('input'), {
          type: 'radio',
          name: nazwa,
          value: wartosc,
          checked: konfiguracja[nazwa] === wartosc,
        });
        etykieta.append(pole);
        if (o.kolor) {
          const probka = document.createElement('span');
          probka.className = 'probka';
          probka.style.background = o.kolor;
          etykieta.append(probka);
        }
        etykieta.append(o.nazwa);
        return etykieta;
      }),
    );
  };
  const wykonczenia = () =>
    radia('#wykonczenie', 'wykonczenie', MATERIALY[konfiguracja.material].wykonczenia);

  function odswiez(uwagi) {
    for (const [klucz, w] of Object.entries(WYMIARY)) {
      const suwak = $(`#${klucz}`);
      const max = klucz === 'dlugosc' ? MATERIALY[konfiguracja.material].maxDlugosc : w.max;
      suwak.max = String(max);
      suwak.value = String(konfiguracja[klucz]);
      suwak.setAttribute('aria-valuetext', `${konfiguracja[klucz]} cm`);
      $(`#${klucz}-wartosc`).textContent = `${konfiguracja[klucz]} cm (${w.min}–${max})`;
    }
    const { pozycje, suma } = wycen(konfiguracja);
    $('#suma').textContent = zl(suma);
    $('#pozycje').replaceChildren(
      ...pozycje.map((p) =>
        Object.assign(document.createElement('li'), { textContent: `${p.nazwa}: ${zl(p.kwota)}` }),
      ),
    );
    $('#uwagi').textContent = uwagi.join(' ');
    $('#zapytanie').hidden = true;
    poZmianie(konfiguracja);
  }

  korzen.addEventListener('input', (e) => {
    const { name, value, type } = e.target;
    if (!name) return;
    const wynik = normalizuj({ ...konfiguracja, [name]: type === 'range' ? Number(value) : value });
    konfiguracja = wynik.konfiguracja;
    if (name === 'material') wykonczenia();
    odswiez(wynik.uwagi);
  });
  $('#dodaj').addEventListener('click', () => {
    $('#tresc').value = opisKonfiguracji(konfiguracja);
    $('#zapytanie').hidden = false;
    $('#tresc').focus();
  });

  radia('#material', 'material', MATERIALY);
  wykonczenia();
  radia('#nogi', 'nogi', NOGI);
  odswiez([]);
  return { aktualna: () => konfiguracja };
}
