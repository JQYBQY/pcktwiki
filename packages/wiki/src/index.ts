export const LICHEN_COLLECTIONS = {
  wiki: 'wiki.lichen.wiki',
  note: 'wiki.lichen.note',
  noteRevision: 'wiki.lichen.noteRevision',
  noteSnapshot: 'wiki.lichen.noteSnapshot',
  membership: 'wiki.lichen.membership',
  memberRequest: 'wiki.lichen.memberRequest',
} as const

export type MemberRole = 'admin' | 'contributor' | 'viewer'
export type WikiVisibility = 'public' | 'private'
export type AccessLevel = 'none' | 'read' | 'edit' | 'admin'

export function normalizeRole(raw: string | null | undefined): MemberRole {
  if (raw === 'admin' || raw === 'viewer') return raw
  return 'contributor'
}

export function getAccessLevel(
  wikiOwnerDid: string,
  wikiVisibility: WikiVisibility,
  userDid: string | null,
  memberRole: MemberRole | null,
): AccessLevel {
  if (userDid && wikiOwnerDid === userDid) return 'admin'
  if (memberRole === 'admin') return 'admin'
  if (memberRole === 'contributor') return 'edit'
  if (wikiVisibility === 'public') return 'read'
  if (memberRole === 'viewer') return 'read'
  return 'none'
}

/** Unlisted records still live on a public AT Protocol repository. */
export function visibilityLabel(visibility: WikiVisibility): string {
  return visibility === 'private' ? 'unlisted' : 'public'
}

export function canRead(level: AccessLevel): boolean {
  return level !== 'none'
}

export function canEdit(level: AccessLevel): boolean {
  return level === 'edit' || level === 'admin'
}

export function canManage(level: AccessLevel): boolean {
  return level === 'admin'
}

export function isDiscoverableWiki(wiki: {
  visibility?: string
  deletedAt?: string | null
  redirectSlug?: string | null
}): boolean {
  return wiki.visibility === 'public' && !wiki.deletedAt && !wiki.redirectSlug
}
