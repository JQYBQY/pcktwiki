import { reuseHandleLookup } from './initial-handle'
import type { Agent } from '@atproto/api'
import { XrpcClient, type CallOptions, type QueryParams } from '@atproto/xrpc'
import type { RepoReader } from '@pocket-app/atproto'

declare const __PUBLIC_READ__: typeof import('../../../scripts/public-read-schemas').publicReadSchemas

export type PublicAgent = RepoReader & Pick<Agent,
  'resolveHandle' | 'getProfile' | 'searchActorsTypeahead' | 'getFollows'
>

/** Anonymous queries only. Authenticated sessions keep the full SDK Agent. */
export function publicReadAgent(service: string, fetch: typeof globalThis.fetch): PublicAgent {
  const { methods, schemas, labelers } = __PUBLIC_READ__
  const client = new XrpcClient({ service, fetch: reuseHandleLookup(service, fetch) }, schemas)
  client.setHeader('atproto-accept-labelers', labelers)
  const query = (id: string) => (params?: QueryParams, options?: CallOptions) =>
    client.call(id, params, undefined, options)

  const repo = {
    getRecord: query(methods.getRecord),
    listRecords: query(methods.listRecords),
  }
  return {
    com: { atproto: { repo } },
    resolveHandle: query(methods.resolveHandle),
    getProfile: query(methods.getProfile),
    searchActorsTypeahead: query(methods.searchActorsTypeahead),
    getFollows: query(methods.getFollows),
  }
}
