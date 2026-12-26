import { afterEach, expect, it, vi } from 'vitest'
import { readStoredStringSet } from './stored-string-set'

afterEach(() => vi.unstubAllGlobals())

it('reads only unique string IDs from the requested key and never shares mutable results', () => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key === 'watch' ? '["id",42,"id",null,"other"]' : null,
  })
  readStoredStringSet('watch').clear()
  expect([...readStoredStringSet('watch')]).toEqual(['id', 'other'])
  expect(readStoredStringSet('missing').size).toBe(0)
})

it('can recover from disabled storage, invalid JSON and the wrong format', () => {
  const getItem = vi.fn().mockImplementationOnce(() => { throw new Error('storage blocked') })
    .mockReturnValueOnce('{').mockReturnValueOnce('{}').mockReturnValueOnce('["restored"]')
  vi.stubGlobal('localStorage', { getItem })
  expect(Array.from({ length: 4 }, () => [...readStoredStringSet('key')])).toEqual([[], [], [], ['restored']])
})
