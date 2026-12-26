import type { Agent } from '@atproto/api'
import type { ActorProfile, StandardSiteDocument } from '@/types/lichen'
import { readDocument } from '@pocket-app/publishing'

export { listStandardDocuments, listStandardPublications, STANDARD_DOCUMENT, STANDARD_PUBLICATION } from '@pocket-app/publishing'

export async function getActorProfile(agent: Pick<Agent, 'getProfile'>, did: string): Promise<ActorProfile> {
  try {
    const response = await agent.getProfile({ actor: did })
    if (response.data.did !== did) return {}
    return {
      displayName: response.data.displayName,
      description: response.data.description,
      avatar: response.data.avatar,
      handle: response.data.handle,
    }
  } catch {
    return {}
  }
}

export async function getStandardDocumentByUri(
  agent: Agent,
  atUri: string,
): Promise<StandardSiteDocument | null> {
  return readDocument(agent, atUri).catch(() => null)
}

export function documentToPcktBlogUrl(document: StandardSiteDocument, publicationUrl?: string): string | null {
  // Publication URLs are wiki-owner records — only http(s) may become a link.
  if (publicationUrl && /^https?:\/\//i.test(publicationUrl) && document.path) {
    const base = publicationUrl.replace(/\/$/, '')
    const path = document.path.startsWith('/') ? document.path : `/${document.path}`
    return `${base}${path}`
  }
  return null
}

export function formatDocumentDate(value?: string): string {
  if (!value) return ''
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}
