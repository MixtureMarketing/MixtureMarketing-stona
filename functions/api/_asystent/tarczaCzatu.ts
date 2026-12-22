// MIX-3897: klucz Prompt Shields i dobowy limit jej wywołań. Do logów idą wyłącznie stałe nazwy, kody
// i liczby, nigdy klucz, adres ani treść. Bez handlerów → nie tworzy trasy.
import { BladTarczy, type TarczaPromptu } from 'asystent-rdzen';
import type { LicznikAtomowy } from './licznikD1';

/** Najwięcej wywołań Prompt Shields na dobę UTC. */
export const LIMIT_TARCZY_DZIENNIE = 1000;
const TTL_LICZNIKA_S = 2 * 86400;

// Cały adres: https, dokładnie <konto>.<sufiks z listy>, bez danych logowania, portu i kropki na końcu.
// Sprawdzany jest surowy tekst, bo `new URL` po cichu poprawia adresy (ukośniki, port 443, znaki %).
const ADRES_AZURE =
  /^https:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.(?:cognitiveservices\.azure\.com|openai\.azure\.com|services\.ai\.azure\.com)(?:\/[a-z0-9._~/-]*)?$/i;

function konto(adres: unknown): string | null {
  if (typeof adres !== 'string') return null;
  return ADRES_AZURE.exec(adres)?.[1]?.toLowerCase() ?? null;
}

const niepusty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

export interface SrodowiskoTarczy {
  AZURE_OPENAI_KEY?: string;
  AZURE_OPENAI_ENDPOINT?: string;
  AZURE_CONTENT_SAFETY_KEY?: string;
  AZURE_CONTENT_SAFETY_ENDPOINT?: string;
}

/** Własny klucz tarczy, a bez niego klucz modelu, ale tylko do tego samego konta Azure; inaczej null. */
export function kluczTarczy(env: SrodowiskoTarczy): string | null {
  if (niepusty(env.AZURE_CONTENT_SAFETY_KEY)) return env.AZURE_CONTENT_SAFETY_KEY;
  if (!niepusty(env.AZURE_OPENAI_KEY)) return null;
  const tarczy = konto(env.AZURE_CONTENT_SAFETY_ENDPOINT);
  if (tarczy === null || tarczy !== konto(env.AZURE_OPENAI_ENDPOINT)) return null;
  return env.AZURE_OPENAI_KEY;
}

/**
 * Każde wywołanie najpierw zwiększa licznik doby w D1. Ponad limit i przy błędzie licznika rzuca bez
 * wołania tarczy, więc strażnik rdzenia blokuje wiadomość.
 */
export function tarczaZLimitem(tarcza: TarczaPromptu, licznik: LicznikAtomowy): TarczaPromptu {
  return {
    async sprawdz(tresc, dokumenty) {
      let n: number;
      try {
        const dzien = new Date(Date.now()).toISOString().slice(0, 10);
        n = await licznik.zwieksz(`tarcza:${dzien}`, TTL_LICZNIKA_S);
      } catch (e) {
        console.error('[asystent] tarcza: błąd licznika');
        throw e;
      }
      if (n > LIMIT_TARCZY_DZIENNIE) {
        console.error('[asystent] tarcza: limit dobowy wyczerpany');
        throw new Error('limit tarczy');
      }
      try {
        return await tarcza.sprawdz(tresc, dokumenty);
      } catch (e) {
        const kod = e instanceof BladTarczy ? `${e.kod} ${e.status ?? '-'}` : 'nieznany';
        console.error(`[asystent] tarcza: błąd ${kod}`);
        throw e;
      }
    },
  };
}
