import type { ShipmentTracking } from './db'
import type { Env } from './types'

interface PrintfulItem {
  sync_variant_id: number
  quantity: number
}

interface PrintfulOrder {
  id: number
  status: string
  shipments?: Array<{ carrier?: string; tracking_number?: string | number; tracking_url?: string }>
}

interface PrintfulJob {
  session_id: string
  external_id: string
  items_json: string
  printful_id: number | null
  attempts: number
}

interface ShippingAddress {
  name?: string
  address?: {
    line1?: string
    line2?: string | null
    city?: string
    state?: string | null
    country?: string
    postal_code?: string
  }
  phone?: string | null
}

class PrintfulError extends Error {
  constructor(readonly status: number) {
    super(`Printful HTTP ${status}`)
  }
}

function printfulClient(env: Env, token: string) {
  return async (path: string, body?: object): Promise<PrintfulOrder> => {
    const headers = new Headers({ Authorization: `Bearer ${token}` })
    if (env.PRINTFUL_STORE_ID) headers.set('X-PF-Store-Id', env.PRINTFUL_STORE_ID)
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    const response = await fetch(`https://api.printful.com/orders${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    })
    if (!response.ok) throw new PrintfulError(response.status)
    const { result } = await response.json<{ result?: PrintfulOrder }>()
    if (!result || !Number.isSafeInteger(result.id) || !result.status) {
      throw new Error('Invalid Printful order response.')
    }
    return result
  }
}

function recipientFrom(order: { shipping_json: string | null; email: string | null }) {
  const shipping: ShippingAddress | null = order.shipping_json ? JSON.parse(order.shipping_json) : null
  const address = shipping?.address
  if (!shipping?.name || !address?.line1 || !address.city || !address.country) {
    throw new Error('The paid order is missing a shipping address.')
  }
  const state = address.state?.trim()
  return {
    name: shipping.name,
    address1: address.line1,
    address2: address.line2 || undefined,
    city: address.city,
    country_code: address.country,
    zip: address.postal_code,
    ...(/^[A-Z0-9-]{2,3}$/i.test(state ?? '')
      ? { state_code: state?.toUpperCase() }
      : { state_name: state || undefined }),
    phone: shipping.phone || undefined,
    email: order.email || undefined,
  }
}

function trackingFrom(order: PrintfulOrder): ShipmentTracking[] {
  return (order.shipments ?? []).flatMap((shipment) => {
    const number = String(shipment.tracking_number ?? '').trim()
    if (!number) return []
    const trackingUrl = URL.parse(shipment.tracking_url ?? '')
    return [{
      carrier: shipment.carrier ?? '',
      number,
      url: trackingUrl?.protocol === 'https:' ? trackingUrl.href : null,
    }]
  })
}

const POLL_DELAY_MS = 30 * 60 * 1000
const CLAIM_DELAY_MS = 5 * 60 * 1000
const TERMINAL_STATUSES = new Set(['fulfilled', 'canceled', 'failed', 'archived'])
const MAX_ATTEMPTS = 8

async function syncOrder(env: Env, token: string, job: PrintfulJob): Promise<void> {
  const request = printfulClient(env, token)
  const reference = job.printful_id ? String(job.printful_id) : `@${job.external_id}`
  let order: PrintfulOrder
  try {
    order = await request(`/${reference}`)
  } catch (cause) {
    if (!(cause instanceof PrintfulError && cause.status === 404) || job.printful_id) throw cause
    const source = await env.DB.prepare(
      'SELECT shipping_json, email FROM store_orders WHERE session_id = ?1',
    ).bind(job.session_id).first<{ shipping_json: string | null; email: string | null }>()
    if (!source) throw new Error('The paid order could not be found.')
    const items: PrintfulItem[] = JSON.parse(job.items_json)
    // Create a draft. A retry always looks up the unique external ID first,
    // including after a timeout that left Printful's outcome unknown.
    order = await request('', {
      external_id: job.external_id,
      recipient: recipientFrom(source),
      items,
    })
  }

  if (order.status === 'draft' && env.PRINTFUL_AUTO_CONFIRM === 'true') {
    order = await request(`/${order.id}/confirm`, {})
  }

  await env.DB.prepare(
    `UPDATE store_printful_orders
     SET printful_id = ?2, status = ?3, tracking_json = ?4,
         attempts = 0, last_error = NULL, next_attempt_at = ?5
     WHERE session_id = ?1`,
  ).bind(
    job.session_id, order.id, order.status, JSON.stringify(trackingFrom(order)),
    TERMINAL_STATUSES.has(order.status) ? null : Date.now() + POLL_DELAY_MS,
  ).run()
  if (order.status === 'failed') console.error('Printful order needs attention:', job.external_id)
}

export async function syncPrintfulOrders(env: Env): Promise<void> {
  const token = env.PRINTFUL_API_TOKEN?.trim()
  if (!token) return

  const now = Date.now()
  const jobs = await env.DB.prepare(
    `UPDATE store_printful_orders SET next_attempt_at = ?2
     WHERE session_id IN (
       SELECT session_id FROM store_printful_orders
       WHERE next_attempt_at <= ?1
       ORDER BY next_attempt_at LIMIT 8
     )
     RETURNING session_id, external_id, items_json, printful_id, attempts`,
  ).bind(now, now + CLAIM_DELAY_MS).all<PrintfulJob>()

  await Promise.all(jobs.results.map(async (job) => {
    try {
      await syncOrder(env, token, job)
    } catch (cause) {
      const attempts = job.attempts + 1
      const paused = attempts >= MAX_ATTEMPTS
      const reason = cause instanceof PrintfulError ? cause.message : 'Order sync failed'
      await env.DB.prepare(
        `UPDATE store_printful_orders
         SET attempts = ?2, last_error = ?3, next_attempt_at = ?4,
             status = CASE WHEN ?4 IS NULL THEN 'needs_attention' ELSE status END
         WHERE session_id = ?1`,
      ).bind(
        job.session_id, attempts, reason,
        paused ? null : Date.now() + Math.min(15 * 2 ** (attempts - 1), 360) * 60_000,
      ).run()
      if (paused) console.error('Printful order needs attention:', job.external_id, reason)
    }
  }))
}
