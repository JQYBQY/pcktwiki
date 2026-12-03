import { LICHEN_COLLECTIONS } from '@pocket-app/wiki'

export {
  canEdit, canManage, canRead, getAccessLevel, normalizeRole, visibilityLabel,
  type AccessLevel, type MemberRole, type WikiVisibility,
} from '@pocket-app/wiki'

/**
 * Record types this app reads and writes.
 *
 * The `wiki.lichen.*` entries are Lichen's own lexicons, mirrored verbatim from
 * upstream — writing them is what makes a wiki created here readable in
 * lichen.wiki and anything else on those records. Nothing pckt-specific belongs
 * in that namespace: an NSID's authority is the project that defines it, so
 * inventing a `wiki.lichen.*` type would be squatting a namespace we don't own
 * and would collide if Lichen later defined the same name differently.
 *
 * Record types pckt.wiki invented live under `wiki.pckt.*` instead.
 */
export const COLLECTIONS = {
  ...LICHEN_COLLECTIONS,
  // Ours. Lichen defines no equivalent.
  bookmark: 'wiki.pckt.bookmark',
  mapProgress: 'wiki.pckt.mapProgress',
  policy: 'wiki.pckt.policy',
  pageGrant: 'wiki.pckt.pageGrant',
  suggestion: 'wiki.pckt.suggestion',
  approvedMedia: 'wiki.pckt.approvedMedia',
  dockButton: 'wiki.pckt.dockButton',
  dockItem: 'wiki.pckt.dockItem',
  forumTopic: 'wiki.pckt.forumTopic',
} as const

// `include:wiki.pckt.permissions` needs a resolvable lexicon at
// `_lexicon.pckt.wiki` — add it back once that domain's TXT + schema are live.
export const OAUTH_SCOPE =
  'atproto transition:generic include:wiki.lichen.permissions blob:*/*'
