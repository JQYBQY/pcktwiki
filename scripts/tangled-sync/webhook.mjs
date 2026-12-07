import { createHmac, timingSafeEqual } from 'node:crypto'

const sha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/

export function parseTangledPush(headers, raw, { secret, repoDid, repoName, owner, webhookRepo, branch }) {
  const signature = headers['x-tangled-signature-256']
  if (typeof signature !== 'string' || !/^sha256=[0-9a-f]{64}$/i.test(signature)) {
    return { status: 401 }
  }
  const expected = createHmac('sha256', secret).update(raw).digest()
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) return { status: 401 }
  if (headers['x-tangled-event'] !== 'push') return { status: 204 }
  const id = headers['x-tangled-delivery']
  if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) return { status: 400 }
  let data
  try { data = JSON.parse(raw.toString('utf8')) } catch { return { status: 400 } }
  if (!data || typeof data.ref !== 'string' || !sha.test(data.after ?? '')) return { status: 400 }
  const repo = data.repository
  const statedDid = repo?.repo_did ?? repo?.repoDid ?? repo?.did
  if (data.ref !== `refs/heads/${branch}`) return { status: 204 }
  if (/^0+$/.test(data.after)) return { status: 204 }
  const fullName = repo?.full_name
  const matches = statedDid ? statedDid === repoDid : typeof fullName === 'string' && (
    fullName === webhookRepo || fullName === `${repoDid}/self` || fullName === `${owner}/${repoName}` ||
    (!webhookRepo && repo.owner?.did === owner && repo.name === repoName &&
      fullName.startsWith(`${owner}/`) && /^[\w~.:-]+$/.test(fullName.slice(owner.length + 1)))
  )
  if (!matches) return { status: 403 }
  return { status: 202, id, commit: data.after }
}
