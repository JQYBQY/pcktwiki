import { findGuestFeedWiki } from '@/data/guest-feed'

const patterns: Record<string, RegExp> = {
  'at-protocol': /\b(at ?proto(?:col)?|bluesky|social web|fediverse)\b/i,
  community: /\b(collective|communit(?:y|ies)|fandom|fans?|collaborative|shared)\b/i,
  lore: /\b(world ?building|lore|fiction(?:al)?|fantasy|universes?|characters?|rpg|games?)\b/i,
  garden: /\b(gardens?|commonplace|zettelkasten|second brain|pkm)\b/i,
  personal: /\b(personal|my|journals?|notebooks?|diary)\b/i,
  'getting-started': /\b(getting started|welcome|tutorials?|beginner|introduction|how to)\b/i,
}

export function topicsForWiki(wiki: {
  handle: string
  slug: string
  name: string
  description?: string
}, curatedOnly = false): string[] {
  const pick = findGuestFeedWiki(wiki.handle, wiki.slug)
  if (curatedOnly || pick) return pick?.topics ?? []
  const text = [wiki.name, wiki.slug, wiki.description].join(' ').replace(/[-_]/g, ' ')
  return Object.keys(patterns).filter((id) => patterns[id]!.test(text))
}

export function recentWikis<T>(rows: T[], dateFor: (row: T) => string, days: number, now = Date.now()): T[] {
  return rows.map((row) => ({ row, at: Date.parse(dateFor(row)) }))
    .filter(({ at }) => at <= now && at > now - days * 86_400_000)
    .sort((a, b) => b.at - a.at)
    .map(({ row }) => row)
}
