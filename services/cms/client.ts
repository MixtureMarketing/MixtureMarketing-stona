import { createClient, type SanityClient } from '@sanity/client';
import imageUrlBuilder, { type SanityImageSource } from '@sanity/image-url';
import { localImageSrc } from '@/utils/localImage';

export { LOCAL_IMAGE_PREFIX, localImage, localImageSrc } from '@/utils/localImage';

const projectId = import.meta.env.VITE_SANITY_PROJECT_ID;
const dataset = import.meta.env.VITE_SANITY_DATASET || 'production';
const apiVersion = import.meta.env.VITE_SANITY_API_VERSION || '2024-01-21';

/**
 * Błąd POBRANIA z Sanity (timeout, 429, 5xx, offline) — w odróżnieniu od `null`,
 * które oznacza „nie ma takiego dokumentu”. Szablony pokazują przy nim stan błędu
 * z „Spróbuj ponownie”, a NIE `NotFound` z `noindex` (chwilowa awaria Sanity nie
 * może wyindeksować strony ani wypalić 404 w prerenderze).
 */
export class CmsUnavailableError extends Error {
  constructor(context: string, cause?: unknown) {
    super(
      `Sanity niedostępne (${context}): ${cause instanceof Error ? cause.message : String(cause)}`,
    );
    this.name = 'CmsUnavailableError';
  }
}

/** Brak VITE_SANITY_PROJECT_ID w buildzie (np. lokalny build bez pliku ze zmiennymi). */
export const isCmsConfigured = Boolean(projectId && String(projectId).trim());

/**
 * Bez projectId `createClient` rzuca przy ładowaniu modułu (komunikat o brakującym
 * `projectId`), a Vite zgłasza to jako `vite:preloadError` i strona się przeładowuje.
 * Zamiast tego: jeden jawny błąd w konsoli i klient, którego pobrania kończą się
 * `CmsUnavailableError` — sekcje zależne od CMS pokazują swój istniejący stan błędu/pusty.
 */
const createUnconfiguredClient = (): SanityClient => {
  console.error(
    '[CMS] Brak VITE_SANITY_PROJECT_ID w buildzie: treści z Sanity są niedostępne (ustaw zmienną i zbuduj ponownie).',
  );
  const reason = new CmsUnavailableError('konfiguracja', new Error('brak VITE_SANITY_PROJECT_ID'));
  return {
    clientConfig: { projectId: '', dataset },
    fetch: () => Promise.reject(reason),
  } as unknown as SanityClient;
};

export const client: SanityClient = isCmsConfigured
  ? createClient({ projectId, dataset, apiVersion, useCdn: false })
  : createUnconfiguredClient();

const builder = imageUrlBuilder(client);
type UrlBuilder = ReturnType<typeof builder.image>;

type LocalCrop = { w?: number; h?: number; fit?: string };

/**
 * Atrapa łańcucha buildera dla zdjęcia z repo: `url()` daje ścieżkę lokalną.
 * MIX-3373: przy width+height (kadr karty i hero) ścieżka dostaje `?w=&h=&fit=` jak adres z Sanity,
 * bo bramka 16:9 (scripts/lib/proportions.mjs, `cropBox`) czyta kadr z adresu. Serwer plików
 * statycznych ignoruje zapytanie, a kadr na ekranie robi `object-cover`. Sama szerokość (galeria)
 * = sama ścieżka. Pozostałe metody (auto, quality…) nic nie zmieniają.
 */
const localBuilder = (src: string, crop: LocalCrop = {}): UrlBuilder => {
  const url = () => {
    if (!crop.w || !crop.h) return src;
    const q = new URLSearchParams({ w: String(crop.w), h: String(crop.h) });
    if (crop.fit) q.set('fit', crop.fit);
    return `${src}?${q}`;
  };
  const chain: UrlBuilder = new Proxy({} as UrlBuilder, {
    get: (_t, prop) => {
      if (prop === 'url' || prop === 'toString') return url;
      if (prop === 'width') return (v: number) => localBuilder(src, { ...crop, w: v });
      if (prop === 'height') return (v: number) => localBuilder(src, { ...crop, h: v });
      if (prop === 'fit') return (v: string) => localBuilder(src, { ...crop, fit: v });
      return () => chain;
    },
  });
  return chain;
};

export function urlFor(source: SanityImageSource): UrlBuilder {
  const local = localImageSrc(source);
  if (local) return localBuilder(local);
  // auto=format: WebP/AVIF zamiast PNG/JPG (PNG z CMS ważyły do 3 MB).
  return builder.image(source).auto('format');
}

// Simple In-Memory Cache
const cache = new Map<string, { data: unknown; timestamp: number }>();
const CACHE_TTL = 1000 * 60 * 5; // 5 minutes

export async function fetchWithCache<T>(
  query: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const cacheKey = JSON.stringify({ query, params });
  const cached = cache.get(cacheKey);

  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data as T;
  }

  const data = await client.fetch(query, params);
  cache.set(cacheKey, { data, timestamp: Date.now() });
  return data;
}
