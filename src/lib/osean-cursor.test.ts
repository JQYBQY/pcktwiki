import { expect, it } from 'vitest'
import { cursorShake } from './osean-cursor'

it('enlarges the cursor for quick reversals, with ordinary travel excluded', () => {
  const samples = (xs: number[], step: number) => xs.map((x, i) => ({ x, y: 0, time: i * step }))
  expect(cursorShake(samples([0, 105, 0, 105], 25))).toBe(true)
  expect(cursorShake(samples([0, 105, 210, 315], 25))).toBe(false)
  expect(cursorShake(samples([0, 20, 0, 20], 25))).toBe(false)
  expect(cursorShake(samples([0, 105, 0, 105], 140))).toBe(false)
})
