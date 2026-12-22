/**
 * MIX-2787: realizacja PsychON (wpis z repo, nie z Sanity) i nowy tytuł z opisem karty Fundacji
 * Niepodzielni, oba za przełącznikiem VITE_MM_PORTFOLIO_NP_PSYCHON (Preview tak, produkcja dopiero
 * po `TAK <SHA>` Jakuba). Tekst do akceptacji: docs/tresci/MIX-2787.md. Fakty tylko z repozytoriów
 * projektu (Fundacja-Niepodzielni_psychon: README, role, architektura) i z zaakceptowanego opisu
 * PsychON na /web-development/custom-app/ (MIX-1975). Bez liczb i bez danych uczestników:
 * zrzuty pochodzą z danych testowych (public/assets/custom-app/).
 */
import type { PortableTextBlock } from '@portabletext/types';
import type { SanityCaseStudy } from '../../types/sanity';
import { localImage } from '../../utils/localImage';

export const PSYCHON_SLUG = 'psychon';
export const PSYCHON_PATH = `/portfolio/${PSYCHON_SLUG}/`;
export const PSYCHON_IMAGE_SRC = '/assets/custom-app/psychon-pulpit-uczestnika.webp';
export const NIEPODZIELNI_SLUG = 'fundacja-niepodzielni';
const CUSTOM_APP_PATH = '/web-development/custom-app/';
const WYCENA_PATH = '/wycena/';

type Span = string | { text: string; href: string } | { text: string; strong: true };

let keySeq = 0;
const key = () => `psy${(keySeq++).toString(36)}`;

const block = (spans: Span[], extra: { listItem?: 'bullet' } = {}): PortableTextBlock => {
  const markDefs: { _key: string; _type: 'link'; href: string }[] = [];
  const children = spans.map((s) => {
    if (typeof s === 'string') return { _type: 'span', _key: key(), text: s, marks: [] };
    if ('href' in s) {
      const k = key();
      markDefs.push({ _key: k, _type: 'link', href: s.href });
      return { _type: 'span', _key: key(), text: s.text, marks: [k] };
    }
    return { _type: 'span', _key: key(), text: s.text, marks: ['strong'] };
  });
  return {
    _type: 'block',
    _key: key(),
    style: 'normal',
    ...(extra.listItem ? { listItem: extra.listItem, level: 1 } : {}),
    markDefs,
    children,
  } as PortableTextBlock;
};
const p = (...spans: Span[]) => block(spans);
const li = (...spans: Span[]) => block(spans, { listItem: 'bullet' });
const b = (text: string) => ({ text, strong: true as const });

const challenge: PortableTextBlock[] = [
  p(
    b('Klient:'),
    ' Fundacja Niepodzielni, która prowadzi roczny program rozwojowy dla psychologów-wolontariuszy. ',
    b('Zakres:'),
    ' platforma szkoleniowa z panelem uczestnika, panelem prowadzącego i panelem administracyjnym.',
  ),
  p(
    'Program łączy kursy, staż, superwizje i dokumenty. Uczestnik musi wiedzieć, co ma zrobić dalej, prowadzący musi widzieć postępy swojej grupy, a koordynator potrzebuje jednego miejsca na konta, kursy, akceptacje i raporty.',
  ),
  p(
    'Warunek fundacji: jedno logowanie dla wszystkich jej systemów. Platforma nie może trzymać własnych haseł.',
  ),
];

const solution: PortableTextBlock[] = [
  p(
    'Zbudowaliśmy PsychON, platformę, która prowadzi uczestnika przez cały rok programu. Każda rola ma własny panel startowy.',
  ),
  li(
    b('Uczestnik:'),
    ' kursy i lekcje z nagraniami wideo, testy wiedzy, dziennik stażu z akceptacją wpisów, superwizje, pytania do prowadzącego i dokumenty w PDF.',
  ),
  li(
    b('Prowadzący:'),
    ' swoje grupy, testy i odpowiedzi na pytania; jako superwizor ustala terminy i potwierdza obecność.',
  ),
  li(
    b('Koordynator:'),
    ' konta i role, treści kursów, przypisania prowadzących i superwizorów, raporty i dziennik działań.',
  ),
  li(
    b('Certyfikat ukończenia'),
    ' z publiczną weryfikacją kodem QR oraz powiadomienia w aplikacji i e-mailem.',
  ),
  p(
    'Logowanie idzie wyłącznie przez Konta Niepodzielni, wspólnego dostawcę tożsamości fundacji (OpenID Connect). PsychON nie przechowuje haseł, a rola w platformie wynika z ról nadanych w Kontach.',
  ),
  p(
    'Podobne systemy budujemy w ramach usługi ',
    { text: 'aplikacje dedykowane', href: CUSTOM_APP_PATH },
    '.',
  ),
];

const result: PortableTextBlock[] = [
  p(
    'Fundacja ma jedną platformę dla całego programu: uczestnik widzi następny krok, prowadzący postępy grupy, koordynator cały program.',
  ),
  p(
    'Masz program szkoleniowy albo proces, który chcesz zebrać w jednej aplikacji? ',
    { text: 'Sprawdź wycenę', href: WYCENA_PATH },
    '.',
  ),
];

/** Wpis w kształcie dokumentu `caseStudy` z Sanity (ten sam szablon co inne realizacje). */
export const PSYCHON_CASE_STUDY: SanityCaseStudy = {
  _id: 'repo-mix2787-psychon',
  title: 'PsychON: platforma szkoleniowa dla Fundacji Niepodzielni',
  slug: PSYCHON_SLUG,
  client: 'Fundacja Niepodzielni',
  // Zgoda na realizację i nazwę: polecenie Jakuba w MIX-2787 („PsychON: nowa realizacja (zgoda jest)”).
  // Bez tego pola bramka `gateClientConsent` ukrywa nazwę klienta, jak dla wpisów z Sanity.
  clientConsent: true,
  category: 'web',
  subcategory: ['Platforma szkoleniowa', 'Aplikacja webowa'],
  excerpt:
    'Platforma rocznego programu dla psychologów-wolontariuszy: kursy z filmami, testy, dziennik stażu, superwizje i certyfikat z weryfikacją.',
  mainImage: localImage(PSYCHON_IMAGE_SRC),
  challenge,
  solution,
  result,
  techStack: [
    'Next.js i React (TypeScript)',
    'Laravel (PHP)',
    'PostgreSQL i Redis',
    'Logowanie OpenID Connect (Konta Niepodzielni)',
  ],
};

/**
 * Karta Fundacji Niepodzielni z CMS: tytuł i opis obejmujące cały zakres prac (przebudowa serwisu
 * i ekosystem systemów fundacji), nie sama „platforma rezerwacji wizyt” (rezerwacje to przyszły
 * Gabinet). Bez liczb z danych Fundacji (ustalenie 11.11). Reszta dokumentu (treść, zdjęcia,
 * zgoda) zostaje z CMS.
 */
export const NIEPODZIELNI_KARTA: Pick<SanityCaseStudy, 'title' | 'excerpt'> = {
  title: 'Fundacja Niepodzielni: nowy serwis i systemy fundacji',
  excerpt:
    'Przebudowa serwisu fundacji w WordPressie, który zespół zna, asystent AI, wspólne logowanie, panel systemów, platforma szkoleniowa PsychON i design system.',
};
