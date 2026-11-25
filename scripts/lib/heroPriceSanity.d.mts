export interface HeroPriceSection {
  _id?: string;
  category: string;
  packages?: Array<{ _id?: string; title?: string; price?: string | number | null } | null> | null;
}
export const HERO_PRICE_QUERY: string;
export function parsePrice(price: unknown): number | null;
export function minPrices(sections: HeroPriceSection[] | null | undefined): Record<string, number>;
export function compareHeroPrices(
  items: ReadonlyArray<{ category: string; from: number }>,
  sections: HeroPriceSection[],
): string[];
export function readHeroItems(src: string): Array<{ category: string; from: number }>;
