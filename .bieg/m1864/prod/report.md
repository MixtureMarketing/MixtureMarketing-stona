# E2E CTA + lejki — https://mixturemarketing.pl

Data: 2026-12-05T13:19:08.285Z · Chrome 156 · viewporty: desktop, mobile

Wyniki: ✓ 9 · ✗ 0 · ! 1

Bezpieczeństwo: zablokowano 2 żądań (w tym 0 nie-GET), zamockowano 0 POST /api/contact-submit (nie wyszły w sieć).

## Liczniki

```
{
  "base": "https://mixturemarketing.pl",
  "viewports": [
    "desktop",
    "mobile"
  ],
  "checks": {
    "desktop": {
      "cta_clicks": 0,
      "static": 0,
      "funnel_steps": 5
    },
    "mobile": {
      "cta_clicks": 0,
      "static": 0,
      "funnel_steps": 5
    }
  }
}
```

## Błędy i ostrzeżenia

| status | viewport | strona / lejek | CTA / krok | oczekiwane | faktyczne | zrzut |
|---|---|---|---|---|---|---|
| warn | mobile | wycena | 03 „Poznaj widełki” bez odpowiedzi → walidacja (bez żądania) | błąd + powrót do kroku z pierwszym błędem + fokus | komunikat walidacji poza viewportem (top=937) bez przewinięcia; Uzupełnij, żeby poznać widełki: Co ma robić projekt?; adres  \| Krok 1 z 4 \| fokus: button.group.flex.min-h-12 "Sklep internetowy" | shots/0012-F_wycena_mobile_Poznaj_wide_ki_bez_odpowiedzi_walidacja_bez_dania_.png |
