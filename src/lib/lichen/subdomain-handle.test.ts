import { describe, expect, it } from 'vitest'
import {
  defaultHandleForLabel,
  DIRECTORY_FALLBACK_TIMEOUT_MS,
  shouldFallbackToDirectory,
  withTimeout,
} from '@/lib/lichen/subdomain-handle'

describe('defaultHandleForLabel', () => {
  it('maps bare labels to bsky.social', () => {
    expect(defaultHandleForLabel('oseanstudio')).toBe('oseanstudio.bsky.social')
  })

  it('treats dotted labels as handles already', () => {
    expect(defaultHandleForLabel('joyboy.wiki')).toBe('joyboy.wiki')
    expect(defaultHandleForLabel('mfzx.net')).toBe('mfzx.net')
  })
})

describe('shouldFallbackToDirectory', () => {
  it('crawls only when the handle did not resolve and nothing was found', () => {
    expect(shouldFallbackToDirectory(false, 0)).toBe(true)
  })

  it('never crawls for a handle that resolved', () => {
    // A resolved handle with zero wikis is a legitimate empty profile —
    // joyboy.wiki sat minutes on the directory crawl for exactly this case.
    expect(shouldFallbackToDirectory(true, 0)).toBe(false)
    expect(shouldFallbackToDirectory(true, 3)).toBe(false)
  })

  it('does not crawl when wikis were already found', () => {
    expect(shouldFallbackToDirectory(false, 2)).toBe(false)
  })
})

describe('withTimeout', () => {
  it('passes through a value that arrives in time', async () => {
    const fast = new Promise<string>((resolve) => setTimeout(() => resolve('ok'), 5))
    await expect(withTimeout(fast, 1_000)).resolves.toBe('ok')
  })

  it('rejects when the work exceeds the cap', async () => {
    const slow = new Promise<string>((resolve) => setTimeout(() => resolve('late'), 250))
    await expect(withTimeout(slow, 20, 'directory crawl')).rejects.toThrow(
      /directory crawl timed out/,
    )
  })

  it('propagates the underlying rejection', async () => {
    const boom = Promise.reject(new Error('network down'))
    await expect(withTimeout(boom, 1_000)).rejects.toThrow('network down')
  })

  it('uses a sane default cap for the directory fallback', () => {
    expect(DIRECTORY_FALLBACK_TIMEOUT_MS).toBeLessThanOrEqual(20_000)
  })
})
