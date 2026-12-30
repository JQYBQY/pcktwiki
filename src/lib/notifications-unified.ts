export interface UnifiedNotification {
  id: string
  source: 'wiki' | 'forum' | 'review'
  kind: 'wiki-change' | 'forum-reply' | 'review'
  createdAt: string
  headline: string
  detail?: string
  meta?: string
  href: string | null
  externalHref?: string
  read: boolean
}

/** Stack bursts of edits from the same wiki. */
export function stackWikiChangeRows(rows: UnifiedNotification[]): UnifiedNotification[] {
  const bursts = new Map<string, UnifiedNotification[]>()
  const others: UnifiedNotification[] = []
  for (const row of rows) {
    if (row.kind !== 'wiki-change' || !row.meta) {
      others.push(row)
      continue
    }
    const key = row.meta
    const burst = bursts.get(key)
    if (burst) burst.push(row)
    else bursts.set(key, [row])
  }

  const stacked: UnifiedNotification[] = []
  for (const [wikiName, burst] of bursts) {
    const newest = burst[0]!
    if (burst.length < 3) {
      stacked.push(...burst)
      continue
    }
    stacked.push({
      ...newest,
      headline: `New activity in ${wikiName}`,
      detail: burst
        .slice(0, 3)
        .map((row) => row.headline)
        .join(' · '),
    })
  }
  return [...stacked, ...others].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
