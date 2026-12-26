import { Agent, schemas } from '@atproto/api'

const methods = {
  resolveHandle: 'com.atproto.identity.resolveHandle',
  getProfile: 'app.bsky.actor.getProfile',
  searchActorsTypeahead: 'app.bsky.actor.searchActorsTypeahead',
  getFollows: 'app.bsky.graph.getFollows',
  listRecords: 'com.atproto.repo.listRecords',
  getRecord: 'com.atproto.repo.getRecord',
}

// Keep SDK validation and referenced types, without shipping the entire
// write, chat and moderation schema registry on a public page.
const ids = new Set(Object.values(methods))
function collect(value: unknown) {
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    if (key === 'ref' || key === 'refs') {
      for (const ref of Array.isArray(child) ? child : [child]) {
        if (typeof ref !== 'string') continue
        const id = ref.replace(/^lex:/, '').split('#')[0]
        if (id) ids.add(id)
      }
    } else collect(child)
  }
}

const docs = new Map<string, typeof schemas[number]>(schemas.map((doc) => [doc.id, doc]))
for (const id of ids) {
  const doc = docs.get(id)
  if (!doc) throw new Error('Missing AT Protocol schema ' + id)
  collect(doc.defs)
}

export const publicReadSchemas = {
  methods,
  schemas: schemas.filter((doc) => ids.has(doc.id)),
  labelers: Agent.appLabelers.map((did) => did + ';redact').join(', '),
}
