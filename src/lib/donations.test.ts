import { describe, expect, it, vi } from 'vitest'
import {
  formatMoney,
  isDonationsConfigured,
  safeExternalUrl,
  tierForAmount,
  timeAgo,
  type DonationTier,
} from '@/lib/donations'

const TIERS: DonationTier[] = [
  { id: 'bronze', label: 'Bronze', amount: 500 },
  { id: 'silver', label: 'Silver', amount: 1000 },
  { id: 'gold', label: 'Gold', amount: 2500 },
]

describe('formatMoney', () => {
  it('formats whole minor units without cents', () => {
    expect(formatMoney(2500, 'USD')).toBe(
      new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(25),
    )
  })

  it('keeps cents when the amount has them', () => {
    expect(formatMoney(2550, 'USD')).toBe(
      new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(25.5),
    )
  })
})

describe('tierForAmount', () => {
  it('returns the highest tier the amount qualifies for', () => {
    expect(tierForAmount(3000, TIERS)?.label).toBe('Gold')
    expect(tierForAmount(1000, TIERS)?.label).toBe('Silver')
  })

  it('returns null below the cheapest tier', () => {
    expect(tierForAmount(499, TIERS)).toBeNull()
  })
})

describe('timeAgo', () => {
  it('says "just now" within half a minute', () => {
    expect(timeAgo(new Date().toISOString())).toBe('just now')
  })

  it('formats minutes with a relative formatter', () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString()
    expect(timeAgo(fiveMinutesAgo)).toBe(new Intl.RelativeTimeFormat().format(-5, 'minute'))
  })
})

describe('safeExternalUrl', () => {
  it('allows http(s) URLs', () => {
    expect(safeExternalUrl('https://example.com')).toBe('https://example.com')
    expect(safeExternalUrl('http://example.com/x')).toBe('http://example.com/x')
  })

  it('rejects scheme injection and relative junk', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(safeExternalUrl('data:text/html,<script>')).toBeNull()
    expect(safeExternalUrl(' JAVASCRIPT:alert(1)')).toBeNull()
    expect(safeExternalUrl('//evil.com')).toBeNull()
    expect(safeExternalUrl('not a url')).toBeNull()
    expect(safeExternalUrl('')).toBeNull()
    expect(safeExternalUrl(null)).toBeNull()
  })
})

describe('isDonationsConfigured', () => {
  it('mirrors whether an API URL is baked in at build time', () => {
    expect(isDonationsConfigured()).toBe(Boolean(import.meta.env.VITE_DONATIONS_API_URL))
  })
})

it('leaves bodyless donation reads simple and sends JSON only with the checkout request', async () => {
  vi.stubEnv('VITE_DONATIONS_API_URL', 'https://donations.example')
  vi.resetModules()
  const requests: Request[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init))
    return Response.json({})
  })
  try {
    const api = await import('@/lib/donations')
    await api.fetchDonationsConfig()
    await api.fetchDonationSummary()
    await api.fetchDonationCredits()
    await api.createDonationCheckout({ amount: 500, interval: 'one_time' })
    expect(requests.map((request) => [request.method, request.headers.get('Content-Type')])).toEqual([
      ['GET', null], ['GET', null], ['GET', null], ['POST', 'application/json'],
    ])
    expect(await requests[3].json()).toEqual({ amount: 500, interval: 'one_time' })
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetModules()
  }
})
