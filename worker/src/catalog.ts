/**
 * Store catalogue.
 *
 * Prices live here rather than in the Stripe dashboard so a product change is
 * a code change with review, and test/live mode share the same list. Checkout
 * sends them as inline `price_data`, which means no Products or Prices need to
 * exist in Stripe before the first sale.
 *
 * Replace the placeholder rows before going live. `kind` decides fulfilment:
 *   physical — you pack and post it; Checkout collects a shipping address
 *   pod      — print-on-demand partner produces and ships it
 *   digital  — no shipping; the buyer gets a download link after payment
 */

export type ProductKind = 'physical' | 'pod' | 'digital'

export interface StoreProduct {
  /** Stable slug used in carts and order rows. Changing it breaks old links. */
  id: string
  name: string
  description: string
  /** Price in minor units (cents). */
  amount: number
  kind: ProductKind
  /** Optional absolute image URL shown in Stripe Checkout. */
  image?: string
  /** Digital goods: absolute URL of the file the buyer downloads. */
  file?: string
  /** Apparel sizes this product is sold in, in display order. */
  sizes?: string[]
  active?: boolean
}

export const STORE_PRODUCTS: StoreProduct[] = [
  {
    // Test product: a real physical row so the whole flow can be exercised.
    // Price and copy are placeholders; replace before launch.
    id: 'joy',
    name: 'Joy',
    description: 'Test physical product. Unisex fit, sizes S–XL.',
    amount: 2500,
    kind: 'physical',
    sizes: ['S', 'M', 'L', 'XL'],
    // Flip to true together with the frontend deploy: the live bundle does
    // not know about sizes yet, so an active row would fail checkout.
    active: false,
  },
  {
    id: 'osean-tee',
    name: 'OSEAN WORLD tee',
    description: 'Heavyweight cotton tee, printed to order. Unisex sizes S–3XL.',
    amount: 3200,
    kind: 'pod',
    active: false,
  },
  {
    id: 'pckt-sticker-pack',
    name: 'pckt sticker pack',
    description: 'Five die-cut vinyl stickers. Weatherproof, laptop-sized.',
    amount: 900,
    kind: 'physical',
    active: false,
  },
  {
    id: 'pckt-print',
    name: 'pckt risograph print',
    description: 'A4 two-colour print, signed and posted by hand.',
    amount: 1800,
    kind: 'physical',
    active: false,
  },
  {
    id: 'theme-pack',
    name: 'pckt theme pack',
    description: 'Twelve extra wiki palettes as a downloadable pack.',
    amount: 600,
    kind: 'digital',
    file: 'https://pckt.wiki/downloads/pckt-theme-pack.zip',
    active: false,
  },
]

/** Products a buyer can actually order right now. */
export function activeProducts(): StoreProduct[] {
  return STORE_PRODUCTS.filter((product) => product.active !== false)
}

export function productById(id: string): StoreProduct | undefined {
  return activeProducts().find((product) => product.id === id)
}

export function needsShipping(products: StoreProduct[]): boolean {
  return products.some((product) => product.kind !== 'digital')
}

/**
 * Where we ship and what it costs, per region.
 *
 * Hosted Checkout cannot price shipping from the buyer's country by itself —
 * `shipping_options` apply to every allowed country. So the storefront asks the
 * buyer to pick a region *before* checkout; the Worker then restricts the
 * address to that region's countries and attaches its rate. A buyer cannot
 * select a cheaper region and still enter an address outside it.
 *
 * Amounts are placeholders (cents) until the real postage table is supplied.
 */
export interface ShippingRegion {
  id: string
  label: string
  /** ISO 3166-1 alpha-2 codes Checkout will accept for this region. */
  countries: string[]
  /** Flat rate in minor units for the whole order. */
  amount: number
}

export const SHIPPING_REGIONS: ShippingRegion[] = [
  { id: 'us', label: 'United States', countries: ['US'], amount: 600 },
  { id: 'ca', label: 'Canada', countries: ['CA'], amount: 900 },
  { id: 'uk-ie', label: 'UK & Ireland', countries: ['GB', 'IE'], amount: 1000 },
  {
    id: 'eu',
    label: 'Europe',
    countries: ['DE', 'FR', 'NL', 'BE', 'ES', 'IT', 'SE', 'DK', 'NO', 'FI'],
    amount: 1200,
  },
  { id: 'au-nz', label: 'Australia & New Zealand', countries: ['AU', 'NZ'], amount: 1600 },
  { id: 'jp', label: 'Japan', countries: ['JP'], amount: 1400 },
]

export function shippingRegionById(id: string | undefined): ShippingRegion | undefined {
  if (!id) return undefined
  return SHIPPING_REGIONS.find((region) => region.id === id)
}

/** Every country we ship to, across all regions. */
export const SHIPPING_COUNTRIES = [
  ...new Set(SHIPPING_REGIONS.flatMap((region) => region.countries)),
] as const
