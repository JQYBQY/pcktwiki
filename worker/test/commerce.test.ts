import { readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  consumeDownload, getCredits, getStoreOrder, getSummary, loadCheckoutSnapshot, recordCompletedCheckout,
  recordStoreOrder, saveCheckoutSnapshot, type StoreOrderInput,
} from '../src/db'
import { serveDownload } from '../src/downloads'
import worker from '../src/index'
import { syncPrintfulOrders } from '../src/printful'
import { createStoreCheckout, getStripe, getStripeLiveMode } from '../src/stripe'
import type { Env } from '../src/types'

function localDb() {
  const sqlite = new DatabaseSync(':memory:')
  const prepare = (sql: string, args: SQLInputValue[] = []) => {
    const parameters = Object.fromEntries(args.map((value, index) => [`?${index + 1}`, value]))
    return {
      bind: (...values: SQLInputValue[]) => prepare(sql, values),
      run: () => /^\s*SELECT\b/i.test(sql)
        ? { results: sqlite.prepare(sql).all(parameters) }
        : { meta: { changes: sqlite.prepare(sql).run(parameters).changes } },
      first: () => sqlite.prepare(sql).get(parameters) ?? null,
      all: () => ({ results: sqlite.prepare(sql).all(parameters) }),
    }
  }
  const db = {
    prepare,
    batch: (statements: Array<ReturnType<typeof prepare>>) => {
      sqlite.exec('BEGIN')
      try {
        const result = statements.map((statement) => statement.run())
        sqlite.exec('COMMIT')
        return result
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  for (const file of ['0001_initial.sql', '0002_commerce_fulfilment.sql']) {
    sqlite.exec(readFileSync(new URL(`../db/migrations/${file}`, import.meta.url), 'utf8'))
  }
  return { sqlite, db: db as unknown as Env['DB'] }
}

const sampleOrder: StoreOrderInput = {
  eventId: 'evt_example',
  sessionId: 'cs_live_example',
  customerId: 'cus_example',
  email: 'buyer@example.com',
  amount: 6500,
  currency: 'usd',
  liveMode: true,
  shipping: {
    name: 'Test Buyer',
    address: { line1: '123 Example St', city: 'Brooklyn', state: 'NY', country: 'US', postal_code: '11201' },
  },
  items: [
    { productId: 'tee~blue-m', kind: 'pod', name: 'Tee — Blue / M', amount: 2500, quantity: 1, printfulSyncVariantId: 111 },
    { productId: 'hoodie~gray-l', kind: 'pod', name: 'Hoodie — Gray / L', amount: 3500, quantity: 1, printfulSyncVariantId: 222 },
    { productId: 'download', kind: 'digital', name: 'Download', amount: 500, quantity: 1, downloadKey: 'art/pack.zip' },
  ],
  createdAt: '2026-12-01T10:00:00.000Z',
}

let sqlite: DatabaseSync
let env: Env

beforeEach(() => {
  const local = localDb()
  sqlite = local.sqlite
  env = { DB: local.db } as Env
})
afterEach(() => {
  vi.unstubAllGlobals()
  sqlite.close()
})

it('returns checkout to the allowed wiki host during the domain change', async () => {
  env.STRIPE_SECRET_KEY = 'sk_test_checkout_origin'
  env.STRIPE_PUBLISHABLE_KEY = 'pk_test_checkout_origin'
  env.SITE_URL = 'https://pckt.wiki'
  env.ALLOWED_ORIGINS = 'https://pckt.wiki,https://allour.wiki,https://joyboy.wiki'
  const create = vi.spyOn(getStripe(env).checkout.sessions, 'create')
    .mockResolvedValue({ client_secret: 'test_client_secret' } as never)
  try {
    for (const host of ['pckt.wiki', 'allour.wiki', 'joyboy.wiki']) {
      const response = await worker.fetch(new Request('https://api.allour.wiki/api/donations/checkout', {
        method: 'POST', headers: { Origin: `https://${host}` },
        body: JSON.stringify({ amount: 500, interval: 'one_time' }),
      }), env)
      expect(response.status).toBe(200)
      expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ return_url: `https://${host}/donate` }))
    }
  } finally {
    create.mockRestore()
  }
})

describe('paid orders', () => {
  it('persists the checkout values before calling Stripe and prices the exact chosen option', async () => {
    const original = structuredClone(sampleOrder.items)
    const snapshotId = await saveCheckoutSnapshot(env, original)
    original[0].amount = 1
    original[0].printfulSyncVariantId = 0
    expect(await loadCheckoutSnapshot(env, snapshotId)).toEqual(sampleOrder.items)

    const create = vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.com/session' })
    await createStoreCheckout({ checkout: { sessions: { create } } } as never, {
      items: [{
        product: { id: 'tee', name: 'Tee', kind: 'pod', amount: 2500, description: '' },
        variant: { id: 'blue-m', label: 'Blue / M', syncVariantId: 111 },
        quantity: 1,
      }],
      checkoutId: snapshotId,
      automaticTax: false,
      shippingRegionId: 'us',
      currency: 'usd',
      siteUrl: 'https://example.com',
    })
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      metadata: { store: '1', store_checkout: snapshotId },
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 2500, product_data: { name: 'Tee — Blue / M' } } }],
      shipping_address_collection: { allowed_countries: ['US'] },
    }), { idempotencyKey: `store:${snapshotId}` })
  })

  it('rolls back a partial write and records items, downloads and fulfilment once on retry', async () => {
    sqlite.exec(`CREATE TRIGGER reject_items BEFORE INSERT ON store_order_items
      BEGIN SELECT RAISE(ABORT, 'forced failure'); END`)
    await expect(recordStoreOrder(env, sampleOrder)).rejects.toThrow('forced failure')
    expect(sqlite.prepare('SELECT COUNT(*) AS count FROM store_orders').get()?.count).toBe(0)
    sqlite.exec('DROP TRIGGER reject_items')

    // Old Worker versions could leave just the order row after a partial write.
    sqlite.prepare(`INSERT INTO store_orders (session_id, event_id, amount, currency, created_at)
      VALUES (?, ?, ?, ?, ?)`).run(
      sampleOrder.sessionId, sampleOrder.eventId, sampleOrder.amount, sampleOrder.currency, sampleOrder.createdAt,
    )
    await recordStoreOrder(env, sampleOrder)
    const order = await getStoreOrder(env, sampleOrder.sessionId)
    await recordStoreOrder(env, { ...sampleOrder, eventId: 'evt_retry' })
    expect(await getStoreOrder(env, sampleOrder.sessionId)).toEqual(order)
    expect(order?.items).toHaveLength(3)
    expect(order?.downloads).toHaveLength(1)
    const job = sqlite.prepare('SELECT items_json FROM store_printful_orders').get()
    expect(JSON.parse(String(job?.items_json))).toEqual([
      { sync_variant_id: 111, quantity: 1 }, { sync_variant_id: 222, quantity: 1 },
    ])
  })

  it('creates no Printful job for sandbox payments', async () => {
    await recordStoreOrder(env, { ...sampleOrder, liveMode: false, sessionId: 'cs_test_example' })
    expect(sqlite.prepare('SELECT COUNT(*) AS count FROM store_printful_orders').get()?.count).toBe(0)
  })

  it('accepts a signed paid event for the matching mode, using only the stored checkout values', async () => {
    env.STRIPE_SECRET_KEY = 'sk_test_example'
    env.STRIPE_PUBLISHABLE_KEY = 'pk_test_example'
    env.STRIPE_WEBHOOK_SECRET = 'test-webhook-signing-key'
    env.ALLOWED_ORIGINS = 'https://example.com'
    const checkoutId = await saveCheckoutSnapshot(env, sampleOrder.items)
    const event = {
      id: 'evt_signed',
      type: 'checkout.session.completed',
      livemode: true,
      data: { object: {
        id: 'cs_test_signed',
        payment_status: 'paid',
        amount_total: 6500,
        currency: 'usd',
        metadata: { store: '1', store_checkout: checkoutId },
      } },
    }
    const deliverEvent = () => {
      const payload = JSON.stringify(event)
      const signature = getStripe(env).webhooks.generateTestHeaderString({
        payload,
        secret: env.STRIPE_WEBHOOK_SECRET,
      })
      return worker.fetch(new Request('https://example.com/api/webhook', {
        method: 'POST',
        body: payload,
        headers: { 'Stripe-Signature': signature },
      }), env)
    }
    expect((await deliverEvent()).status).toBe(400)
    expect(await getStoreOrder(env, 'cs_test_signed')).toBeNull()
    event.livemode = false
    expect((await deliverEvent()).status).toBe(200)
    expect((await getStoreOrder(env, 'cs_test_signed'))?.items).toHaveLength(3)
  })

  it('streams private files without losing a redemption when storage is unavailable', async () => {
    await recordStoreOrder(env, sampleOrder)
    const order = await getStoreOrder(env, sampleOrder.sessionId)
    const token = order!.downloads[0].token
    const get = vi.fn().mockResolvedValue(null)
    env.DOWNLOADS = { get } as unknown as Env['DOWNLOADS']
    const response = await serveDownload(env, token)
    expect(response.status).toBe(503)
    sqlite.prepare('UPDATE store_downloads SET downloads = 24').run()
    get.mockResolvedValue({
      body: new ReadableStream({ start: (controller) => {
        controller.enqueue(new TextEncoder().encode('zip'))
        controller.close()
      } }),
      size: 3,
    })
    const file = await serveDownload(env, token)
    expect(file.status).toBe(200)
    expect(file.headers.get('Location')).toBeNull()
    expect(file.headers.get('Content-Disposition')).toBe('attachment; filename="pack.zip"')
    expect(await file.text()).toBe('zip')
    expect(await consumeDownload(env, token)).toBe(false)
    expect((await serveDownload(env, token)).status).toBe(404)
  })
})

describe('Printful', () => {
  it('recovers a draft by external id after an ambiguous response and reads tracking', async () => {
    await recordStoreOrder(env, sampleOrder)
    const job = sqlite.prepare('SELECT external_id FROM store_printful_orders').get()!
    env.PRINTFUL_API_TOKEN = 'test-printful-token'
    env.PRINTFUL_STORE_ID = '123'
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockRejectedValueOnce(new Error('request interrupted after Printful created the draft'))
      .mockResolvedValueOnce(Response.json({ result: { id: 99, status: 'draft' } }))
      .mockResolvedValueOnce(Response.json({
        result: { id: 99, status: 'fulfilled', shipments: [
          { carrier: 'Example carrier', tracking_number: '123', tracking_url: 'https://example.com/123' },
        ] },
      }))
    vi.stubGlobal('fetch', request)

    await syncPrintfulOrders(env)
    const [url, payload] = request.mock.calls[1]
    expect(url).toBe('https://api.printful.com/orders')
    expect(payload.headers.get('X-PF-Store-Id')).toBe('123')
    expect(JSON.parse(payload.body)).toMatchObject({
      external_id: job.external_id,
      recipient: { name: 'Test Buyer', state_code: 'NY' },
      items: [{ sync_variant_id: 111, quantity: 1 }, { sync_variant_id: 222, quantity: 1 }],
    })

    sqlite.exec('UPDATE store_printful_orders SET next_attempt_at = 0')
    await syncPrintfulOrders(env)
    expect(request.mock.calls[2][0]).toBe(`https://api.printful.com/orders/@${job.external_id}`)
    expect((await getStoreOrder(env, sampleOrder.sessionId))?.printful?.status).toBe('draft')
    sqlite.exec('UPDATE store_printful_orders SET next_attempt_at = 0')
    await syncPrintfulOrders(env)
    expect(request.mock.calls[3][0]).toBe('https://api.printful.com/orders/99')
    expect((await getStoreOrder(env, sampleOrder.sessionId))?.printful).toEqual({
      status: 'fulfilled',
      tracking: [{ carrier: 'Example carrier', number: '123', url: 'https://example.com/123' }],
    })
  })
})

describe('donation modes', () => {
  it('reads each public view in one batch while keeping consent, categories and currencies separate', async () => {
    sqlite.exec(`
      INSERT INTO supporters
        (customer_id, name, company, handle, listed, currency, subscription_id, subscription_status,
         monthly_amount, total_paid, updated_at, livemode)
      VALUES
        ('corp', 'Owner', 'Atlas', NULL, 1, 'usd', 's1', 'active', 5000, 5000, 't', 1),
        ('person', '', NULL, 'writer.example', 1, 'usd', 's2', 'active', 1000, 1000, 't', 1),
        ('past', 'Former', NULL, NULL, 1, 'usd', 's3', 'canceled', NULL, 250, 't', 1),
        ('once', 'Once', NULL, NULL, 1, 'usd', NULL, NULL, NULL, 500, 't', 1),
        ('private', 'Unlisted', NULL, NULL, 0, 'usd', NULL, NULL, NULL, 100, 't', 1),
        ('euro', 'Other', NULL, NULL, 1, 'eur', 's4', 'active', 8000, 8000, 't', 1);
      INSERT INTO donations (event_id, kind, amount, currency, customer_id, created_at, livemode)
      VALUES
        ('a', 'monthly', 1000, 'usd', 'person', '2026-01-01', 1),
        ('b', 'monthly', 1000, 'usd', 'person', '2026-02-01', 1),
        ('c', 'one_time', 100, 'usd', 'private', '2026-03-01', 1),
        ('d', 'monthly', 8000, 'eur', 'euro', '2026-04-01', 1);
    `)
    const batch = vi.spyOn(env.DB, 'batch')
    expect(await getSummary(env, 'usd', true)).toEqual({
      totalRaised: 2100, supporterCount: 2, monthlyTotal: 6000, activeMonthlyCount: 2, currency: 'usd',
      recent: [
        { amount: 100, name: null, createdAt: '2026-03-01' },
        { amount: 1000, name: 'writer.example', createdAt: '2026-02-01' },
        { amount: 1000, name: 'writer.example', createdAt: '2026-01-01' },
      ],
    })
    const common = { url: null, tier: null, since: null }
    expect(await getCredits(env, 'usd', true)).toEqual({
      corporate: [{ ...common, name: 'Atlas', monthlyAmount: 5000 }],
      individual: [{ ...common, name: 'writer.example', handle: 'writer.example', monthlyAmount: 1000 }],
      past: [{ ...common, name: 'Former', handle: null, monthlyAmount: null }],
      oneTime: [{ name: 'Once', url: null, handle: null, since: null }],
    })
    expect(batch.mock.calls.map(([statements]) => statements.length)).toEqual([3, 4])
  })

  it('distinguishes empty donation reports from failed reads', async () => {
    expect(await getSummary(env, 'usd', true)).toEqual({
      totalRaised: 0, currency: 'usd', supporterCount: 0, monthlyTotal: 0, activeMonthlyCount: 0, recent: [],
    })
    expect(await getCredits(env, 'usd', true)).toEqual({ corporate: [], individual: [], past: [], oneTime: [] })
    sqlite.exec('DROP TABLE supporters')
    await expect(getSummary(env, 'usd', true)).rejects.toThrow(/supporters/)
    await expect(getCredits(env, 'usd', true)).rejects.toThrow(/supporters/)
  })

  it('keeps sandbox totals and supporter credits out of live mode', async () => {
    const inputs = [false, true].map((liveMode) => recordCompletedCheckout(env, {
      eventId: `event-${liveMode}`, sessionId: `session-${liveMode}`, customerId: `customer-${liveMode}`,
      subscriptionId: null, liveMode, mode: 'payment', amount: liveMode ? 500 : 9000,
      currency: 'usd', createdAt: sampleOrder.createdAt,
      donor: { name: liveMode ? 'Live' : 'Sandbox', company: '', url: '', handle: '', listed: true },
    }))
    await Promise.all(inputs)
    expect((await getSummary(env, 'usd', true)).totalRaised).toBe(500)
    expect((await getSummary(env, 'usd', false)).totalRaised).toBe(9000)
    expect((await getCredits(env, 'usd', true)).oneTime.map(({ name }) => name)).toEqual(['Live'])
    expect(() => getStripeLiveMode({ ...env, STRIPE_PUBLISHABLE_KEY: 'pk_test_example', STRIPE_SECRET_KEY: 'sk_live_example' }))
      .toThrow('same mode')
  })
})

it('checks deployment prerequisites without touching customer records', () => {
  const db = new DatabaseSync(':memory:')
  const sql = (file: string) => readFileSync(new URL('../db/' + file, import.meta.url), 'utf8')
  const missing = () => db.prepare(sql('check-schema.sql')).all().map((row) => row.missing)
  try {
    expect(missing()).toHaveLength(7)
    db.exec(sql('migrations/0001_initial.sql'))
    db.exec('PRAGMA query_only = ON')
    expect(missing()).toEqual([
      'donations.livemode', 'store_checkout_snapshots', 'store_downloads.object_key',
      'store_printful_orders', 'supporters.livemode',
    ])
    db.exec('PRAGMA query_only = OFF')
    db.exec(sql('migrations/0002_commerce_fulfilment.sql'))
    expect(missing()).toEqual([])
    db.exec('ALTER TABLE store_printful_orders RENAME COLUMN tracking_json TO other')
    db.exec('ALTER TABLE store_orders RENAME COLUMN currency TO old_currency')
    expect(missing()).toEqual(['store_orders.currency', 'store_printful_orders.tracking_json'])
  } finally {
    db.close()
  }
})
