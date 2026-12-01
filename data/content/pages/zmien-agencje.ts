/**
 * Treść strony /zmien-agencje/ (MIX-1335, analiza konkurencji MIX-1329, decyzja Jakuba 7A).
 * STRONA UKRYTA do testu Jakuba: noindex, poza sitemapą, llms.txt i menu (routes.js → prerenderOnlyRoutes).
 *
 * Źródło tekstu: szkic z planu `~/sesje/mixture-strona/raporty/PLAN-MIX-1335.md` §4 (stan 24.11:
 * krok 7 i „pomiar jest bezpłatny” przyjęte przez Jakuba, MIX-2061 pkt 7A). SZKIC do akceptacji
 * Jakuba przed publikacją. Słowa „bez ryzyka” nie trafiają do <title> ani H1 bez jego zgody.
 * Odpowiedź o danych: z tekstu T4 i decyzji P2 w specyfikacji audytu MIX-1315 (24 h bez e-maila,
 * 90 dni z prośbą o kontakt). Zero nazw i liczb klientów (zgody MIX-1325).
 * „60 sekund”: jedna forma na stronie (MIX-1323).
 */

export const ZMIEN_AGENCJE_PATH = '/zmien-agencje/';

export interface ZmienAgencjeKrok {
  title: string;
  desc: string;
}

export const ZMIEN_AGENCJE_CONTENT = {
  seo: {
    title: 'Masz już agencję? Sprawdź swoją stronę, zanim zdecydujesz',
    description:
      'Wpisz adres swojej strony i w 60 sekund zobacz pomiar szybkości, dostępności, bezpieczeństwa i podstaw SEO. Potem jasne kroki przejścia do nowej agencji.',
  },
  hero: {
    title: 'Masz już agencję? Sprawdź, co masz, zanim zdecydujesz.',
    description:
      'Wpisz adres swojej strony. W 60 sekund zobaczysz pomiar szybkości, dostępności, nagłówków bezpieczeństwa i podstaw SEO.',
    ctaAudit: 'Sprawdź swoją stronę',
    ctaRozmowa: 'Umów rozmowę o przejęciu strony',
  },
  audyt: {
    title: 'Pomiar Twojej strony',
    description:
      'Ten sam pomiar co w Mixture Audit 360. Wynik ogólny widzisz od razu. Szczegóły i pełny raport dostaniesz po podaniu adresu e-mail.',
  },
  kroki: {
    title: 'Jak wygląda przejście',
    description: 'Kolejność ustalamy razem. Nic nie zmieniamy bez Twojej zgody.',
    items: [
      {
        title: 'Pomiar stanu strony',
        desc: 'Zaczynamy od liczb: szybkość, dostępność, bezpieczeństwo i SEO.',
      },
      { title: 'Rozmowa o celach', desc: '30 minut o tym, czego oczekujesz od strony i reklam.' },
      {
        title: 'Lista tego, co masz',
        desc: 'Domena, hosting, konta reklamowe, dostępy i kto je ma.',
      },
      { title: 'Plan przejścia', desc: 'Kolejność kroków i terminy.' },
      { title: 'Przejęcie dostępów i treści', desc: 'Robimy to razem z Tobą.' },
      { title: 'Pomiar po zmianie', desc: 'Powtarzamy pomiar i porównujemy wyniki.' },
      {
        title: 'Gdy pomiar to uzasadnia: system dedykowany lub automatyzacja z AI',
        desc: 'Formularze, CRM i procesy zamiast samej strony i reklam.',
      },
    ] satisfies ZmienAgencjeKrok[],
  },
  twojeStrony: {
    title: 'Co zostaje po Twojej stronie',
    items: [
      'Domena i konta reklamowe powinny być zapisane na Ciebie. Sprawdzimy to na liście z kroku 3.',
      'Decyzję o zmianie agencji i jej terminie podejmujesz Ty.',
      'Dostęp do pomiarów: wynik przed zmianą i po zmianie dostajesz do wglądu.',
    ],
  },
  faqs: [
    {
      q: 'Czy muszę powiedzieć obecnej agencji?',
      a: 'Decyzja należy do Ciebie. Warunki umowy sprawdź w jej treści; możemy o nich porozmawiać.',
    },
    {
      q: 'Czy strona przestanie działać?',
      a: 'Planujemy przejście tak, by ograniczyć przerwę. Terminy podajemy po pomiarze.',
    },
    {
      q: 'Czyje są domena i konta?',
      a: 'Powinny być Twoje. Sprawdzimy, na kogo są zapisane.',
    },
    {
      q: 'Ile to kosztuje?',
      a: 'Wycenę podajemy po rozmowie. Pomiar jest bezpłatny.',
    },
    {
      q: 'Co z moimi danymi?',
      a: 'Mierzymy tylko stronę główną. Adres strony zapisujemy na 24 godziny, żeby nie liczyć go ponownie. Gdy poprosisz o pełny raport, adres strony zapisujemy razem z prośbą o kontakt i trzymamy go 90 dni. Szczegóły: polityka prywatności.',
    },
    {
      q: 'Czy gwarantujecie wyniki?',
      a: 'Nie obiecujemy pozycji. Pokazujemy pomiary.',
    },
  ],
  cta: {
    title: 'Porozmawiajmy o przejęciu strony',
    description: 'Pół godziny rozmowy o celach i o tym, co masz dziś. Wycenę podajemy po rozmowie.',
    button: 'Umów rozmowę o przejęciu strony',
  },
};
