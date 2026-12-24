// Powolna blokada: sonda kalendarza pada długo po pokazaniu wyniku. Układ wyniku ma wtedy zostać,
// żeby przyciski nie przeskoczyły pod palcem. jsdom nie liczy układu, więc miejsce sprawdza drzewo:
// te same węzły, te same klasy, ta sama liczba elementów.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CalculatorResult from './CalculatorResult';
import BookingEmbed from './BookingEmbed';

const probe = vi.fn();
const reachable = () => probe.mockResolvedValue(undefined);
/** Sonda, której błąd test wywołuje w wybranej chwili. */
const later = () => {
  let fail: (e: Error) => void = () => {};
  probe.mockReturnValue(new Promise((_r, reject) => (fail = reject)));
  return () => act(async () => fail(new TypeError('Failed to fetch')));
};

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const callLink = () => screen.queryByRole('link', { name: 'Umów rozmowę' });
const contactLink = () => screen.queryByRole('link', { name: 'Przejdź do strony kontaktu' });
const frame = () => document.querySelector('iframe');
const load = () => fireEvent.load(frame()!);
const result = () => screen.getByTestId('calc-result');
const block = () => screen.queryByTestId('calc-booking-block');
const embed = () => screen.getByTestId('booking-embed');
/** Pudełko o rozmiarze ramki: bezpośrednie dziecko sekcji kalendarza. */
const sizedBoxes = () =>
  Array.from(embed().children).filter((el) =>
    ['w-full', 'h-[600px]', 'md:h-[640px]'].every((c) => el.classList.contains(c)),
  );

const TWO_COLUMNS = 'grid gap-6 lg:grid-cols-2 lg:items-start';
const INVITE =
  'Twoja konfiguracja jest już u nas. Kliknij wolny termin, a rozmowę dopiszemy do kalendarza.';

/** Wynik pokazuje się kilka sekund po wejściu na stronę, więc „od wyniku” to nie „od zera”. */
const BEFORE_RESULT_MS = 7000;

async function show({ timeline = false } = {}) {
  await tick(BEFORE_RESULT_MS);
  render(
    <MemoryRouter>
      <CalculatorResult
        priceRange={{ min: 1000, max: 2000 }}
        onReset={() => {}}
        booking={(onStatus) => <BookingEmbed onStatus={onStatus} />}
        timeline={timeline ? <div data-testid="timeline" /> : null}
      />
    </MemoryRouter>,
  );
  await tick();
}

/** Stan wyniku przed błędem sondy: to, co ma nie drgnąć. */
function snapshot() {
  const actions = screen.getByTestId('calc-result-actions');
  const nodes = (el: Element) =>
    Array.from(el.children, (c) => [c, c.getAttribute('class')] as const);
  const [box] = sizedBoxes();
  return {
    actions,
    actionsClass: actions.getAttribute('class'),
    buttons: nodes(actions),
    block: block()!,
    blockChildren: Array.from(block()!.children),
    embedCount: embed().children.length,
    boxIndex: Array.from(embed().children).indexOf(box),
  };
}

function expectLayoutKept(before: ReturnType<typeof snapshot>) {
  expect(result().getAttribute('class')).toBe(TWO_COLUMNS);
  expect(block()).toBe(before.block);
  expect(Array.from(block()!.children)).toEqual(before.blockChildren);
  expect(frame()).toBeNull();

  expect(callLink()).toHaveAttribute('href', '/contact/');
  expect(contactLink()).toBeNull();

  const actions = screen.getByTestId('calc-result-actions');
  expect(actions).toBe(before.actions);
  expect(actions.getAttribute('class')).toBe(before.actionsClass);
  expect(actions.children).toHaveLength(2);
  before.buttons.forEach(([node, className], i) => {
    expect(actions.children[i]).toBe(node);
    expect(node.getAttribute('class')).toBe(className);
  });

  expect(embed().textContent).toContain('Kalendarz się nie załadował');
  expect(embed().textContent).not.toContain('Kliknij wolny termin');
  expect(embed().children).toHaveLength(before.embedCount);
  expect(sizedBoxes()).toHaveLength(1);
  expect(Array.from(embed().children).indexOf(sizedBoxes()[0])).toBe(before.boxIndex);
}

function expectOneColumn() {
  expect(result().getAttribute('class')).toBeNull();
  expect(block()).toBeNull();
  expect(frame()).toBeNull();
  expect(callLink()).toHaveAttribute('href', '/contact/');
}

beforeEach(() => {
  vi.useFakeTimers();
  probe.mockReset();
  reachable();
  vi.stubGlobal('fetch', probe);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('K1: sonda pada później niż 1 s po pokazaniu wyniku', () => {
  describe.each([
    ['bez osi czasu', false],
    ['z osią czasu', true],
  ])('K1: %s', (_n, timeline) => {
    it.each([1001, 4000, 10000, 135800])(
      'K1: błąd po %i ms, ramka bez `load`: układ i przyciski zostają',
      async (at) => {
        const fail = later();
        await show({ timeline });
        await tick(at);
        const before = snapshot();
        await fail();
        expectLayoutKept(before);
        expect(screen.queryAllByTestId('timeline')).toHaveLength(timeline ? 1 : 0);
        await tick(10000);
        expectLayoutKept(before);
      },
    );

    it.each([
      [1001, 0],
      [1001, 1000],
      [4000, 50],
      [10000, 1000],
      [135800, 0],
      [135800, 1000],
    ])(
      'K1: błąd po %i ms, `load` strony błędu %i ms wcześniej: układ i przyciski zostają',
      async (at, gap) => {
        const fail = later();
        await show({ timeline });
        await tick(at - gap);
        load();
        await tick(gap);
        const before = snapshot();
        await fail();
        expectLayoutKept(before);
        expect(screen.queryAllByTestId('timeline')).toHaveLength(timeline ? 1 : 0);
      },
    );
  });

  // Noga odmowna: szybka blokada jak dotąd.
  it.each([
    ['bez `load`', false],
    ['z `load`', true],
  ])('K1: błąd równo po 1000 ms (%s): jedna kolumna, bez bloku kalendarza', async (_n, loads) => {
    const fail = later();
    await show();
    await tick(1000);
    if (loads) load();
    await fail();
    expectOneColumn();
    expect(screen.queryByText(/Kalendarz się nie załadował/)).toBeNull();
  });
});

describe('K2: awarii samej ramki (sonda przechodzi) przeglądarka nie wykryje', () => {
  it('K2: `load` i sonda OK: bez przycisku, link zapasowy do /contact/, także po 136 s', async () => {
    await show();
    load();
    for (const ms of [0, 136000]) {
      await tick(ms);
      expect(callLink()).toBeNull();
      expect(contactLink()).toHaveAttribute('href', '/contact/');
      expect(frame()).not.toBeNull();
      expect(screen.queryByText(/Kalendarz się nie załadował/)).toBeNull();
    }
  });
});

describe('K3: przestawienie zegara systemowego nie zmienia decyzji', () => {
  const HOUR = 3_600_000;
  /** Kontrola: przesuwa się tylko zegar systemowy, `performance.now()` stoi. */
  function moveClock(by: number) {
    const [wall, mono] = [Date.now(), performance.now()];
    vi.setSystemTime(wall + by);
    expect(Date.now()).toBe(wall + by);
    expect(performance.now()).toBe(mono);
  }

  it('K3: `load` i błąd po 50 ms, zegar w przód o godzinę: nadal blokada', async () => {
    const fail = later();
    await show();
    load();
    moveClock(HOUR);
    await tick(50);
    await fail();
    expectOneColumn();
  });

  it('K3: `load` i błąd po 4 s, zegar wstecz o godzinę: załadowana ramka zostaje', async () => {
    const fail = later();
    await show();
    load();
    const loaded = frame();
    await tick(4000);
    moveClock(-HOUR);
    await fail();
    expect(frame()).toBe(loaded);
    expect(result().getAttribute('class')).toBe(TWO_COLUMNS);
    expect(callLink()).toHaveAttribute('href', '/contact/');
  });

  it('K3: błąd 50 ms po wyniku, zegar w przód o godzinę: jedna kolumna', async () => {
    const fail = later();
    await show();
    moveClock(HOUR);
    await tick(50);
    await fail();
    expectOneColumn();
  });

  it('K3: błąd 4 s po wyniku, zegar wstecz o godzinę: układ zostaje', async () => {
    const fail = later();
    await show();
    await tick(4000);
    const before = snapshot();
    moveClock(-HOUR);
    await fail();
    expectLayoutKept(before);
  });
});

describe('K4: działający kalendarz wygląda jak dziś', () => {
  it.each([
    ['bez osi czasu', false],
    ['z osią czasu', true],
  ])('K4: `load` i sonda OK, %s: ten sam układ i te same teksty', async (_n, timeline) => {
    await show({ timeline });
    load();
    await tick(10000);
    expect(result().getAttribute('class')).toBe(TWO_COLUMNS);
    expect(block()).toContainElement(embed());
    const [title, invite, box] = Array.from(embed().children);
    expect(embed().children).toHaveLength(3);
    expect(title.textContent).toBe('Wybierz termin rozmowy');
    expect(invite.textContent).toBe(INVITE);
    expect(box.getAttribute('class')).toBe(
      'w-full h-[600px] md:h-[640px] overflow-hidden rounded-2xl border border-gray-100 bg-white',
    );
    expect(box.children).toHaveLength(1);
    expect(box.children[0]).toBe(frame());
    expect(box.textContent).toBe('');
    const slot = screen.getByTestId('calc-result-actions').children[0];
    expect(slot.textContent).toBe('Umów rozmowę');
    expect(slot.getAttribute('style')).toBe('visibility: hidden;');
    expect(contactLink()).toHaveAttribute('href', '/contact/');
    expect(screen.queryAllByTestId('timeline')).toHaveLength(timeline ? 1 : 0);
  });
});
