// Po wysłaniu wyceny jedna droga do rozmowy. Kalendarz widoczny = bez przycisku
// „Umów rozmowę”; wyłączony, zablokowany albo za wolny = przycisk.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import CalculatorResult from './CalculatorResult';
import { HANDOFF_VERSION, handoffState, type CalculatorHandoff } from './calculatorHandoff';
import BookingEmbed, {
  BLOCKED_LOAD_WINDOW_MS,
  BOOKING_LOAD_TIMEOUT_MS,
  CALENDAR_PROBE_SRC,
} from './BookingEmbed';

const probe = vi.fn();
const reachable = () => probe.mockResolvedValue(undefined);
const blocked = () => probe.mockRejectedValue(new TypeError('Failed to fetch'));
const hanging = () => probe.mockReturnValue(new Promise(() => {}));
/** Sonda, której błąd test wywołuje w wybranej chwili. */
const later = () => {
  let fail: (e: Error) => void = () => {};
  probe.mockReturnValue(new Promise((_r, reject) => (fail = reject)));
  return () => act(async () => fail(new TypeError('Failed to fetch')));
};

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const callLink = () => screen.queryByRole('link', { name: 'Umów rozmowę' });
const frame = () => document.querySelector('iframe');
const contactLink = () => screen.queryByRole('link', { name: 'Przejdź do strony kontaktu' });
const load = () => fireEvent.load(frame()!);
const HANDOFF: CalculatorHandoff = { v: HANDOFF_VERSION, email: 'jan@firma.pl', text: 'opis' };

async function show({ on = true, timeline = false, handoff = false } = {}) {
  render(
    <MemoryRouter>
      <CalculatorResult
        priceRange={{ min: 1000, max: 2000 }}
        onReset={() => {}}
        booking={on ? (onStatus) => <BookingEmbed onStatus={onStatus} /> : null}
        timeline={timeline ? <div data-testid="timeline" /> : null}
        handoff={handoff ? HANDOFF : null}
      />
    </MemoryRouter>,
  );
  await tick();
}

beforeEach(() => {
  vi.useFakeTimers();
  probe.mockReset();
  reachable();
  vi.stubGlobal('fetch', probe);
});
afterEach(() => vi.useRealTimers());

describe('przełącznik wyłączony', () => {
  it('przycisk widoczny od razu, bez ramki i bez sondy', async () => {
    await show({ on: false, handoff: true });
    expect(callLink()).toHaveAttribute('href', '/contact/');
    expect(screen.getByTestId('calc-result').textContent).toContain('przeniesiemy');
    expect(frame()).toBeNull();
    expect(probe).not.toHaveBeenCalled();
  });
});

describe('kalendarz włączony i widoczny', () => {
  it('bez przycisku w trakcie ładowania, po załadowaniu i długo po limicie', async () => {
    await show({ handoff: true });
    expect(frame()).not.toBeNull();
    expect(callLink()).toBeNull();
    load();
    await tick(BOOKING_LOAD_TIMEOUT_MS * 3);
    expect(callLink()).toBeNull();
    expect(screen.getByTestId('calc-result').textContent).not.toContain('przeniesiemy');
    expect(screen.getByTestId('booking-embed')).toBeInTheDocument();
  });

  it('sonda: no-cors, bez ciasteczek i bez adresu strony, na domenę kalendarza', async () => {
    await show();
    expect(probe.mock.calls).toEqual([
      [
        CALENDAR_PROBE_SRC,
        { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' },
      ],
    ]);
    expect(new URL(CALENDAR_PROBE_SRC).host).toBe('calendar.google.com');
  });
});

describe('kalendarz się nie ładuje', () => {
  it.each([
    ['przed `load` ramki', false],
    ['po `load` ramki (strona błędu przeglądarki)', true],
  ])('zablokowany %s: przycisk, bez pustej ramki, jedna kolumna', async (_n, loadFirst) => {
    const fail = later();
    await show({ handoff: true });
    if (loadFirst) load();
    expect(callLink()).toBeNull();
    await fail();
    expect(callLink()).toHaveAttribute('href', '/contact/');
    expect(screen.getByTestId('calc-result').textContent).toContain('przeniesiemy');
    expect(frame()).toBeNull();
    expect(screen.queryByTestId('calc-booking-block')).toBeNull();
    expect(screen.getByTestId('calc-result').getAttribute('class')).toBeNull();
  });

  it('zablokowany przy włączonej osi czasu: oś zostaje, przycisk jest', async () => {
    blocked();
    await show({ timeline: true });
    expect(callLink()).not.toBeNull();
    expect(screen.queryByTestId('calc-booking-block')).toBeNull();
    expect(screen.getByTestId('timeline')).toBeInTheDocument();
    expect(screen.getByTestId('calc-result').children).toHaveLength(2);
  });

  it.each([
    ['ramka bez `load`', reachable, false],
    ['sonda bez odpowiedzi', hanging, true],
    ['nic nie odpowiada', hanging, false],
  ])('limit czasu (%s): przycisk dokładnie po limicie, ramka zostaje', async (_n, net, loads) => {
    net();
    await show();
    if (loads) load();
    await tick(BOOKING_LOAD_TIMEOUT_MS - 1);
    expect(callLink()).toBeNull();
    await tick(1);
    expect(callLink()).toHaveAttribute('href', '/contact/');
    expect(frame()).not.toBeNull();
  });

  it('limit czasu to 6 s', () => {
    expect(BOOKING_LOAD_TIMEOUT_MS).toBe(6000);
  });
});

describe('droga zapasowa przy widocznym kalendarzu', () => {
  function Target() {
    return <div data-testid="state">{JSON.stringify(useLocation().state)}</div>;
  }

  it('link do /contact/ przy kalendarzu, z danymi formularza jak przycisk', async () => {
    render(
      <MemoryRouter>
        <Routes>
          <Route
            path="/"
            element={
              <CalculatorResult
                priceRange={{ min: 1000, max: 2000 }}
                onReset={() => {}}
                booking={(onStatus) => <BookingEmbed onStatus={onStatus} />}
                handoff={HANDOFF}
              />
            }
          />
          <Route path="/contact/" element={<Target />} />
        </Routes>
      </MemoryRouter>,
    );
    await tick();
    load();
    await tick(BOOKING_LOAD_TIMEOUT_MS * 3);
    expect(screen.getByTestId('calc-booking-block')).toContainElement(contactLink());
    fireEvent.click(contactLink()!);
    expect(JSON.parse(screen.getByTestId('state').textContent!)).toEqual(handoffState(HANDOFF));
  });

  it('przycisk raz pokazany zostaje po spóźnionym kalendarzu, ten sam węzeł z fokusem', async () => {
    await show();
    await tick(BOOKING_LOAD_TIMEOUT_MS);
    const button = callLink()!;
    button.focus();
    load();
    await tick();
    expect(callLink()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(frame()).not.toBeNull();
    expect(contactLink()).toBeNull();
  });

  it('sonda pada po limicie, załadowana ramka zostaje, przycisk też', async () => {
    let fail: (e: Error) => void = () => {};
    probe.mockReturnValue(new Promise((_r, reject) => (fail = reject)));
    await show();
    load();
    await tick(BOOKING_LOAD_TIMEOUT_MS + 4000);
    await act(async () => fail(new TypeError('Failed to fetch')));
    expect(frame()).not.toBeNull();
    expect(callLink()).not.toBeNull();
  });

  it('okno blokady to 1 s', () => {
    expect(BLOCKED_LOAD_WINDOW_MS).toBe(1000);
  });

  it.each([0, 50, 999, BLOCKED_LOAD_WINDOW_MS])(
    'sonda pada %i ms po `load`: ramka znika, przycisk jest',
    async (ms) => {
      const fail = later();
      await show();
      load();
      await tick(ms);
      expect(callLink()).toBeNull();
      await fail();
      expect(frame()).toBeNull();
      expect(screen.queryByTestId('calc-booking-block')).toBeNull();
      expect(callLink()).toHaveAttribute('href', '/contact/');
    },
  );

  it.each([BLOCKED_LOAD_WINDOW_MS + 1, 4000, BOOKING_LOAD_TIMEOUT_MS - 1, 10000])(
    'sonda pada %i ms po `load`: ta sama ramka zostaje, przycisk obok',
    async (ms) => {
      const fail = later();
      await show();
      load();
      const loaded = frame();
      await tick(ms);
      await fail();
      expect(frame()).toBe(loaded);
      expect(screen.getByTestId('calc-booking-block')).toBeInTheDocument();
      expect(callLink()).toHaveAttribute('href', '/contact/');
      await tick(BOOKING_LOAD_TIMEOUT_MS * 2);
      expect(frame()).toBe(loaded);
      expect(callLink()).not.toBeNull();
    },
  );

  it('okno liczy się od `load`, nie od pokazania wyniku', async () => {
    const fail = later();
    await show();
    await tick(4000);
    load();
    await tick(50);
    await fail();
    expect(frame()).toBeNull();
    expect(callLink()).not.toBeNull();
  });

  it('kolejny `load` (nawigacja w kalendarzu) nie otwiera okna od nowa', async () => {
    const fail = later();
    await show();
    load();
    const loaded = frame();
    await tick(3000);
    load();
    await tick(50);
    await fail();
    expect(frame()).toBe(loaded);
    load();
    await tick();
    expect(frame()).toBe(loaded);
    expect(callLink()).not.toBeNull();
  });

  it('`load` po błędzie sondy, zanim ramka zniknęła: też `failed`', async () => {
    const fail = later();
    const status = vi.fn();
    render(<BookingEmbed onStatus={status} />);
    await fail();
    expect(status).toHaveBeenLastCalledWith('failed');
    await tick(BLOCKED_LOAD_WINDOW_MS * 3);
    load();
    await tick();
    expect(status).toHaveBeenLastCalledWith('failed');
  });

  it('sonda padła przed `load`: ramka znika i spóźniony `load` jej nie wraca', async () => {
    blocked();
    await show();
    await tick(BOOKING_LOAD_TIMEOUT_MS);
    expect(frame()).toBeNull();
    expect(callLink()).not.toBeNull();
  });

  // MIX-4092 (K1): jsdom nie liczy układu, więc miejsce przycisku sprawdza drzewo: te same węzły,
  // te same klasy przed i po 6 s, różni je tylko `visibility`.
  it('pokazanie przycisku w szóstej sekundzie nie przesuwa „Policz jeszcze raz”', async () => {
    hanging();
    await show({ handoff: true });
    const box = screen.getByTestId('calc-result-actions');
    const reset = screen.getByRole('button', { name: 'Policz jeszcze raz' });
    const layout = () =>
      Array.from(box.children, (el) => [el, el.getAttribute('class'), el.hasAttribute('hidden')]);
    const before = layout();
    const boxClass = box.getAttribute('class');
    expect(before).toHaveLength(2);
    const slot = box.children[0] as HTMLAnchorElement;
    expect(slot.textContent).toBe('Umów rozmowę');
    expect(box.children[1]).toBe(reset);
    expect(slot.getAttribute('style')).toBe('visibility: hidden;');
    expect(callLink()).toBeNull();
    await tick(BOOKING_LOAD_TIMEOUT_MS);
    expect(callLink()).toBe(slot);
    expect(slot.getAttribute('style') ?? '').toBe('');
    expect(layout()).toEqual(before);
    expect(box.getAttribute('class')).toBe(boxClass);
  });

  // MIX-4092 (K4, mutant V8): ukryty odnośnik zapasowy zostaje w układzie.
  it('po pokazaniu przycisku ukryty odnośnik zapasowy nadal zajmuje swoje miejsce', async () => {
    await show();
    const block = screen.getByTestId('calc-booking-block');
    const link = screen.getByRole('link', { name: 'Przejdź do strony kontaktu' });
    const row = link.parentElement!;
    const children = Array.from(block.children);
    const classes = [row.getAttribute('class'), link.getAttribute('class')];
    expect(children).toContain(row);
    await tick(BOOKING_LOAD_TIMEOUT_MS);
    expect(Array.from(block.children)).toEqual(children);
    expect(screen.getByText('Przejdź do strony kontaktu')).toBe(link);
    expect(link.parentElement).toBe(row);
    expect([row.getAttribute('class'), link.getAttribute('class')]).toEqual(classes);
    expect(row.getAttribute('style')).toBe('visibility: hidden;');
    expect(row).not.toHaveAttribute('hidden');
    expect(link).not.toHaveAttribute('style');
  });

  it('granica: sonda pada po limicie, ramka bez `load` znika jak dotąd', async () => {
    let fail: (e: Error) => void = () => {};
    probe.mockReturnValue(new Promise((_r, reject) => (fail = reject)));
    await show();
    await tick(BOOKING_LOAD_TIMEOUT_MS + 4000);
    await act(async () => fail(new TypeError('Failed to fetch')));
    expect(frame()).toBeNull();
    expect(callLink()).not.toBeNull();
    expect(contactLink()).toBeNull();
  });

  it('nigdy link i przycisk naraz; link wtórny, nie jak przycisk', async () => {
    await show();
    expect(contactLink()).not.toBeNull();
    expect(callLink()).toBeNull();
    expect(contactLink()!.className).toContain('text-sm');
    expect(contactLink()!.className).not.toContain('bg-');
    await tick(BOOKING_LOAD_TIMEOUT_MS);
    expect(callLink()).not.toBeNull();
    expect(contactLink()).toBeNull();
  });

  it.each([
    ['wyłączony', reachable, false],
    ['zablokowany', blocked, true],
  ])('kalendarz %s: sam przycisk, bez linku zapasowego', async (_n, net, on) => {
    net();
    await show({ on });
    expect(callLink()).not.toBeNull();
    expect(screen.queryByText('Przejdź do strony kontaktu')).toBeNull();
  });
});
