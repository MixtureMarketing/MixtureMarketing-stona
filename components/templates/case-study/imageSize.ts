import { SanityImage } from '@/types/sanity';

/**
 * Wymiary obrazu z identyfikatora zasobu Sanity (`image-<hash>-<szer>x<wys>-<ext>`).
 * Daje width/height na <img> (rezerwacja miejsca = brak CLS) bez dodatkowego zapytania do CMS.
 * Brak lub zły format = null; wołający ma wtedy użyć własnego aspect-ratio.
 */
export function getImageSize(image: SanityImage | null | undefined) {
  const ref = image?.asset?._ref;
  if (typeof ref !== 'string') return null;
  const match = /^image-[^-]+-(\d+)x(\d+)-[a-z0-9]+$/i.exec(ref);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}
