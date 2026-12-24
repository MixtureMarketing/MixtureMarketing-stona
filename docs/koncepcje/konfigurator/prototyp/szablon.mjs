// Strona pomiarowa: blok treści nad konfiguratorem (jak na podstronie usługi) i sam konfigurator.
// ?gora=1 usuwa blok (przypadek najgorszy: konfigurator w pierwszym ekranie).
export const strona = (wariant) => `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Prototyp konfiguratora (${wariant})</title>
<meta name="description" content="Prototyp konfiguratora produktu poza stroną">
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1f2937;background:#f9fafb}
.wstep{min-height:140vh;padding:4rem 1rem;background:#0b1120;color:#fff}
.gora .wstep{display:none}
h1{font-size:clamp(2rem,8vw,4rem);line-height:1.1;max-width:16ch}
#konfigurator{max-width:1100px;margin:0 auto;padding:2rem 1rem;display:grid;gap:1.5rem}
@media(min-width:900px){#konfigurator{grid-template-columns:3fr 2fr}#konfigurator>header{grid-column:1/-1}}
#podglad{position:relative;aspect-ratio:4/3;background:#fff;border-radius:1rem;align-self:start;width:100%}
fieldset{border:0;padding:0;margin:0 0 1rem}legend,.etykieta{font-weight:700;margin-bottom:.25rem;display:block}
.opcja{display:inline-flex;align-items:center;gap:.4rem;min-height:44px;margin:0 .5rem .5rem 0;padding:0 .75rem;border:2px solid #d1d5db;border-radius:.75rem;background:#fff}
.opcja:has(:checked){border-color:#3f3d91;background:#eef2ff}
.probka{width:1rem;height:1rem;border-radius:50%;border:1px solid #6b7280}
input[type=range]{width:100%;height:44px;accent-color:#3f3d91}
button{min-height:44px;padding:0 1.25rem;border:0;border-radius:9999px;background:#3f3d91;color:#fff;font:inherit;font-weight:700}
#suma{font-size:2rem;font-weight:800}textarea{width:100%;min-height:11rem;font:inherit}
#uwagi{color:#92400e;min-height:1.5em}
#material,#wykonczenie,#nogi{min-height:52px}#stan3d{min-height:1.5em}.miejsce-obrotu{min-height:44px}
#suma{display:inline-block;min-height:3rem}#pozycje{min-height:6em}
</style>
</head>
<body>
<script>if(new URLSearchParams(location.search).has('gora'))document.body.classList.add('gora')</script>
<header class="wstep"><h1>Sklep, w którym klient sam składa produkt</h1><p>Blok treści nad konfiguratorem.</p></header>
<main id="konfigurator">
<header><h2>Stół na wymiar: demo</h2><p>Produkt, ceny i reguły są przykładowe. Niczego tu nie sprzedajemy.</p></header>
<div>
<div id="podglad"></div>
<p id="stan3d" role="status"></p>
<div class="miejsce-obrotu"><p id="obrot" hidden><button type="button" id="w-lewo">Obróć w lewo</button> <button type="button" id="w-prawo">Obróć w prawo</button></p></div>
<button type="button" id="pokaz3d" hidden>Pokaż w 3D</button>
</div>
<div>
<fieldset><legend>Materiał blatu</legend><div id="material"></div></fieldset>
<fieldset><legend>Wykończenie</legend><div id="wykonczenie"></div></fieldset>
<fieldset><legend>Nogi</legend><div id="nogi"></div></fieldset>
<label class="etykieta" for="dlugosc">Długość: <span id="dlugosc-wartosc"></span></label>
<input type="range" id="dlugosc" name="dlugosc" min="120" max="240" step="10">
<label class="etykieta" for="szerokosc">Szerokość: <span id="szerokosc-wartosc"></span></label>
<input type="range" id="szerokosc" name="szerokosc" min="60" max="100" step="5">
<p id="uwagi" role="status"></p>
<p>Cena przykładowa: <output id="suma" aria-live="polite"></output></p>
<ul id="pozycje"></ul>
<button type="button" id="dodaj">Dodaj do zapytania</button>
<div id="zapytanie" hidden>
<label class="etykieta" for="tresc">Treść, która trafi do formularza</label>
<textarea id="tresc"></textarea>
<p>Prototyp niczego nie wysyła.</p>
</div>
</div>
</main>
<script type="module" src="app-${wariant}.js"></script>
</body>
</html>`;
