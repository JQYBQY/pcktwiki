import { describe, expect, it } from 'vitest'
import { isOseanWorldWiki, OSEAN_WORLD_WIKI_URI } from '@/lib/osean-world-wiki'
import { themeFromWiki } from '@/lib/theme'

describe('Osean World wiki theme', () => {
  it('matches the wiki for its owner by handle or DID', () => {
    expect(isOseanWorldWiki('oseanstudio.bsky.social', 'oseanworld')).toBe(true)
    expect(isOseanWorldWiki('did:plc:gfbcbu2lji3nwv7vemc6f5yc', 'oseanworld')).toBe(true)
    expect(isOseanWorldWiki('oseanstudio.bsky.social', 'another-wiki')).toBe(false)
    expect(isOseanWorldWiki('someone.bsky.social', 'oseanworld')).toBe(false)
    expect(isOseanWorldWiki(undefined, undefined)).toBe(false)
  })

  it('uses the site palette in place of the old Pocket accent only for Osean World', () => {
    const oldAccent = '#ff5d5b'
    const newAccent = '#2c7355'
    const local = { accentColor: oldAccent }
    const themed = { ...local, ...themeFromWiki({ uri: OSEAN_WORLD_WIKI_URI, accentColor: oldAccent }) }
    expect(themed.accentColor).toBeUndefined()
    expect(themeFromWiki({ accentColor: oldAccent }).accentColor).toBe(oldAccent)
    expect(themeFromWiki({ uri: OSEAN_WORLD_WIKI_URI, accentColor: newAccent }).accentColor).toBe(newAccent)
  })
})
