import { describe, expect, it, vi } from 'vitest'
import { applyHostRouting, customWikiHandle, primaryWikiForHost, resolveHostRedirect } from '@/lib/host-routing'

describe('resolveHostRedirect', () => {
  it('sends a bare username subdomain to that handle profile', () => {
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/')).toBe('/by/oseanstudio')
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '')).toBe('/by/oseanstudio')
  })

  it('sends a deep link through the label so custom handles can resolve', () => {
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/my-wiki/article')).toBe(
      '/by/oseanstudio/my-wiki/article',
    )
  })

  it('leaves app routes and canonical paths alone', () => {
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/learn')).toBeNull()
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/wikis')).toBeNull()
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/store')).toBeNull()
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/store/thanks')).toBeNull()
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/store/help')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '/privacy')).toBeNull()
    expect(resolveHostRedirect('oseanstudio.allour.wiki', '/by/oseanstudio')).toBeNull()
    expect(
      resolveHostRedirect('oseanstudio.allour.wiki', '/@oseanstudio.bsky.social/my-wiki'),
    ).toBeNull()
  })

  it('ignores apex hosts, www and multi-label subdomains', () => {
    expect(resolveHostRedirect('allour.wiki', '/')).toBeNull()
    expect(resolveHostRedirect('www.allour.wiki', '/')).toBeNull()
    expect(resolveHostRedirect('api.allour.wiki', '/')).toBeNull()
    expect(resolveHostRedirect('a.b.allour.wiki', '/')).toBeNull()
    expect(resolveHostRedirect('localhost:5173', '/')).toBeNull()
    expect(resolveHostRedirect('pckt.wiki', '/')).toBeNull()
  })

  it('supports the pckt.wiki root as well', () => {
    expect(resolveHostRedirect('oseanstudio.pckt.wiki', '/')).toBe('/by/oseanstudio')
    expect(resolveHostRedirect('oseanstudio.pckt.wiki', '/repos')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '/blogs/write')).toBeNull()
  })

  it('lets the custom-domain homepage load its own handle and still rewrites deep links', () => {
    expect(customWikiHandle('joyboy.wiki')).toBe('joyboy.wiki')
    expect(primaryWikiForHost('joyboy.wiki')).toEqual({ handle: 'joyboy.wiki', wikiSlug: 'joyboy' })
    expect(primaryWikiForHost('www.joyboy.wiki')).toEqual(primaryWikiForHost('joyboy.wiki'))
    expect(primaryWikiForHost('allour.wiki')).toBeUndefined()
    expect(primaryWikiForHost('other.example')).toBeUndefined()
    expect(resolveHostRedirect('joyboy.wiki', '/')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '/my-wiki/article')).toBe(
      '/by/joyboy.wiki/my-wiki/article',
    )
  })

  it('handles www and leaves app routes alone on a custom domain', () => {
    expect(customWikiHandle('www.joyboy.wiki')).toBe('joyboy.wiki')
    expect(resolveHostRedirect('www.joyboy.wiki', '/')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '/learn')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '/store')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '/by/joyboy.wiki')).toBeNull()
    expect(resolveHostRedirect('joyboy.wiki', '/@joyboy.wiki/my-wiki')).toBeNull()
  })

  it('keeps the explicit wiki owner when a custom-domain link encodes the at sign', () => {
    const path = '/%40oseanstudio.bsky.social/oseanworld'
    expect(resolveHostRedirect('joyboy.wiki', path)).toBe('/@oseanstudio.bsky.social/oseanworld')
    expect(resolveHostRedirect('allour.wiki', path)).toBe('/@oseanstudio.bsky.social/oseanworld')
  })

  it('does not treat preview or multi-label hosts as custom handles', () => {
    expect(customWikiHandle('allour.wiki')).toBeNull()
    expect(customWikiHandle('www.pckt.wiki')).toBeNull()
    expect(customWikiHandle('oseanstudio.allour.wiki')).toBeNull()
    expect(customWikiHandle('pcktwiki.pages.dev')).toBeNull()
    expect(resolveHostRedirect('xox.github.io', '/')).toBeNull()
    expect(resolveHostRedirect('pcktwiki.pages.dev', '/')).toBeNull()
    expect(resolveHostRedirect('a.b.allour.wiki', '/')).toBeNull()
  })
})

it('preserves encoded query values and section links when rewriting a custom host', () => {
  const replaceState = vi.fn()
  vi.stubGlobal('window', {
    location: new URL('https://joyboy.wiki/atlas/home?filter=maps%2Froads#first-stop'),
    history: { replaceState },
  })
  try {
    applyHostRouting()
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/by/joyboy.wiki/atlas/home?filter=maps%2Froads#first-stop')
  } finally {
    vi.unstubAllGlobals()
  }
})
