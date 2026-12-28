// The editor mutates notes in place. Keep derived data only for the lifetime
// of its note, and check the fields each calculation actually reads.
export function noteIndex<N extends { content: string; slug: string }, T>(
  compute: (note: N) => T,
) {
  const cache = new WeakMap<N, { source: string; slug: string; value: T }>()
  return (note: N) => {
    const { content, slug } = note
    const prior = cache.get(note)
    if (prior && prior.source === content && prior.slug === slug) return prior.value
    const value = compute(note)
    cache.set(note, { source: content, slug, value })
    return value
  }
}
