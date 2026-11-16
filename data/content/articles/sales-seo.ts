/* eslint-disable max-lines -- dwa długie artykuły w jednym pliku treści */
/**
 * Treść dwóch artykułów sprzedażowych Bazy wiedzy (MIX-1856, cel MIX-786, plan MIX-780 opcja B):
 * „Ile kosztuje pozycjonowanie strony” i „SEO lokalne dla małej firmy”.
 *
 * ZA PRZEŁĄCZNIKIEM `VITE_MM_ARTYKULY_SPRZEDAZ` (config/flags.ts): wyłączony = brak tras, brak wpisów
 * w rejestrze Bazy wiedzy, sitemapie i llms.txt. Treść czeka na akceptację Jakuba na Preview.
 *
 * Zasady treści (test: tests/seo/artykulySprzedazTresc.test.ts):
 * - bez obietnic pozycji i wyniku (żadnych słów z rodziny „gwarant…”, „TOP n”, „wzrost o n…”, procentów);
 * - kwoty wyłącznie te już opublikowane na stronie; źródło każdej kwoty: docs/tresci/MIX-1856-zrodla.md;
 * - bez oferty miesięcznej strony WWW (MIX-1849);
 * - frazy: „ile kosztuje pozycjonowanie”, „cena pozycjonowania”, „SEO lokalne”; usługę pod Rzeszów
 *   obsługuje /agencja-seo-rzeszow/ (artykuły linkują tam, nie konkurują frazą „pozycjonowanie Rzeszów”, MIX-898).
 */

export interface SalesArticleSection {
  /** Kotwica w spisie treści (id elementu sekcji). */
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface SalesArticleLink {
  to: string;
  label: string;
}

export interface SalesArticleContent {
  id: string;
  /** Kanoniczny adres ze slashem na końcu. */
  slug: string;
  /** Data publikacji i ostatniej zmiany treści (RRRR-MM-DD). */
  published: string;
  updated: string;
  categoryLabel: string;
  readTime: string;
  tags: string[];
  header: { title: string; seoTitle: string; subtitle: string };
  lead: { highlight: string; text: string };
  sections: SalesArticleSection[];
  faq: { title: string; items: { q: string; a: string }[] };
  /** Odnośniki „Zobacz także” pod FAQ. */
  links: SalesArticleLink[];
  cta: {
    title: string;
    description: string;
    primary: SalesArticleLink;
    secondary: SalesArticleLink;
  };
}

export const SEO_SERVICE_PATH = '/agencja-seo-rzeszow/';
export const SITE_PRICE_ARTICLE_PATH = '/baza-wiedzy/ile-kosztuje-strona-internetowa-rzeszow-2026/';
export const KOSZT_SEO_SLUG = '/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony/';
export const SEO_LOKALNE_SLUG = '/baza-wiedzy/seo-lokalne-dla-malej-firmy/';
const PUBLISHED = '2026-11-16';

export const KOSZT_SEO_ARTICLE: SalesArticleContent = {
  id: 'ile-kosztuje-pozycjonowanie-strony',
  slug: KOSZT_SEO_SLUG,
  published: PUBLISHED,
  updated: PUBLISHED,
  categoryLabel: 'Cennik · SEO',
  readTime: '7 min',
  tags: ['Cennik', 'SEO', 'Pozycjonowanie'],
  header: {
    title: 'Ile kosztuje pozycjonowanie strony: ceny SEO i od czego zależą',
    seoTitle: 'Ile kosztuje pozycjonowanie strony? Ceny SEO',
    subtitle:
      'Ceny pozycjonowania różnią się kilkukrotnie, bo pod tym samym słowem agencje sprzedają różny zakres pracy. Wyjaśniamy, za co płacisz, od czego zależy kwota i jak porównać dwie oferty.',
  },
  lead: {
    highlight:
      'W Mixture Marketing lokalne SEO kosztuje od 1 200 zł miesięcznie, ogólnopolskie od 2 500 zł, SEO sklepu od 3 500 zł, a jednorazowy audyt techniczny od 1 900 zł. Ostateczna kwota zależy od konkurencji w branży, stanu strony i zakresu prac.',
    text: 'Same widełki niewiele jednak mówią, dopóki nie wiesz, co się w nich mieści. Poniżej rozkładamy cenę pozycjonowania na części: co robi agencja co miesiąc, co podnosi koszt, jakie są modele rozliczeń i po czym poznać ofertę, która tylko dobrze brzmi. Nie obiecujemy w tym tekście żadnej pozycji w Google, bo nikt uczciwy nie może jej obiecać.',
  },
  sections: [
    {
      id: 'widelki',
      title: 'Widełki cen pozycjonowania w Mixture Marketing',
      paragraphs: [
        'Nasz cennik jest jawny i ma cztery punkty startowe. To ceny netto i dolne granice, a nie stawki ryczałtowe dla każdego.',
      ],
      bullets: [
        'Lokalne SEO: od 1 200 zł miesięcznie. Jedno miasto, do 10 fraz, Profil Firmy w Google, wpisy w katalogach, poprawki na stronie i raport co miesiąc.',
        'Ogólnopolskie SEO: od 2 500 zł miesięcznie. Do 30 fraz w całej Polsce, więcej treści i więcej pracy nad linkami.',
        'SEO dla sklepów: od 3 500 zł miesięcznie. Sklepy z ponad 500 produktami, gdzie dochodzą kategorie, filtry, opisy produktów i duplikaty adresów.',
        'Audyt techniczny SEO: od 1 900 zł jednorazowo. Przegląd techniki, treści i linków z planem działań na 6 miesięcy.',
      ],
    },
    {
      id: 'zakres',
      title: 'Za co właściwie płacisz w miesięcznej obsłudze SEO',
      paragraphs: [
        'Pozycjonowanie to praca rozłożona w czasie, a nie jednorazowa usługa. Miesięczna kwota opłaca godziny specjalistów, narzędzia do pomiaru i raportowanie. Dobrze opisana oferta mówi, ile tych godzin dostajesz i na co zostaną przeznaczone.',
        'W typowym miesiącu praca dzieli się na trzy obszary. Pierwszy to technika: szybkość ładowania, poprawne przekierowania, mapa witryny, dane strukturalne i błędy indeksowania, które widać w Google Search Console. Drugi to treść: nowe artykuły i podstrony odpowiadające na pytania klientów oraz poprawki istniejących tekstów. Trzeci to autorytet, czyli wzmianki i odnośniki z innych stron, katalogów branżowych i mediów lokalnych.',
        'Część prac jest jednorazowa i przypada na początek współpracy, na przykład naprawa błędów technicznych albo przebudowa struktury podstron. Dlatego pierwsze miesiące często wyglądają inaczej niż kolejne, choć opłata jest stała.',
        'Do tego dochodzi pomiar. Co miesiąc powinieneś dostać zestawienie: które frazy zyskały widoczność, ile osób weszło z Google, ile z nich zadzwoniło lub wysłało formularz i co agencja zrobi w kolejnym miesiącu. Raport bez planu działań to tylko tabelka.',
      ],
    },
    {
      id: 'czynniki',
      title: 'Od czego zależy cena pozycjonowania',
      paragraphs: [
        'Dwie firmy z tej samej branży mogą dostać zupełnie inne wyceny. Najczęściej decyduje o tym pięć rzeczy.',
      ],
      bullets: [
        'Konkurencja w wynikach wyszukiwania. Fraza, o którą walczy kilkanaście dużych firm z rozbudowanymi stronami, wymaga więcej treści i więcej linków niż fraza niszowa.',
        'Zasięg. Klient z jednego miasta potrzebuje innej pracy niż sklep sprzedający w całej Polsce. Dlatego lokalne SEO jest w cenniku najtańsze.',
        'Stan wyjściowy strony. Jeśli strona jest wolna, ma błędy techniczne albo stoi na przestarzałym systemie, pierwsze miesiące idą na naprawy, zanim treść i linki zaczną działać.',
        'Liczba fraz i podstron. Każda grupa fraz potrzebuje własnej, dobrze opisanej podstrony. Więcej usług to więcej treści do napisania i utrzymania.',
        'Kto pisze treści. Jeśli dostarczasz teksty sam, część pracy znika z wyceny. Jeśli piszemy my, w cenie jest czas eksperta i redakcja.',
      ],
    },
    {
      id: 'modele',
      title: 'Modele rozliczeń: obsługa miesięczna, audyt, płatność za pozycje',
      paragraphs: [
        'Najczęstszy model to stała opłata miesięczna za określony zakres pracy. Wiesz z góry, ile zapłacisz, a agencja ma czas na działania, które przynoszą efekt po kilku miesiącach. U nas umowy zawieramy od 3 miesięcy, a polecamy 6, bo to realne okno, w którym da się ocenić kierunek.',
        'Drugi model to jednorazowy audyt. Dostajesz listę problemów i plan działań, który możesz wdrożyć sam, z własnym zespołem albo z nami. To dobry punkt startowy, gdy nie wiesz, czy strona w ogóle nadaje się do pozycjonowania, albo chcesz drugiej opinii o obecnej agencji.',
        'Trzeci model to płatność za pozycje: płacisz tylko za dni, w których fraza jest wysoko. Brzmi bezpiecznie, ale zwykle prowadzi do wyboru fraz łatwych, z małym ruchem, i do działań nastawionych na szybki skok, a nie na klientów. Jeśli rozważasz taką ofertę, sprawdź, kto wybiera frazy i ile osób faktycznie ich szuka.',
      ],
    },
    {
      id: 'czas',
      title: 'Ile czasu trzeba, zanim SEO zacznie się zwracać',
      paragraphs: [
        'Pozycjonowanie działa wolniej niż reklama płatna. Pierwsze miesiące to zwykle naprawy techniczne i nowe treści, a Google potrzebuje czasu, żeby je odwiedzić, ocenić i porównać z konkurencją. Dlatego oceniaj współpracę po kwartale, a nie po kilku tygodniach.',
        'Nie da się z góry podać daty, kiedy telefon zacznie dzwonić. Zależy to od konkurencji, stanu strony i tego, jak szybko wdrażane są zmiany. Uczciwa agencja pokaże Ci, co mierzy po drodze: liczbę fraz, na które strona się wyświetla, kliknięcia z Google i zapytania z formularza.',
      ],
    },
    {
      id: 'oplacalnosc',
      title: 'Jak policzyć, czy pozycjonowanie się opłaca',
      paragraphs: [
        'Rachunek jest prosty. Miesięczny koszt SEO podziel przez wartość jednego klienta w Twojej branży. Jeśli jeden nowy klient zostawia u Ciebie więcej niż miesięczna opłata, wystarczy kilka zapytań w miesiącu, żeby inwestycja się spinała. Jeśli klient jest wart niewiele, a fraz szuka mało osób, lepiej zacząć od audytu i poprawić stronę samodzielnie.',
        'Warto też porównać SEO z reklamą Google Ads. Obsługa kampanii kosztuje u nas od 1 500 zł miesięcznie, a do tego płacisz osobny budżet za każde kliknięcie. Reklama daje ruch od pierwszego dnia, ale znika, gdy przestajesz płacić. Ruch z wyników bezpłatnych buduje się dłużej, za to nie płacisz za każde wejście. Wiele firm łączy oba kanały: reklama pracuje od razu, a SEO przejmuje część ruchu z czasem.',
        'Pamiętaj, że pozycjonowanie nie naprawi słabej strony. Jeśli strona nie mówi jasno, co oferujesz i jak się skontaktować, więcej odwiedzin nie zamieni się w zapytania. Ile kosztuje dobra strona, opisaliśmy w artykule <a href="/baza-wiedzy/ile-kosztuje-strona-internetowa-rzeszow-2026/">ile kosztuje strona internetowa</a>.',
      ],
    },
    {
      id: 'czerwone-flagi',
      title: 'Czerwone flagi w ofertach SEO',
      paragraphs: [
        'Niska cena sama w sobie nie jest problemem. Problemem jest oferta, z której nie wiadomo, co dostajesz. Uważaj, gdy zobaczysz w niej któryś z tych punktów.',
      ],
      bullets: [
        'Obietnica konkretnego miejsca w Google w określonym terminie. Google sam ostrzega przed firmami, które to obiecują, bo nikt poza Google nie zna algorytmu.',
        'Brak informacji, co dokładnie będzie robione co miesiąc. Kwota bez zakresu pracy jest nie do porównania.',
        'Setki linków za niewielką opłatę. Linki z przypadkowych stron zwykle nic nie dają, a w skrajnym przypadku szkodzą.',
        'Raport bez danych z Google Search Console albo bez dostępu do niej. Powinieneś widzieć te same liczby co agencja.',
        'Długa umowa bez możliwości wypowiedzenia. Masz prawo sprawdzić po kwartale, czy współpraca idzie w dobrą stronę.',
      ],
    },
    {
      id: 'porownanie',
      title: 'Jak porównać dwie oferty pozycjonowania',
      paragraphs: [
        'Zanim wybierzesz, poproś każdą agencję o odpowiedź na te same pytania. Wtedy zobaczysz różnice, których nie widać w samej kwocie.',
      ],
      bullets: [
        'Jakie frazy proponujecie i ile osób ich szuka?',
        'Ile godzin pracy mieści się w miesięcznej opłacie i jak się dzielą między technikę, treść i linki?',
        'Kto pisze treści i kto je zatwierdza?',
        'Jak wygląda raport i czy dostanę dostęp do Google Search Console?',
        'Na jak długo jest umowa i jak można ją wypowiedzieć?',
      ],
    },
  ],
  faq: {
    title: 'Najczęstsze pytania o cenę pozycjonowania',
    items: [
      {
        q: 'Ile kosztuje pozycjonowanie strony miesięcznie?',
        a: 'W Mixture Marketing lokalne SEO zaczyna się od 1 200 zł miesięcznie, ogólnopolskie od 2 500 zł, a SEO sklepu od 3 500 zł. To ceny netto i dolne granice. Ostateczna kwota zależy od konkurencji, stanu strony i zakresu prac, a wycenę podajemy po pierwszej rozmowie.',
      },
      {
        q: 'Czy można zapłacić tylko za audyt SEO?',
        a: 'Tak. Jednorazowy audyt techniczny SEO kosztuje od 1 900 zł. Dostajesz listę problemów i plan działań na 6 miesięcy, który możesz wdrożyć sam, z własnym zespołem albo z nami.',
      },
      {
        q: 'Na jak długo podpisuje się umowę na pozycjonowanie?',
        a: 'Umowy zawieramy od 3 miesięcy, a polecamy 6. Po pierwszym kwartale dostajesz pełny raport i sam decydujesz, czy kontynuujemy.',
      },
      {
        q: 'Czy agencja może obiecać pierwszą stronę w Google?',
        a: 'Nie. Kolejność wyników zależy od Google i od tego, co robią konkurenci, więc taka obietnica jest bez pokrycia. Agencja może za to opisać, co zrobi, jak będzie to mierzyć i jak będzie raportować postępy.',
      },
      {
        q: 'Co jest lepsze na start: SEO czy Google Ads?',
        a: 'Zależy od tego, jak szybko potrzebujesz zapytań. Reklama daje ruch od razu, ale płacisz za każde kliknięcie. SEO buduje widoczność dłużej, za to nie płacisz za każde wejście. Często najlepiej działa połączenie obu kanałów.',
      },
    ],
  },
  links: [
    { to: SEO_SERVICE_PATH, label: 'Pozycjonowanie stron: oferta i cennik' },
    { to: SEO_LOKALNE_SLUG, label: 'SEO lokalne dla małej firmy' },
    { to: SITE_PRICE_ARTICLE_PATH, label: 'Ile kosztuje strona internetowa' },
  ],
  cta: {
    title: 'Sprawdź, ile kosztowałoby SEO Twojej strony',
    description:
      'Napisz, czym zajmuje się Twoja firma i jaki masz adres strony. Po pierwszej rozmowie podamy widełki i zakres prac, bez zobowiązań.',
    primary: { to: '/contact/', label: 'Zapytaj o wycenę SEO' },
    secondary: { to: SEO_SERVICE_PATH, label: 'Zobacz ofertę pozycjonowania' },
  },
};

export const SEO_LOKALNE_ARTICLE: SalesArticleContent = {
  id: 'seo-lokalne-dla-malej-firmy',
  slug: SEO_LOKALNE_SLUG,
  published: PUBLISHED,
  updated: PUBLISHED,
  categoryLabel: 'SEO lokalne',
  readTime: '8 min',
  tags: ['SEO lokalne', 'Profil Firmy w Google', 'Mała firma'],
  header: {
    title: 'SEO lokalne dla małej firmy: praktyczny poradnik krok po kroku',
    seoTitle: 'SEO lokalne dla małej firmy: praktyczny poradnik',
    subtitle:
      'Gdy ktoś szuka usługi „w pobliżu”, Google pokazuje mapę i kilka firm z okolicy. Pokazujemy, co mała firma może zrobić, żeby była w tym zestawieniu brana pod uwagę: od Profilu Firmy w Google, przez opinie, po stronę internetową.',
  },
  lead: {
    highlight:
      'SEO lokalne to praca nad tym, żeby klienci z Twojej okolicy znaleźli Cię w Google i w Mapach Google. Większość tej pracy mała firma może zacząć sama, bez dużego budżetu.',
    text: 'Opisujemy kolejne kroki w takiej kolejności, w jakiej warto je robić. Przy każdym piszemy, co jest podstawą, a co dopiero dodatkiem. Na końcu znajdziesz informację, jak mierzyć efekty i ile kosztuje zlecenie tej pracy agencji. Nie obiecujemy miejsca na mapie, bo o kolejności decyduje Google, ale możemy pokazać, od czego ono zależy.',
  },
  sections: [
    {
      id: 'czym-jest',
      title: 'Czym jest SEO lokalne i dla kogo ma sens',
      paragraphs: [
        'Wyszukiwania lokalne to takie, w których liczy się miejsce: „hydraulik Rzeszów”, „dentysta w pobliżu”, „księgowa Krosno”. Google odpowiada na nie inaczej niż na zwykłe pytania. Nad zwykłymi wynikami pokazuje mapę z kilkoma firmami, a pod nią dopiero strony internetowe.',
        'Na to, które firmy trafią na mapę, Google wskazuje trzy rzeczy: dopasowanie do zapytania, odległość od szukającego i rozpoznawalność firmy. Na odległość nie masz wpływu. Na dopasowanie i rozpoznawalność masz, i właśnie tym zajmuje się SEO lokalne.',
        'Ma ono największy sens dla firm, które obsługują klientów na miejscu albo dojeżdżają do nich: gabinetów, warsztatów, biur rachunkowych, salonów, ekip remontowych, restauracji czy sklepów stacjonarnych. Jeśli sprzedajesz w całej Polsce przez internet, lokalne SEO będzie tylko dodatkiem.',
      ],
    },
    {
      id: 'profil-firmy',
      title: 'Profil Firmy w Google: od tego zacznij',
      paragraphs: [
        'Profil Firmy w Google (dawniej Google Moja Firma) to bezpłatna wizytówka, która pojawia się w Mapach Google i w wynikach wyszukiwania. Bez niej trudno w ogóle trafić na mapę. Jeśli profil już istnieje, przejmij go i sprawdź, czy dane są aktualne.',
      ],
      bullets: [
        'Nazwa firmy taka, jak w rzeczywistości. Dopisywanie do nazwy słów typu „najlepszy hydraulik Rzeszów” łamie zasady Google i może skończyć się zawieszeniem profilu.',
        'Kategoria główna jak najbliżej tego, czym się zajmujesz, plus kilka kategorii dodatkowych. To jeden z najważniejszych sygnałów dopasowania.',
        'Adres albo obszar obsługi. Jeśli dojeżdżasz do klientów i nie przyjmujesz ich na miejscu, możesz ukryć adres i wskazać obszar działania.',
        'Godziny otwarcia, telefon, adres strony i opis usług. Uzupełnij wszystko, co Google pozwala wpisać, i aktualizuj przy każdej zmianie.',
        'Zdjęcia siedziby, zespołu i realizacji. Prawdziwe zdjęcia budują zaufanie bardziej niż grafiki ze stocku.',
      ],
    },
    {
      id: 'aktywnosc',
      title: 'Aktywny profil: posty, pytania i nowe zdjęcia',
      paragraphs: [
        'Profil, który raz uzupełniono i zostawiono, z czasem przegrywa z profilami, w których coś się dzieje. W profilu możesz publikować krótkie wpisy: nową usługę, sezonową ofertę, zmianę godzin w święta albo zdjęcie z ostatniej realizacji. Wystarczy jeden wpis na kilka tygodni, byle regularnie.',
        'Klienci mogą też zadawać w profilu pytania, a odpowiedzieć na nie może każdy, nie tylko właściciel. Sprawdzaj je co jakiś czas i odpowiadaj sam, zanim zrobi to ktoś, kto nie zna Twojej firmy. Najczęstsze pytania, które słyszysz przez telefon, warto też opisać na stronie internetowej.',
      ],
    },
    {
      id: 'nap',
      title: 'Spójne dane firmy w całym internecie',
      paragraphs: [
        'Google porównuje dane Twojej firmy z różnych miejsc: z profilu, ze strony, z katalogów firm i portali branżowych. Liczą się trzy elementy: nazwa, adres i telefon. W branży mówi się na to NAP, od angielskich słów name, address, phone.',
        'Jeśli w jednym katalogu masz stary adres, w drugim inny numer telefonu, a w trzecim nazwę z dawną formą prawną, Google ma mniej pewności, że to ta sama firma. Zrób listę miejsc, w których Twoja firma się pojawia, i ujednolić dane wszędzie tam, gdzie masz dostęp. Zacznij od największych polskich katalogów firm i portali Twojej branży.',
      ],
    },
    {
      id: 'opinie',
      title: 'Opinie klientów: jak o nie prosić i jak odpowiadać',
      paragraphs: [
        'Opinie wpływają zarówno na to, czy Google pokaże Twoją firmę, jak i na to, czy klient do niej zadzwoni. Liczy się ich liczba, świeżość i treść. Kilka nowych opinii co miesiąc jest lepszych niż dużo opinii sprzed lat.',
        'Najprościej poprosić o opinię zaraz po udanej usłudze, kiedy klient jest zadowolony. Wyślij mu bezpośredni link do formularza opinii w SMS-ie albo mailu. Nie oferuj w zamian rabatów ani prezentów i nie proś o opinie tylko zadowolonych klientów: obie praktyki są niezgodne z zasadami Google. Kupowanie opinii albo pisanie ich samemu narusza też prawo ochrony konsumentów.',
        'Odpowiadaj na każdą opinię, także krytyczną. Na negatywną odpowiedz spokojnie, rzeczowo i bez ujawniania danych klienta. Taką odpowiedź czytają przyszli klienci i widzą, jak firma radzi sobie z problemami.',
      ],
    },
    {
      id: 'strona',
      title: 'Strona internetowa pod wyszukiwania lokalne',
      paragraphs: [
        'Profil Firmy w Google prowadzi do Twojej strony, a Google sprawdza, czy strona potwierdza to, co jest w profilu. Strona nie musi być duża, ale powinna mieć kilka rzeczy.',
      ],
      bullets: [
        'Pełne dane kontaktowe w stopce każdej podstrony, identyczne z profilem w Google.',
        'Osobną podstronę dla każdej głównej usługi, a przy kilku lokalizacjach osobną podstronę dla każdej z nich, z prawdziwą treścią, a nie z podmienioną nazwą miasta.',
        'Dane strukturalne LocalBusiness, czyli opis firmy w formacie, który Google czyta automatycznie.',
        'Numer telefonu, który na telefonie da się kliknąć, i formularz kontaktowy widoczny bez szukania.',
        'Szybkie ładowanie na telefonie. Większość wyszukiwań lokalnych odbywa się w drodze, na komórce.',
      ],
    },
    {
      id: 'linki',
      title: 'Lokalne linki i wzmianki',
      paragraphs: [
        'Rozpoznawalność firmy w okolicy Google ocenia także po tym, kto o niej pisze. Dla małej firmy najlepsze są linki i wzmianki z lokalnych źródeł: portali informacyjnych z regionu, stron organizacji branżowych, izb gospodarczych, klubów i wydarzeń, które wspierasz, oraz od partnerów biznesowych.',
        'Takich linków nie kupuje się hurtowo. Zdobywa się je, robiąc coś, o czym warto napisać: sponsorując lokalne wydarzenie, dzieląc się wiedzą w wywiadzie albo publikując poradnik, który odpowiada na pytania mieszkańców.',
      ],
    },
    {
      id: 'bledy',
      title: 'Czego unikać w SEO lokalnym',
      paragraphs: ['Część popularnych sztuczek daje krótki efekt, a potem kończy się kłopotami.'],
      bullets: [
        'Słowa kluczowe w nazwie firmy na profilu, jeśli nie ma ich w prawdziwej nazwie.',
        'Profil założony na adres wirtualnego biura albo skrzynki pocztowej, gdzie nie obsługujesz klientów.',
        'Kilka profili dla jednej firmy w tym samym miejscu.',
        'Opinie pisane przez znajomych, kupione albo wymieniane z innymi firmami.',
        'Dziesiątki podstron różniących się tylko nazwą miejscowości.',
      ],
    },
    {
      id: 'pomiar',
      title: 'Jak mierzyć efekty SEO lokalnego',
      paragraphs: [
        'Profil Firmy w Google ma własne statystyki: ile osób zobaczyło wizytówkę, ile kliknęło w telefon, w trasę dojazdu albo w stronę. Google Search Console pokazuje, na jakie frazy wyświetla się Twoja strona i ile osób z nich kliknęło. Do tego warto liczyć zapytania: telefony i formularze, najlepiej z informacją, skąd klient się dowiedział o firmie.',
        'Patrz na trend z kilku miesięcy, a nie na pojedynczy dzień. Pozycja na mapie zmienia się w zależności od tego, gdzie stoi osoba, która szuka, więc jedno sprawdzenie z własnego telefonu niewiele mówi.',
      ],
    },
    {
      id: 'koszt',
      title: 'Ile kosztuje SEO lokalne',
      paragraphs: [
        'Podstawy, czyli profil, spójne dane i prośby o opinie, możesz zrobić sam, płacąc głównie własnym czasem. Jeśli wolisz zlecić tę pracę, lokalne SEO kosztuje u nas od 1 200 zł miesięcznie dla jednego miasta i do 10 fraz. W tej kwocie są Profil Firmy w Google, wpisy w katalogach, poprawki na stronie i raport co miesiąc.',
        'Jeśli najpierw chcesz wiedzieć, co poprawić, zacznij od audytu technicznego SEO, który kosztuje od 1 900 zł jednorazowo. Więcej o tym, co składa się na cenę, przeczytasz w artykule <a href="/baza-wiedzy/ile-kosztuje-pozycjonowanie-strony/">ile kosztuje pozycjonowanie strony</a>, a ofertę dla firm z Rzeszowa i Podkarpacia znajdziesz na stronie <a href="/agencja-seo-rzeszow/">pozycjonowanie stron w Rzeszowie</a>.',
      ],
    },
  ],
  faq: {
    title: 'Najczęstsze pytania o SEO lokalne',
    items: [
      {
        q: 'Czy Profil Firmy w Google jest płatny?',
        a: 'Nie. Założenie i prowadzenie Profilu Firmy w Google jest bezpłatne. Płacisz najwyżej za czas osoby, która go prowadzi, albo za pomoc agencji.',
      },
      {
        q: 'Czy można być w Mapach Google bez adresu siedziby?',
        a: 'Tak, jeśli dojeżdżasz do klientów i nie przyjmujesz ich na miejscu. W profilu możesz ukryć adres i wskazać obszar, w którym działasz. Adres wirtualnego biura nie spełnia zasad Google.',
      },
      {
        q: 'Jak szybko widać efekty SEO lokalnego?',
        a: 'Zmiany w profilu Google widzi zwykle szybko, ale ich wpływ na kolejność firm na mapie zależy od konkurencji w okolicy i od opinii. Oceniaj efekty po kilku miesiącach regularnej pracy, a nie po tygodniu.',
      },
      {
        q: 'Ile opinii potrzebuje firma?',
        a: 'Nie ma jednej liczby. Ważniejsze od samej liczby jest to, żeby opinie przychodziły regularnie i były prawdziwe. Porównaj się z firmami, które Google pokazuje na mapie w Twojej okolicy.',
      },
      {
        q: 'Ile kosztuje lokalne SEO w agencji?',
        a: 'W Mixture Marketing lokalne SEO kosztuje od 1 200 zł miesięcznie dla jednego miasta i do 10 fraz. Jednorazowy audyt techniczny SEO kosztuje od 1 900 zł.',
      },
    ],
  },
  links: [
    { to: SEO_SERVICE_PATH, label: 'Pozycjonowanie stron w Rzeszowie' },
    { to: KOSZT_SEO_SLUG, label: 'Ile kosztuje pozycjonowanie strony' },
    { to: SITE_PRICE_ARTICLE_PATH, label: 'Ile kosztuje strona internetowa' },
  ],
  cta: {
    title: 'Chcesz, żeby klienci z okolicy łatwiej Cię znaleźli?',
    description:
      'Sprawdzimy Twój Profil Firmy w Google i stronę, a potem powiemy, co warto poprawić najpierw. Pierwsza rozmowa jest bezpłatna.',
    primary: { to: '/contact/', label: 'Umów bezpłatną rozmowę' },
    secondary: { to: SEO_SERVICE_PATH, label: 'Zobacz ofertę SEO lokalnego' },
  },
};

/** Oba artykuły sprzedażowe w kolejności publikacji. */
export const SALES_ARTICLES: SalesArticleContent[] = [KOSZT_SEO_ARTICLE, SEO_LOKALNE_ARTICLE];

/** Teksty artykułu widoczne dla czytelnika (do licznika słów i testu słów zakazanych). */
export const salesArticleTexts = (a: SalesArticleContent): string[] => [
  a.header.subtitle,
  a.lead.highlight,
  a.lead.text,
  ...a.sections.flatMap((s) => [s.title, ...s.paragraphs, ...(s.bullets ?? [])]),
  a.faq.title,
  ...a.faq.items.flatMap((f) => [f.q, f.a]),
];
