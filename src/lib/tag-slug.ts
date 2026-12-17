const LEGACY_TAG_SLUGS: Record<string, string> = {
  'exchange-rate': 'exchange-rate',
  'high-oil-price': 'high-oil-price',
  'high-oil-price-support': 'high-oil-price-support',
  mdd: 'MDD',
};

/**
 * Preserve existing public tag URLs when source tags differ only by case.
 * The tag text itself remains unchanged; this only stabilizes its URL.
 */
export function getTagSlug(tag: string) {
  const rawSlug = encodeURIComponent(tag.trim().replace(/\s+/g, '-'));
  return LEGACY_TAG_SLUGS[rawSlug.toLowerCase()] || rawSlug;
}
