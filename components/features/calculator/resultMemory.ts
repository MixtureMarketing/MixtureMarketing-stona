// MIX-4092: wynik wyceny zostaje po powrocie ze strony kontaktu (Wstecz). Tylko pamięć aplikacji:
// nic w adresie, w Web Storage ani w stanie historii, a przeładowanie strony ją czyści. Kluczem jest
// wpis historii (`location.key`), więc nowe wejście na /wycena/ (link, menu) zaczyna od pustego
// formularza. Pamięć jest osobna dla każdego routera, bo klucze wpisów mają sens tylko w jego historii.
import { useContext, useState } from 'react';
import { UNSAFE_NavigationContext, useLocation } from 'react-router-dom';
import type { Answers } from '../../../lib/estimation/types';
import type { PublicQuestion, PublicQuoteResult } from '../../../services/calculatorService';

export interface ResultSnapshot {
  questions: PublicQuestion[];
  answers: Answers;
  email: string;
  phone: string;
  result: PublicQuoteResult;
}

const memory = new WeakMap<object, Map<string, ResultSnapshot>>();

export function useResultMemory() {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const { key } = useLocation();
  // Odczyt raz, przy montowaniu: tylko wtedy wynik jest odtwarzany.
  const [restored] = useState(() => memory.get(navigator)?.get(key) ?? null);
  /** Zapamiętuje wynik dla bieżącego wpisu historii; `null` = kasuje. */
  const remember = (snapshot: ResultSnapshot | null) => {
    const entries = memory.get(navigator) ?? new Map<string, ResultSnapshot>();
    if (snapshot) entries.set(key, snapshot);
    else entries.delete(key);
    memory.set(navigator, entries);
  };
  return { restored, remember };
}
