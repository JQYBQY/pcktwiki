import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import { planSync } from './plan.mjs'
import { createMediaSync } from './media.mjs'

function checkpoint({ path, slug, noteUri, head, text, hash, wikiText, media }) {
  return { path, slug, noteUri, head, text, hash, wikiText, media }
}

export async function syncWiki({ state, save, git, lichen, apply = false, commit }) {
  const head = await git.fetchHead()
  if (commit && head !== commit && !await git.isAncestor(commit, head)) {
    throw new Error('The delivered commit is no longer on the configured Git branch.')
  }
  if (state.gitCommit && head !== state.gitCommit &&
    !state.pending && !await git.isAncestor(state.gitCommit, head)) {
    throw new Error('The Git branch was rewritten since the last sync. Review the new head before reconnecting.')
  }

  async function finish(operation) {
    const pushed = head === operation.gitCommit || (head !== operation.parent && await git.isAncestor(operation.gitCommit, head))
    if (head !== operation.parent && !pushed) {
      throw new Error('Git advanced during a pending sync. Review the pending operation before retrying.')
    }
    if (!pushed) await git.push(operation.gitCommit, true)
    for (const page of operation.pages) {
      if (!page.write || page.applied) continue
      page.head = await lichen.apply(page, operation.id)
      page.noteUri = page.write.noteUri
      page.applied = true
      await save()
    }
    if (!pushed) await git.push(operation.gitCommit)
    const confirmed = await git.fetchHead()
    if (confirmed !== operation.gitCommit && !await git.isAncestor(operation.gitCommit, confirmed)) {
      throw new Error('Could not confirm the sync commit on the remote branch.')
    }
    state.pages = operation.pages.map(checkpoint)
    state.gitCommit = operation.gitCommit
    state.pending = null
    await save()
    return { commit: state.gitCommit, synced: state.pages.length, operation: operation.id }
  }

  if (state.pending) {
    if (apply) return finish(state.pending)
    return { pending: state.pending.id, commit: state.pending.gitCommit }
  }

  const [gitView, wiki] = await Promise.all([git.snapshot(head, state.gitCommit), lichen.snapshot(state)])
  const media = createMediaSync(state, gitView, git)
  const mapped = new Map((state.pages ?? []).map((page) => [page.noteUri, gitView.renames.get(page.path) ?? page.path]))
  const gitSlugs = new Map([...gitView.files.keys()].map((path) => [
    posix.basename(path, posix.extname(path)).toLowerCase().replace(/[^a-z0-9_:]+/g, '-'), path,
  ]))
  const normalized = await Promise.all(wiki.map((note) => media.normalizeNote(
    note,
    mapped.get(note.uri) ?? gitSlugs.get(note.slug) ?? `${note.slug}.md`,
  )))
  const plan = planSync(state, gitView, normalized)
  for (const page of plan.pages) {
    if (gitView.reserved.has(page.path) || gitView.assets.has(page.path)) {
      plan.conflicts.push({ path: page.path, reason: 'The destination is occupied by a non-Markdown entry' })
    }
  }
  if (plan.conflicts.length) return { commit: head, conflicts: plan.conflicts }

  const changes = new Map(plan.pages.filter((page) => page.gitWrite).map((page) => [page.path, page.text]))
  const oldWiki = new Map(wiki.map((note) => [note.uri, note.rawContent]))
  const upload = apply ? lichen.upload : async (data) => ({ url: `planned-attachment:${data.length}` })
  for (const page of plan.pages) {
    const prepared = await media.prepare(page, upload)
    Object.assign(page, prepared)
    page.wikiWrite = prepared.wikiText !== (oldWiki.get(page.noteUri) ?? null)
  }
  for (const [path, data] of media.exports) changes.set(path, data)
  if (!apply) return {
    commit: head,
    gitChanges: [...changes.keys()],
    wikiChanges: plan.pages.filter((page) => page.wikiWrite).map((page) => page.path),
    conflicts: [],
  }
  if (!changes.size && head === state.gitCommit && !plan.pages.some((page) => page.wikiWrite) &&
    JSON.stringify(plan.pages.map(checkpoint)) === JSON.stringify(state.pages)) return { commit: head, synced: state.pages.length }

  const id = randomUUID()
  const gitCommit = await git.buildCommit(head, changes, id)
  for (const page of plan.pages) {
    if (!page.wikiWrite) continue
    page.write = await lichen.reserve(page)
    // A revision can only carry blobs uploaded by its own author.
    page.blobs = page.media.filter((item) => item.blob && item.url.startsWith(`/blob/${page.write.actor}/`))
      .reduce((blobs, item) => blobs.has(item.url) ? blobs : blobs.set(item.url, item.blob), new Map())
    page.blobs = [...page.blobs.values()]
  }
  state.pending = { id, parent: head, gitCommit, pages: plan.pages }
  await save()
  return finish(state.pending)
}
