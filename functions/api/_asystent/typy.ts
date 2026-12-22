// Typy narzędzia czatu (MIX-3272). Bez handlerów → nie tworzy trasy.
// Kopia strukturalna interfejsu rdzenia asystenta (asystent-rdzen, src/narzedzia/rejestr.ts):
// strona nie importuje rdzenia, więc kształt musi zostać zgodny ręcznie.

export interface DefinicjaNarzedzia {
  name: string;
  description: string;
  /** Schemat JSON argumentów. */
  parameters: Record<string, unknown>;
}

export interface KontekstNarzedzia<K = unknown> {
  dane: K;
  signal: AbortSignal;
}

export interface WynikNarzedzia {
  dlaModelu: string;
  karty?: { tytul: string; opis?: string; url: string; przycisk?: string }[];
}

export interface Narzedzie<T = unknown, K = unknown> {
  definicja: DefinicjaNarzedzia;
  /** Zwraca sprawdzone argumenty albo rzuca. */
  waliduj(argumenty: unknown): T;
  wykonaj(arg: T, kontekst: KontekstNarzedzia<K>): Promise<WynikNarzedzia>;
  limitCzasuMs?: number;
}
