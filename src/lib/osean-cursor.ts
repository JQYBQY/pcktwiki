export interface CursorSample { x: number; y: number; time: number }

/** Find deliberate back-and-forth motion within a short window. */
export function cursorShake(samples: CursorSample[]): boolean {
  if (samples.length < 4) return false

  function reversals(axis: 'x' | 'y') {
    let extreme = samples[0][axis]
    let direction = 0
    let turns = 0
    for (const sample of samples) {
      const delta = sample[axis] - extreme
      if (direction * delta > 0) extreme = sample[axis]
      else if (Math.abs(delta) >= 44) {
        if (direction) turns++
        extreme = sample[axis]
        direction = Math.sign(delta)
      }
    }
    return turns
  }

  let distance = 0
  for (let i = 1; i < samples.length; i++) {
    distance += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y)
  }
  return distance >= Math.max(240, (samples.at(-1)!.time - samples[0].time) * 1.1) &&
    Math.max(reversals('x'), reversals('y')) >= 2
}
