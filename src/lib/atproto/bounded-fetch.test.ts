import { describe, expect, it } from 'vitest'
import { checkAtprotoResponse } from '@/lib/atproto/bounded-fetch'

describe('AT Protocol JSON response limits', () => {
  it('leaves a valid response intact for the SDK', async () => {
    const data = { records: [{ value: { title: 'Home' } }] }
    const response = Response.json(data)
    expect(await checkAtprotoResponse(response)).toBe(response)
    expect(await response.json()).toEqual(data)
  })

  it('accepts a full collection but bounds depth and aggregate values across smaller lists', async () => {
    const full = Response.json(Array(4096).fill(null))
    await expect(checkAtprotoResponse(full)).resolves.toBe(full)
    const deep = '['.repeat(65) + '0' + ']'.repeat(65)
    const nested = new Response(deep, { headers: { 'Content-Type': 'application/problem+json; charset=utf-8' } })
    await expect(checkAtprotoResponse(nested)).rejects.toThrow('too much data')
    const many = Response.json(Array(100).fill(Array(1000).fill(0)))
    await expect(checkAtprotoResponse(many)).rejects.toThrow('too much data')
  })

  it('rejects an oversized collection before SDK parsing', async () => {
    const response = Response.json({ records: Array<string>(5000).fill('item') })
    await expect(checkAtprotoResponse(response)).rejects.toThrow('too much data')
  })

  it('rejects an over-limit JSON content length and leaves binary streaming alone', async () => {
    const headers = { 'Content-Length': String(20 * 1024 * 1024) }
    await expect(checkAtprotoResponse(Response.json({}, { headers }))).rejects.toThrow('too much data')
    const blob = new Response(new Uint8Array([1, 2, 3]), {
      headers: { ...headers, 'Content-Type': 'application/octet-stream' },
    })
    expect(await checkAtprotoResponse(blob)).toBe(blob)
    expect(blob.bodyUsed).toBe(false)
  })
})
