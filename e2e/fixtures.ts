/// <reference lib="dom" />

import type { Browser } from '@e2e-dev/web'
import type { JsonValue } from 'e2e'

export const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
export const handle = 'atlas.example'
export const noteKey = '3lv6scxggrh2a'
export const guideKey = '3lv6scxggrh2e'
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
type FixtureRecord = {
  uri: string
  cid: string
  value: Record<string, JsonValue>
}

const record = (collection: string, key: string, value: Record<string, JsonValue>): FixtureRecord => ({
  uri: `at://${did}/${collection}/${key}`,
  cid,
  value: { $type: collection, createdAt, ...value },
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

export async function mockServices(browser: Browser, appUrl: string, options: {
  rateLimitSearch?: boolean
  editableWiki?: boolean
  directorySnapshot?: 'available' | 'missing'
  joinRequest?: boolean
} = {}) {
  const origin = new URL(appUrl).origin
  const searchTimes: number[] = []
  const requests: URL[] = []
  const repoRecords = new Map(Object.values(structuredClone(records)).map((item) => [item.uri, item]))
  if (options.editableWiki) {
    Object.assign(repoRecords.get(wikiRef)!.value, {
      navbarLinks: [
        { label: 'Wiki home', url: 'home' },
        { label: 'Trail guide', url: 'guide' },
        { label: 'Trip reports', url: 'reports' },
      ],
      headerLinks: [{ label: 'North pass', url: 'north' }, { label: 'Field map', url: 'map' }],
    })
    const guide = record(noteCollection, guideKey, { title: 'Trail Guide', slug: 'guide', wikiRef })
    const revision = record(revisionCollection, '3lv6scxggrh2f', {
      noteRef: guide.uri, diffFormat: 'full-text', diff: 'Follow the old trail uphill.',
    })
    const snapshot = record('wiki.lichen.noteSnapshot', '3lv6scxggrh2g', {
      noteRef: guide.uri, atRevision: revision.uri, content: 'Follow the old trail uphill.',
    })
    for (const item of [guide, revision, snapshot]) repoRecords.set(item.uri, item)
  }
  const requesterDid = 'did:plc:cccccccccccccccccccccccc'
  const memberRequest = 'wiki.lichen.memberRequest'
  if (options.joinRequest) {
    const item = record(memberRequest, postKey, { wikiRef })
    item.uri = `at://${requesterDid}/${memberRequest}/${postKey}`
    repoRecords.set(item.uri, item)
  }
  await browser.route('**/*', async (route) => {
    const url = new URL(route.request.url)
    if (url.origin === origin) {
      if (!options.directorySnapshot || url.pathname !== '/wiki-directory-snapshot.json') return route.continue()
      if (options.directorySnapshot === 'missing') return route.fulfill({ status: 404 })
      return route.fulfill({ json: {
        version: 1,
        generatedAt: new Date().toISOString(),
        wikis: [{
          did, handle, slug: 'atlas', name: 'Atlas from snapshot', description: 'Cached public wiki',
          pdsHost: 'atlas.example', accentColor: '#854EAB', createdAt,
          lastActivity: new Date().toISOString(), noteCount: 2,
        }],
      } })
    }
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
        if (nsid === 'com.atproto.repo.putRecord' && options.editableWiki) {
          const body = JSON.parse(route.request.postData ?? '{}')
          const item = record(body.collection, body.rkey, body.record)
          repoRecords.set(item.uri, item)
          return json({ uri: item.uri, cid })
        }
        if (nsid === 'com.atproto.repo.applyWrites' && options.editableWiki) {
          const body = JSON.parse(route.request.postData ?? '{}')
          for (const write of body.writes) {
            if (write.$type !== 'com.atproto.repo.applyWrites#delete') throw new Error('Unexpected repo write')
            repoRecords.delete(`at://${body.repo}/${write.collection}/${write.rkey}`)
          }
          return json({})
        }
        const collection = url.searchParams.get('collection') ?? ''
        const prefix = `at://${url.searchParams.get('repo') ?? did}/${collection}/`
        if (nsid === 'com.atproto.repo.listRecords') {
          return json({ records: [...repoRecords.values()].filter((item) => item.uri.startsWith(prefix)) })
        }
        const value = repoRecords.get(`${prefix}${url.searchParams.get('rkey')}`)
        if (value) return json(value)
        return route.fulfill({ status: 404, headers, json: { error: 'RecordNotFound' } })
      }
      case 'lichen.wiki':
        return json({ notes: [], wikis: [] })
      case 'relay1.us-west.bsky.network':
        return json({ repos: options.directorySnapshot ? [{ did }] : [] })
      case 'constellation.microcosm.blue':
        if (options.joinRequest && url.searchParams.get('source') === memberRequest + ':wikiRef' &&
            url.searchParams.get('subject') === wikiRef) {
          return json({ records: [{ did: requesterDid, collection: memberRequest, rkey: postKey }], total: 1 })
        }
        return json({ links: {}, records: [], total: 0 })
      case 'api.pub-search.waow.tech':
        return json({ results: [{
          uri: `at://did:plc:cccccccccccccccccccccccc/site.standard.document/${postKey}`,
          title: 'Notes from the trail',
          publicationName: 'Summit Letters',
          platform: 'leaflet',
          url: 'https://summit.example/notes-from-the-trail',
          createdAt,
        }] })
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
  return { requests, searchTimes, repoRecords }
}

/** Attach a synthetic owner agent after the app has mounted its stores. */
export async function signInFixtureOwner(browser: Browser) {
  await browser.evaluate(({ did, handle }) => {
    const app = document.querySelector('#app') as HTMLElement & {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, { $patch: (state: object) => void }> } } } }
    }
    const auth = app.__vue_app__.config.globalProperties.$pinia._s.get('auth')
    if (!auth) throw new Error('Missing app auth store')

    async function request(method: string, params: Record<string, unknown>, write = false) {
      const url = new URL(`https://pds.atlas.example/xrpc/com.atproto.repo.${method}`)
      if (!write) {
        for (const [key, value] of Object.entries(params)) {
          if (value !== undefined) url.searchParams.set(key, String(value))
        }
      }
      const response = await fetch(url, write ? { method: 'POST', body: JSON.stringify(params) } : {})
      const data = await response.json()
      if (!response.ok) {
        const { error } = data as { error?: string }
        throw Object.assign(new Error(error), { status: response.status, error })
      }
      return { data }
    }

    auth.$patch({
      did, handle,
      agent: {
        accountDid: did, assertDid: did,
        com: { atproto: { repo: {
          listRecords: (params: Record<string, unknown>) => request('listRecords', params),
          getRecord: (params: Record<string, unknown>) => request('getRecord', params),
          putRecord: (params: Record<string, unknown>) => request('putRecord', params, true),
          applyWrites: (params: Record<string, unknown>) => request('applyWrites', params, true),
        } } },
      },
    })
    return true
  }, { did, handle })
}
