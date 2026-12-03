import Stripe from 'stripe'
import type { Env } from './types'
import { needsShipping, shippingRegionById, type StoreProduct } from './catalog'

let stripe: { key: string; client: Stripe } | null = null
let cryptoProvider: Stripe.CryptoProvider | null = null

/**
 * stripe-node runs on Workers with the fetch HTTP client. Webhook signature
 * verification is async on this runtime (no Node crypto), so it needs the
 * SubtleCrypto provider — both cached per isolate.
 */
export function getStripe(env: Env): Stripe {
  getStripeLiveMode(env)
  if (stripe?.key !== env.STRIPE_SECRET_KEY) {
    stripe = {
      key: env.STRIPE_SECRET_KEY,
      client: new Stripe(env.STRIPE_SECRET_KEY, { httpClient: Stripe.createFetchHttpClient() }),
    }
  }
  return stripe.client
}

export function getStripeLiveMode(env: Env): boolean {
  const publishable = /^pk_(test|live)_/.exec(env.STRIPE_PUBLISHABLE_KEY)
  const secret = /^(?:sk|rk)_(test|live)_/.exec(env.STRIPE_SECRET_KEY)
  if (!publishable || publishable[1] !== secret?.[1]) {
    throw new Error('Stripe publishable and secret keys must be configured for the same mode.')
  }
  return publishable[1] === 'live'
}

export function verifyWebhookEvent(
  stripe: Stripe,
  payload: string,
  signature: string,
  secret: string,
): Promise<Stripe.Event> {
  cryptoProvider ??= Stripe.createSubtleCryptoProvider()
  return stripe.webhooks.constructEventAsync(payload, signature, secret, undefined, cryptoProvider)
}

export interface CheckoutInput {
  amount: number
  interval: 'one_time' | 'month'
  currency: string
  donor: {
    name: string
    company: string
    url: string
    handle: string
    listed: boolean
  }
  tierLabel: string | null
  siteName: string
  /** Public site origin; embedded Checkout needs a return URL. */
  siteUrl: string
}

/**
 * Creates an Embedded Checkout Session (what support.mesh2motion.org does):
 * the browser mounts the session's client_secret and Stripe renders the
 * payment form inline. Donor credit info rides along in metadata so the
 * webhook can build the supporters page without extra round-trips.
 */
export async function createDonationCheckout(
  stripe: Stripe,
  input: CheckoutInput,
): Promise<string> {
  const monthly = input.interval === 'month'
  const productName = monthly
    ? `${input.siteName} monthly support${input.tierLabel ? ` — ${input.tierLabel}` : ''}`
    : `${input.siteName} one-time donation`

  const metadata: Record<string, string> = {
    donor_name: input.donor.name,
    donor_company: input.donor.company,
    donor_url: input.donor.url,
    donor_handle: input.donor.handle,
    donor_listed: input.donor.listed ? '1' : '0',
  }

  const session = await stripe.checkout.sessions.create({
    ui_mode: 'embedded',
    mode: monthly ? 'subscription' : 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: input.currency,
          unit_amount: input.amount,
          product_data: { name: productName },
          ...(monthly ? { recurring: { interval: 'month' as const } } : {}),
        },
      },
    ],
    metadata,
    // Embedded Checkout always requires somewhere to return to. `if_required`
    // keeps card payments inline; redirect-based methods come back here.
    return_url: `${input.siteUrl}/donate`,
    redirect_on_completion: 'if_required',
    ...(monthly
      ? { subscription_data: { metadata } }
      : { submit_type: 'donate' as const }),
  })

  return session.client_secret as string
}

export interface StoreCartItem {
  product: StoreProduct
  quantity: number
  /** Chosen apparel size; only for products that declare `sizes`. */
  size?: string
  variant?: NonNullable<StoreProduct['printfulVariants']>[number]
}

export interface StoreCheckoutInput {
  items: StoreCartItem[]
  checkoutId: string
  automaticTax: boolean
  currency: string
  /** Public site origin, e.g. https://pckt.wiki */
  siteUrl: string
  /** Region whose countries and rate apply; required when the cart ships. */
  shippingRegionId?: string
  /** AT Protocol handle of a signed-in buyer, when known. */
  buyerHandle?: string
}

/** Line-item name with the size appended, e.g. "Joy — M". */
export function itemName(item: StoreCartItem): string {
  const option = item.variant?.label ?? item.size
  return option ? `${item.product.name} — ${option}` : item.product.name
}

/**
 * Hosted Checkout for the store. A hosted session keeps shipping, tax and
 * payment-method changes in Stripe's hands, and returns a URL the browser can
 * simply navigate to. Physical and print-on-demand carts collect a shipping
 * address and the region's flat rate; digital-only carts skip both.
 */
export async function createStoreCheckout(
  stripe: Stripe,
  input: StoreCheckoutInput,
): Promise<string> {
  const { items, currency, siteUrl } = input
  const metadata: Record<string, string> = { store: '1', store_checkout: input.checkoutId }
  if (input.buyerHandle) metadata.buyer_handle = input.buyerHandle

  const ships = needsShipping(items.map((item) => item.product))
  const region = shippingRegionById(input.shippingRegionId)
  if (ships && !region) throw new Error('Choose a shipping region.')

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: items.map((item) => ({
      quantity: item.quantity,
      price_data: {
        currency,
        unit_amount: item.product.amount,
        product_data: {
          name: itemName(item),
          ...(item.product.description ? { description: item.product.description } : {}),
          ...(item.product.image ? { images: [item.product.image] } : {}),
        },
      },
    })),
    customer_creation: 'always',
    ...(input.automaticTax ? { automatic_tax: { enabled: true } } : {}),
    allow_promotion_codes: true,
    billing_address_collection: 'auto',
    ...(ships && region
      ? {
          // Restrict the address to the chosen region so the cheaper rate
          // cannot be paired with an address outside it.
          shipping_address_collection: {
            allowed_countries: region.countries as Stripe.Checkout.SessionCreateParams.ShippingAddressCollection.AllowedCountry[],
          },
          phone_number_collection: { enabled: true },
          shipping_options: [
            {
              shipping_rate_data: {
                type: 'fixed_amount' as const,
                display_name: `${region.label} shipping`,
                fixed_amount: { amount: region.amount, currency },
              },
            },
          ],
        }
      : {}),
    metadata,
    success_url: `${siteUrl}/store/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl}/store`,
  }, { idempotencyKey: `store:${input.checkoutId}` })

  if (!session.url) throw new Error('Stripe did not return a Checkout URL.')
  return session.url
}
