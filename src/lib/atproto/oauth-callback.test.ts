import { describe, expect, it } from 'vitest'
import { readOAuthCallbackParams, stripOAuthCallbackParams } from '@/lib/atproto/oauth-callback'

describe('readOAuthCallbackParams', () => {
  it('skips OAuth initialization for ordinary guest navigation', () => {
    expect(readOAuthCallbackParams('?tab=notes', '#history')).toBeNull()
    expect(readOAuthCallbackParams('?state=show', '#another-section')).toBeNull()
  })

  it('recognizes both supported callback formats', () => {
    expect(readOAuthCallbackParams('', '#code=abc&state=xyz')?.get('code')).toBe('abc')
    expect(readOAuthCallbackParams('?error=access_denied&state=xyz', '')?.get('error')).toBe('access_denied')
  })
})

describe('stripOAuthCallbackParams', () => {
  it('removes a fragment callback, which is the client default', () => {
    expect(
      stripOAuthCallbackParams('https://joyboy.wiki/by/joyboy.wiki#code=abc&state=xyz'),
    ).toBe('https://joyboy.wiki/by/joyboy.wiki')
  })

  it('removes a query-string callback', () => {
    expect(
      stripOAuthCallbackParams('https://joyboy.wiki/?code=abc&state=xyz'),
    ).toBe('https://joyboy.wiki/')
  })

  it('removes an error callback', () => {
    expect(
      stripOAuthCallbackParams(
        'https://joyboy.wiki/#error=access_denied&error_description=Nope&state=xyz',
      ),
    ).toBe('https://joyboy.wiki/')
  })

  it('keeps unrelated query values and other hash content', () => {
    expect(
      stripOAuthCallbackParams('https://joyboy.wiki/by/a?tab=notes#code=abc&state=xyz'),
    ).toBe('https://joyboy.wiki/by/a?tab=notes')
    expect(
      stripOAuthCallbackParams('https://joyboy.wiki/by/a?tab=notes#section'),
    ).toBeNull()
  })

  it('returns null when there is nothing to remove', () => {
    expect(stripOAuthCallbackParams('https://joyboy.wiki/by/joyboy.wiki')).toBeNull()
    expect(stripOAuthCallbackParams('https://joyboy.wiki/#section')).toBeNull()
  })

  it('still strips a lone code without state', () => {
    expect(stripOAuthCallbackParams('https://joyboy.wiki/#code=abc')).toBe(
      'https://joyboy.wiki/',
    )
  })
})
