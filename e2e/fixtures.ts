import type { Browser } from '@e2e-dev/web'

export const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
export const handle = 'atlas.example'
export const noteKey = '3lv6scxggrh2a'
export const blogKey = '3lv6scxggrh2b'
export const postKey = '3lv6scxggrh2c'
const revisionKey = '3lv6scxggrh2d'
const cid = 'bafyreicjclx66vstawgvawlzrk5sdbjemxmhfheq7guvenfcf7h6kfope4'
const createdAt = '2026-08-01T12:00:00.000Z'
const wikiCollection = 'wiki.lichen.wiki'
const noteCollection = 'wiki.lichen.note'
const revisionCollection = 'wiki.lichen.noteRevision'
const wikiRef = `at://${did}/${wikiCollection}/atlas`
const noteRef = `at://${did}/${noteCollection}/${noteKey}`
const publicationRef = `at://${did}/site.standard.publication/${blogKey}`
const record = (collection: string, key: string, value: Record<string, string>) => ({
  uri: `at://${did}/${collection}/${key}`, cid, value: { $type: collection, createdAt, ...value },
})

const records: Record<string, ReturnType<typeof record>> = {
  [wikiCollection]: record(wikiCollection, 'atlas', { name: 'Field Atlas', language: 'en', visibility: 'public' }),
  [noteCollection]: record(noteCollection, noteKey, { title: 'Map Room', slug: 'home', wikiRef }),
  [revisionCollection]: record(revisionCollection, revisionKey, {
    noteRef, diffFormat: 'full-text', diff: 'The atlas records the northern trails and their landmarks.',
  }),
  'site.standard.publication': record('site.standard.publication', blogKey, {
    name: 'Atlas Notes', url: 'https://atlas.example/blog',
  }),
  'site.standard.document': record('site.standard.document', postKey, {
    title: 'Trail report', textContent: 'The bridge is open again.', publishedAt: createdAt, site: publicationRef,
  }),
}

export const tangledRepoDid = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'
const repo = {
  uri: `at://${tangledRepoDid}/org.tangled.repo.manifest/self`,
  value: { declaration: { owner: did, name: 'trail-maps' }, description: 'Maps of the northern trails' },
  knot: 'knot.atlas.example', defaultBranch: 'main',
}

export async function mockServices(browser: Browser, appUrl: string, options: { rateLimitSearch?: boolean } = {}) {
  const origin = new URL(appUrl).origin
  const searchTimes: number[] = []
  const requests: URL[] = []
  await browser.route('**/*', async (route) => {
    const url = new URL(route.request.url)
    if (url.origin === origin) return route.continue()
    if (url.protocol !== 'https:') return route.abort()
    requests.push(url)
    const headers = { 'access-control-allow-origin': '*' }
    const json = (body: Exclude<Parameters<typeof route.fulfill>[0]['json'], undefined>) => route.fulfill({ headers, json: body })
    const nsid = url.pathname.split('/').pop()

    switch (url.hostname) {
      case 'public.api.bsky.app':
        if (nsid === 'com.atproto.identity.resolveHandle') return json({ did })
        return json({ did, handle, displayName: 'Field Atlas', follows: [], posts: [] })
      case 'plc.directory':
        return json({ id: did, alsoKnownAs: [`at://${handle}`], service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.atlas.example' }] })
      case 'pds.atlas.example': {
        const value = records[url.searchParams.get('collection') ?? '']
        if (nsid === 'com.atproto.repo.listRecords') return json({ records: value ? [value] : [] })
        if (value) return json(value)
        return route.fulfill({ status: 404, headers, json: { error: 'RecordNotFound' } })
      }
      case 'lichen.wiki':
        return json({ notes: [], wikis: [] })
      case 'relay1.us-west.bsky.network':
        return json({ repos: [] })
      case 'constellation.microcosm.blue':
        return json({ links: {}, records: [], total: 0 })
      case 'api.tangled.org':
        if (url.searchParams.get('q') === 'trail') {
          searchTimes.push(Date.now())
          if (options.rateLimitSearch && searchTimes.length === 1) {
            return route.fulfill({
              status: 429, headers: { ...headers, 'retry-after': '1' }, json: { error: 'RateLimitExceeded' },
            })
          }
        }
        return json(nsid === 'org.tangled.search.query' ? { hits: [repo], total: 1 } : repo)
      case 'knot.atlas.example':
        if (nsid === 'org.tangled.git.getTree') return json({ entries: [{ name: 'README.md', mode: '0100644', size: 21 }] })
        if (nsid === 'org.tangled.git.getBlob') return route.fulfill({ headers, body: 'Trail maps from Git.' })
        if (nsid === 'org.tangled.git.listBranches') return json({ branches: [{ name: 'main' }], defaultBranch: 'main' })
        return json({ commits: [{ hash: 'ab'.repeat(20), message: 'Add trail maps' }] })
      case 'commerce.example.test':
      case 'api.allour.wiki':
        return json({ currency: 'usd', products: [], shippingRegions: [] })
      default:
        return route.abort()
    }
  })
  return { requests, searchTimes }
}
