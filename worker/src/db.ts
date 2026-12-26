import type { DonorInfo, Env } from './types'
import type { ProductKind } from './catalog'
import { tierForAmount } from './config'

interface PaymentInput {
  eventId: string
  liveMode: boolean
  kind: 'one_time' | 'monthly'
  amount: number
  currency: string
  customerId: string
  subscriptionId: string | null
  sessionId?: string | null
  invoiceId?: string | null
  paidAt: string
}

function donationInsertStmt(env: Env, input: PaymentInput) {
  return env.DB.prepare(
    `INSERT INTO donations
       (event_id, kind, amount, currency, customer_id, session_id, invoice_id, subscription_id, created_at, livemode)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  ).bind(
    input.eventId,
    input.kind,
    input.amount,
    input.currency,
    input.customerId,
    input.sessionId ?? null,
    input.invoiceId ?? null,
    input.subscriptionId,
    input.paidAt,
    Number(input.liveMode),
  )
}

/**
 * Credit info rides in the INSERT values; ON CONFLICT folds the new payment
 * into the existing row. Donor-entered fields only move forward: new
 * non-empty values win, and once someone agreed to be listed they stay
 * listed. One-time payments (NULL monthly fields) never disturb an existing
 * subscription state.
 */
function supporterUpsertStmt(env: Env, input: PaymentInput, donor: DonorInfo) {
  const monthly = input.kind === 'monthly'
  return env.DB.prepare(
    `INSERT INTO supporters
       (customer_id, subscription_id, name, company, url, handle, listed, tier,
        monthly_amount, currency, subscription_status, total_paid, first_paid_at,
        last_paid_at, updated_at, livemode)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, ?14, ?15)
     ON CONFLICT(customer_id) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE supporters.name END,
       company = CASE WHEN excluded.company != '' THEN excluded.company ELSE supporters.company END,
       url = CASE WHEN excluded.url != '' THEN excluded.url ELSE supporters.url END,
       handle = CASE WHEN excluded.handle != '' THEN excluded.handle ELSE supporters.handle END,
       listed = MAX(supporters.listed, excluded.listed),
       tier = COALESCE(excluded.tier, supporters.tier),
       monthly_amount = COALESCE(excluded.monthly_amount, supporters.monthly_amount),
       subscription_id = COALESCE(excluded.subscription_id, supporters.subscription_id),
       subscription_status = COALESCE(excluded.subscription_status, supporters.subscription_status),
       total_paid = supporters.total_paid + excluded.total_paid,
       first_paid_at = COALESCE(supporters.first_paid_at, excluded.first_paid_at),
       last_paid_at = excluded.last_paid_at,
       updated_at = excluded.updated_at
     WHERE supporters.livemode = excluded.livemode`,
  ).bind(
    input.customerId,
    input.subscriptionId,
    donor.name,
    donor.company,
    donor.url,
    donor.handle,
    donor.listed ? 1 : 0,
    monthly ? (tierForAmount(input.amount)?.label ?? null) : null,
    monthly ? input.amount : null,
    input.currency,
    monthly ? 'active' : null,
    input.amount,
    input.paidAt,
    new Date().toISOString(),
    Number(input.liveMode),
  )
}

/** D1 surfaces constraint violations as plain SQLite error messages. */
function isUniqueViolation(cause: unknown): boolean {
  return cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)
}

/**
 * Record a completed payment. Each payment is written as ONE transaction:
 * the donations row (whose event_id is UNIQUE) and the supporters upsert
 * either both apply or neither does. A Stripe retry after a partial failure
 * therefore replays the whole batch instead of skipping the supporter write,
 * and a retry after full success no-ops on the UNIQUE constraint — money is
 * counted exactly once, no matter how the webhook is delivered.
 */
export async function recordCompletedCheckout(
  env: Env,
  checkout: {
    eventId: string
    liveMode: boolean
    sessionId: string
    customerId: string
    subscriptionId: string | null
    mode: 'payment' | 'subscription'
    amount: number
    currency: string
    createdAt: string
    donor: DonorInfo
  },
): Promise<void> {
  const input: PaymentInput = {
    eventId: checkout.eventId,
    liveMode: checkout.liveMode,
    kind: checkout.mode === 'subscription' ? 'monthly' : 'one_time',
    amount: checkout.amount,
    currency: checkout.currency,
    customerId: checkout.customerId,
    subscriptionId: checkout.subscriptionId,
    sessionId: checkout.sessionId,
    paidAt: checkout.createdAt,
  }
  try {
    await env.DB.batch([donationInsertStmt(env, input), supporterUpsertStmt(env, input, checkout.donor)])
  } catch (cause) {
    if (isUniqueViolation(cause)) return
    throw cause
  }
}

/** invoice.paid (billing_reason = subscription_cycle) — a monthly renewal. */
export async function recordMonthlyRenewal(
  env: Env,
  input: {
    eventId: string
    liveMode: boolean
    customerId: string
    subscriptionId: string
    amount: number
    currency: string
    paidAt: string
  },
): Promise<void> {
  try {
    await env.DB.batch([
      donationInsertStmt(env, {
        eventId: input.eventId,
        liveMode: input.liveMode,
        kind: 'monthly',
        amount: input.amount,
        currency: input.currency,
        customerId: input.customerId,
        subscriptionId: input.subscriptionId,
        paidAt: input.paidAt,
      }),
      env.DB.prepare(
        `UPDATE supporters SET
           subscription_status = 'active',
           total_paid = total_paid + ?2,
           last_paid_at = ?3,
           updated_at = ?4
         WHERE customer_id = ?1 AND livemode = ?5`,
      ).bind(input.customerId, input.amount, input.paidAt, new Date().toISOString(), Number(input.liveMode)),
    ])
  } catch (cause) {
    if (isUniqueViolation(cause)) return
    throw cause
  }
}

/** customer.subscription.deleted / updated-to-canceled — drop out of the
 * monthly totals and move to the "past supporters" credits section. */
export async function markSubscriptionCanceled(
  env: Env,
  subscriptionId: string,
  liveMode: boolean,
): Promise<void> {
  await env.DB.prepare(
    `UPDATE supporters SET
       subscription_status = 'canceled',
       monthly_amount = NULL,
       updated_at = ?2
     WHERE subscription_id = ?1 AND livemode = ?3`,
  )
    .bind(subscriptionId, new Date().toISOString(), Number(liveMode))
    .run()
}

export interface DonationSummary {
  totalRaised: number
  currency: string
  supporterCount: number
  monthlyTotal: number
  activeMonthlyCount: number
  recent: Array<{ amount: number; name: string | null; createdAt: string }>
}

export async function getSummary(env: Env, currency: string, liveMode: boolean): Promise<DonationSummary> {
  const [totals, monthly, recent] = await env.DB.batch([
    env.DB.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total, COUNT(DISTINCT customer_id) AS supporters
       FROM donations WHERE currency = ?1 AND livemode = ?2`,
    ).bind(currency, Number(liveMode)),
    env.DB.prepare(
      `SELECT COALESCE(SUM(monthly_amount), 0) AS monthly, COUNT(*) AS active
       FROM supporters WHERE subscription_status = 'active' AND monthly_amount IS NOT NULL
         AND currency = ?1 AND livemode = ?2`,
    ).bind(currency, Number(liveMode)),
    env.DB.prepare(
      `SELECT d.amount, d.created_at AS createdAt,
              CASE WHEN s.listed = 1 THEN COALESCE(NULLIF(s.name, ''), s.handle) END AS name
       FROM donations d LEFT JOIN supporters s ON s.customer_id = d.customer_id AND s.livemode = d.livemode
       WHERE d.currency = ?1 AND d.livemode = ?2
       ORDER BY d.created_at DESC LIMIT 8`,
    ).bind(currency, Number(liveMode)),
  ]) as [
    D1Result<{ total: number; supporters: number }>,
    D1Result<{ monthly: number; active: number }>,
    D1Result<DonationSummary['recent'][number]>,
  ]

  return {
    totalRaised: totals.results[0]?.total ?? 0,
    currency,
    supporterCount: totals.results[0]?.supporters ?? 0,
    monthlyTotal: monthly.results[0]?.monthly ?? 0,
    activeMonthlyCount: monthly.results[0]?.active ?? 0,
    recent: recent.results ?? [],
  }
}

export interface CreditsResult {
  corporate: Array<{ name: string; url: string | null; tier: string | null; monthlyAmount: number | null; since: string | null }>
  individual: Array<{ name: string; url: string | null; handle: string | null; tier: string | null; monthlyAmount: number | null; since: string | null }>
  past: Array<{ name: string; url: string | null; handle: string | null; tier: string | null; monthlyAmount: number | null; since: string | null }>
  oneTime: Array<{ name: string; url: string | null; handle: string | null; since: string | null }>
}

export async function getCredits(env: Env, currency: string, liveMode: boolean): Promise<CreditsResult> {
  const selectBase = `url, tier, first_paid_at AS since`
  const individualName = `COALESCE(NULLIF(name, ''), handle) AS name`
  const [corporate, individual, past, oneTime] = await env.DB.batch([
    env.DB.prepare(
      `SELECT company AS name, ${selectBase}, monthly_amount AS monthlyAmount
       FROM supporters
       WHERE listed = 1 AND subscription_status = 'active' AND COALESCE(company, '') != '' AND currency = ?1 AND livemode = ?2
       ORDER BY monthly_amount DESC LIMIT 100`,
    ).bind(currency, Number(liveMode)),
    env.DB.prepare(
      `SELECT ${individualName}, url, handle, tier, monthly_amount AS monthlyAmount, first_paid_at AS since
       FROM supporters
       WHERE listed = 1 AND subscription_status = 'active' AND COALESCE(company, '') = '' AND currency = ?1 AND livemode = ?2
       ORDER BY monthly_amount DESC LIMIT 200`,
    ).bind(currency, Number(liveMode)),
    env.DB.prepare(
      `SELECT COALESCE(NULLIF(company, ''), NULLIF(name, ''), handle) AS name,
              url, handle, tier, monthly_amount AS monthlyAmount, first_paid_at AS since
       FROM supporters
       WHERE listed = 1 AND subscription_status = 'canceled' AND currency = ?1 AND livemode = ?2
       ORDER BY last_paid_at DESC LIMIT 100`,
    ).bind(currency, Number(liveMode)),
    env.DB.prepare(
      `SELECT ${individualName}, url, handle, first_paid_at AS since
       FROM supporters
       WHERE listed = 1 AND subscription_id IS NULL AND currency = ?1 AND livemode = ?2 AND total_paid > 0
       ORDER BY last_paid_at DESC LIMIT 100`,
    ).bind(currency, Number(liveMode)),
  ]) as [
    D1Result<CreditsResult['corporate'][number]>,
    D1Result<CreditsResult['individual'][number]>,
    D1Result<CreditsResult['past'][number]>,
    D1Result<CreditsResult['oneTime'][number]>,
  ]

  return {
    corporate: corporate.results ?? [],
    individual: individual.results ?? [],
    past: past.results ?? [],
    oneTime: oneTime.results ?? [],
  }
}

/* ---------------------------------- store --------------------------------- */

export interface StoreOrderItemInput {
  productId: string
  name: string
  kind: ProductKind
  amount: number
  quantity: number
  downloadKey?: string
  printfulSyncVariantId?: number
}

export interface StoreOrderInput {
  eventId: string
  sessionId: string
  customerId: string | null
  email: string | null
  amount: number
  currency: string
  shipping: unknown
  items: StoreOrderItemInput[]
  liveMode: boolean
  createdAt: string
}

/** How many times one download token may be used. */
export const DOWNLOAD_LIMIT = 25

export async function saveCheckoutSnapshot(env: Env, items: StoreOrderItemInput[]): Promise<string> {
  const id = crypto.randomUUID()
  await env.DB.prepare(
    'INSERT INTO store_checkout_snapshots (id, items_json, created_at) VALUES (?1, ?2, ?3)',
  ).bind(id, JSON.stringify(items), new Date().toISOString()).run()
  return id
}

export async function loadCheckoutSnapshot(env: Env, id: string): Promise<StoreOrderItemInput[] | null> {
  const row = await env.DB.prepare('SELECT items_json FROM store_checkout_snapshots WHERE id = ?1')
    .bind(id).first<{ items_json: string }>()
  return row ? JSON.parse(row.items_json) : null
}

async function printfulExternalId(sessionId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionId))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `pckt_${hex.slice(0, 27)}`
}

/** Retry the entire transaction, including when repairing a pre-migration partial order. */
export async function recordStoreOrder(env: Env, input: StoreOrderInput): Promise<void> {
  const order = env.DB.prepare(
    `INSERT INTO store_orders
       (session_id, event_id, customer_id, email, amount, currency, shipping_json, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT(session_id) DO NOTHING`,
  )
    .bind(
      input.sessionId,
      input.eventId,
      input.customerId,
      input.email,
      input.amount,
      input.currency,
      input.shipping ? JSON.stringify(input.shipping) : null,
      input.createdAt,
    )

  const statements = [
    order,
    ...input.items.map((item) =>
      env.DB.prepare(
        `INSERT INTO store_order_items (session_id, product_id, name, kind, amount, quantity)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(session_id, product_id) DO NOTHING`,
      ).bind(input.sessionId, item.productId, item.name, item.kind, item.amount, item.quantity),
    ),
    ...input.items.filter((item) => item.downloadKey).map((item) =>
      env.DB.prepare(
        `INSERT INTO store_downloads
           (token, session_id, product_id, file, downloads, created_at, object_key)
         SELECT ?1, ?2, ?3, '', 0, ?4, ?5
         WHERE NOT EXISTS (SELECT 1 FROM store_downloads WHERE session_id = ?2 AND product_id = ?3)`,
      ).bind(crypto.randomUUID().replace(/-/g, ''), input.sessionId, item.productId, input.createdAt, item.downloadKey!),
    ),
  ]

  const printfulItems = input.items.filter((item) => item.printfulSyncVariantId !== undefined)
    .map((item) => ({ sync_variant_id: item.printfulSyncVariantId, quantity: item.quantity }))
  if (input.liveMode && printfulItems.length) {
    statements.push(env.DB.prepare(
      `INSERT INTO store_printful_orders (session_id, external_id, items_json, next_attempt_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(session_id) DO NOTHING`,
    ).bind(input.sessionId, await printfulExternalId(input.sessionId), JSON.stringify(printfulItems), Date.now()))
  }
  await env.DB.batch(statements)
}

export interface ShipmentTracking {
  carrier: string
  number: string
  url: string | null
}

export interface StoreOrderView {
  sessionId: string
  amount: number
  currency: string
  createdAt: string
  items: Array<{ productId: string; name: string; kind: string; amount: number; quantity: number }>
  downloads: Array<{ name: string; token: string }>
  printful: { status: string; tracking: ShipmentTracking[] } | null
}

export async function getStoreOrder(env: Env, sessionId: string): Promise<StoreOrderView | null> {
  const order = await env.DB.prepare(
    `SELECT session_id, amount, currency, created_at FROM store_orders WHERE session_id = ?1`,
  )
    .bind(sessionId)
    .first<{ session_id: string; amount: number; currency: string; created_at: string }>()
  if (!order) return null

  const items = await env.DB.prepare(
    `SELECT product_id, name, kind, amount, quantity
       FROM store_order_items WHERE session_id = ?1 ORDER BY name`,
  )
    .bind(sessionId)
    .all<{ product_id: string; name: string; kind: string; amount: number; quantity: number }>()

  const downloads = await env.DB.prepare(
    `SELECT token, product_id FROM store_downloads WHERE session_id = ?1`,
  )
    .bind(sessionId)
    .all<{ token: string; product_id: string }>()

  const printful = await env.DB.prepare(
    'SELECT status, tracking_json FROM store_printful_orders WHERE session_id = ?1',
  ).bind(sessionId).first<{ status: string; tracking_json: string }>()

  const nameFor = (productId: string) =>
    items.results.find((item) => item.product_id === productId)?.name ?? productId

  return {
    sessionId: order.session_id,
    amount: order.amount,
    currency: order.currency,
    createdAt: order.created_at,
    items: items.results.map((item) => ({
      productId: item.product_id,
      name: item.name,
      kind: item.kind,
      amount: item.amount,
      quantity: item.quantity,
    })),
    downloads: downloads.results.map((row) => ({ name: nameFor(row.product_id), token: row.token })),
    printful: printful ? { status: printful.status, tracking: JSON.parse(printful.tracking_json) } : null,
  }
}

/** File behind a download token, or null when the token is unknown/used up. */
export async function findDownload(
  env: Env,
  token: string,
): Promise<{ file: string; object_key: string | null; session_id: string } | null> {
  return env.DB.prepare(
    `SELECT file, object_key, session_id FROM store_downloads WHERE token = ?1 AND downloads < ?2`,
  )
    .bind(token, DOWNLOAD_LIMIT)
    .first<{ file: string; object_key: string | null; session_id: string }>()
}

export async function consumeDownload(env: Env, token: string): Promise<boolean> {
  const result = await env.DB.prepare(
    'UPDATE store_downloads SET downloads = downloads + 1 WHERE token = ?1 AND downloads < ?2',
  ).bind(token, DOWNLOAD_LIMIT).run()
  return result.meta.changes === 1
}
