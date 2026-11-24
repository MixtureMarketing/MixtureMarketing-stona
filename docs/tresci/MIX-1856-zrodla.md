# MIX-1856: dwa artykuły o SEO, źródła liczb

Status: **do akceptacji Jakuba na Preview** (przełącznik `VITE_MM_ARTYKULY_SPRZEDAZ`, Preview `1`, produkcja pusta).

Artykuły (treść: `data/content/articles/sales-seo.ts`):

- Ile kosztuje pozycjonowanie strony: ceny SEO i od czego zależą — `/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony/`
- SEO lokalne dla małej firmy: praktyczny poradnik krok po kroku — `/baza-wiedzy/seo-lokalne-dla-malej-firmy/`

Każda kwota w obu artykułach jest już opublikowana na stronie. Tabeli pilnuje test
`tests/seo/artykulySprzedazTresc.test.ts` (każda kwota z tekstu ma tu wiersz i występuje w pliku źródłowym; kwota spoza
listy = błąd). Brak oferty miesięcznej strony WWW (MIX-1849), brak obietnic pozycji i wyniku.

| Kwota w artykule                 | Co                                                                     | Źródło (plik:linia na `integracja` cf1b73e)              |
| -------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| od 1 200 zł miesięcznie          | Lokalne SEO (jedno miasto, do 10 fraz; GBP, katalogi, on-page, raport) | `components/pages/SeoRzeszow.tsx:444`, `:446`, FAQ `:46` |
| od 2 500 zł miesięcznie          | Ogólnopolskie SEO (do 30 fraz)                                         | `components/pages/SeoRzeszow.tsx:456`, FAQ `:46`         |
| od 3 500 zł miesięcznie          | SEO dla sklepów (500+ produktów)                                       | `components/pages/SeoRzeszow.tsx:468`, FAQ `:46`         |
| od 1 900 zł jednorazowo          | Audyt techniczny SEO, plan na 6 miesięcy                               | `components/pages/SeoRzeszow.tsx:480`, `:482`, FAQ `:46` |
| od 1 500 zł miesięcznie + budżet | Obsługa Google Ads (porównanie z SEO)                                  | `components/pages/GoogleAds.tsx:105`                     |

Inne liczby i twierdzenia (nie kwoty), też już opublikowane:

| Twierdzenie                                                                           | Źródło                                              |
| ------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Umowy od 3 miesięcy, polecamy 6; po pierwszym kwartale pełny raport i decyzja klienta | `components/pages/SeoRzeszow.tsx:490`, FAQ `:71`    |
| Do 10 fraz (lokalne), do 30 fraz (ogólnopolskie), sklepy 500+ produktów               | `components/pages/SeoRzeszow.tsx:46`                |
| Google ostrzega przed agencjami obiecującymi miejsca                                  | `data/content/services/marketing/seo.ts:133`        |
| Dostęp do danych Google Search Console                                                | `data/content/services/marketing/seo.ts:141`        |
| Koszt SEO na miesiąc podzielony przez wartość klienta (rachunek opłacalności)         | `components/pages/SeoRzeszow.tsx:41`                |
| Opłata za kampanię osobno od budżetu płaconego platformie                             | `data/content/services/marketing/google-ads.ts:130` |

Wiedza ogólna bez liczb (zasady Google dla Profilu Firmy: nazwa bez słów kluczowych, ukryty adres przy obszarze
obsługi, zakaz zachęt za opinie i wybierania tylko zadowolonych klientów; trzy czynniki rankingu lokalnego Google:
dopasowanie, odległość, rozpoznawalność) pochodzi z publicznej pomocy Google dla Profilu Firmy.

Odnośniki: `/agencja-seo-rzeszow/` (oba), artykuł o cenie strony (oba), artykuły nawzajem. `/cennik/` (MIX-1855) po
scaleniu MIX-1855: dodać prop `cennikLink` w `components/articles/SalesSeoArticle.tsx` (ArticleShell z MIX-1855).

Frazy: „ile kosztuje pozycjonowanie”, „cena pozycjonowania”, „SEO lokalne”. Fraza „pozycjonowanie Rzeszów” zostaje przy
`/agencja-seo-rzeszow/` (kanibalizacja, MIX-898), artykuły tylko do niej linkują.
