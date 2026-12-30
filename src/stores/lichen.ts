import type { RecentChangeTeaser } from '@/lib/lichen/recent-changes'
import { takeInitialRead } from '@/lib/atproto/initial-read'
import * as TID from '@atcute/tid'
import { defineStore } from 'pinia'
import { computed, ref, shallowReactive, toRaw } from 'vue'
import type { Agent } from '@atproto/api'
import type { RepoReader } from '@pocket-app/atproto'
import {
  deleteMembershipRecord,
  deleteNoteRecord,
  deleteNoteWithRevisions,
  deleteRevisionRecord,
  deleteWikiRecord,
  getWikiBySlug,
  listMemberships,
  listNotes,
  listRevisions,
  listRecentRevisions,
  type RevisionScan,
  readRevisionRecord,
  listMissingNoteRevisions,
  listWikis,
  parseAtUri,
  putWikiAtSlug,
  updateMembershipRole,
  updateNoteNavTitle,
  updateNoteSlug,
  updateNoteSubheaderLinks,
  updateNoteWikiRef,
  updateWikiHeaderLinks,
  updateWikiNavbarLinks,
  updateWikiSidebarOrder,
  updateWikiHeaderImage,
  updateWikiName,
  updateWikiRecord,
  updateWikiTheme,
  type WikiThemeFields,
  updateWikiVisibility,
  writeMembershipRecord,
  writeNoteRecord,
  writeRevisionRecord,
  writeWikiRecord,
  uniqueSlug,
  isValidSlug,
  normalizeArticleSlug,
} from '@/lib/atproto/lichen'
import { mapWithConcurrency } from '@/lib/concurrency'
import { getReadAgentForRepo } from '@/lib/atproto/auth'
import {
  canReadPrivateWikiNotes,
  loadLichenRevisionAncestors,
  mergeLichenAppViewNotes,
  ownerPageBudget,
  publicNoteHeads,
  mergePrivateWikiNotes,
} from '@/lib/lichen/appview-notes'
import {
  COLLECTIONS,
  canEdit,
  canManage,
  getAccessLevel,
  normalizeRole,
  type AccessLevel,
  type MemberRole,
} from '@/lib/lichen/collections'
import { countWantedPages } from '@/lib/lichen/maintenance'
import { computeBacklinks, getBacklinksForNote, type Backlink } from '@/lib/lichen/backlinks'
import { branchNameFromSlug, migratedBranchSlug } from '@/lib/lichen/branches'
import {
  attachContentToNotes,
  buildNoteContents,
  clearNoteDamage,
  listRevisionHistory,
  replayNote,
  replayRevisions,
  shouldSnapshot,
} from '@/lib/lichen/revisions'
import { subscribeFirehose, applyFirehoseRevision, carriesSnapshot } from '@/lib/lichen/firehose'
import { toUserFacingNetworkError } from '@/lib/http-retry'
import { removeStoredNotes, withdrawPublicCopy } from '@/lib/offline/wiki-store'
import { getPublicWikiCache, loadPublicWikiCache, setPublicWikiCache, clearPublicWikiCache, withoutArchived } from '@/lib/lichen/wiki-cache'
import {
  isWikiTrashExpired,
  isWikiTrashed,
} from '@/lib/lichen/wiki-trash'
import {
  getPendingEdits,
  reserveUpload,
  sameQueuedWiki,
  readQueue,
  type PendingEdit,
  isOnline,
  queueEdit,
  completePendingEdit,
} from '@/lib/offline-queue'
import { getPublicAgent } from '@/lib/atproto/auth'
import { resolvePdsUrl } from '@/lib/atproto/pds'
import {
  documentToPcktBlogUrl,
  getActorProfile,
  listStandardDocuments,
  listStandardPublications,
} from '@/lib/standardsite/blog'
import {
  defaultBlogStubContent,
  findBlogStubSuggestions,
  type BlogStubSuggestion,
} from '@/lib/blog-sync'
import { resolveRedirectTarget } from '@/lib/lichen/content-meta'
import { defaultHomeContent } from '@/lib/lichen/default-home'
import {
  buildForkRecord,
  forkWiki as forkWikiRecords,
  type ForkProgress,
} from '@/lib/lichen/fork-wiki'
import {
  buildWikiTimeline,
  planWikiRewind,
  reconstructNoteAtTime,
  type WikiRewindPlan,
  type WikiVersionEntry,
} from '@/lib/lichen/wiki-versions'
import { computeForkChanges, type ForkChange } from '@/lib/lichen/fork-sync'
import {
  getForkByWikiUri,
  remapForkWikiRefs,
  removeFork,
  removeForkBaseline,
  saveFork,
  setForkAutoSync,
  setForkBaseline,
  updateFork,
  type ForkRecord,
  type ForkNoteBaseline,
} from '@/lib/lichen/fork'
import { remapWikiWatchRefs } from '@/lib/watchlist'
import {
  deleteBookmark,
  findBookmarkForWiki,
  writeBookmark,
} from '@/lib/lichen/bookmarks'
import {
  deleteApprovedMediaRecord,
  deletePageGrantRecord,
  deletePolicyRecord,
  listApprovedMedia,
  listPageGrants,
  listPolicies,
  transferBlob,
  updatePolicyRecord,
  writeApprovedMediaRecord,
  writePageGrantRecord,
  writePolicyRecord,
  writeSuggestionRecord,
  type PolicyFields,
  type SuggestionInput,
} from '@/lib/atproto/collab'
import { blobRefToJson } from '@/lib/atproto/blobs'
import { doesFollow } from '@/lib/atproto/graph'
import {
  findDisallowedImages,
  findPageGrant,
  resolveViewerCapabilities,
  resolveWikiPolicy,
  withPageGrant,
  type WikiCapabilities,
} from '@/lib/lichen/collab'
import {
  listIncomingSuggestions,
  rejectSuggestionLocally,
  rewriteBlobCid,
} from '@/lib/lichen/suggestions-remote'
import { planTextRedaction } from '@/lib/lichen/redact'
import type { PublicWikiCacheEntry } from '@/lib/lichen/load-public-wiki'
import type {
  ActorProfile,
  LichenApprovedMediaRecord,
  LichenMembershipRecord,
  LichenNoteRecord,
  LichenNoteWithContent,
  LichenPageGrantRecord,
  LichenPolicyRecord,
  LichenRevisionRecord,
  LichenSuggestionRecord,
  LichenWikiRecord,
  PageGrantRole,
  StandardSiteDocument,
  StandardSitePublication,
} from '@/types/lichen'

const NO_WIKI_ACCESS: WikiCapabilities = {
  canRead: false,
  canPublish: false,
  canSuggest: false,
  imageMode: 'none',
  canSubmitImages: false,
  canManageWiki: false,
  canReviewPage: false,
}

export const useLichenStore = defineStore('lichen', () => {
  const wikis = ref<LichenWikiRecord[]>([])
  const accountProfile = ref<ActorProfile | null>(null)
  const accountProfileDid = ref<string | null>(null)
  const accountError = ref<string | null>(null)
  let accountLoadSeq = 0
  const currentWiki = ref<LichenWikiRecord | null>(null)
  const notes = ref<LichenNoteWithContent[]>([])
  /** Notes hidden via the archive — kept out of `notes` everywhere. */
  const archivedNotes = ref<LichenNoteWithContent[]>([])

  const revisions = ref<LichenRevisionRecord[]>([])
  const memberships = ref<LichenMembershipRecord[]>([])
  const profile = ref<ActorProfile | null>(null)
  const ownerHandle = ref<string | null>(null)
  const blogPosts = ref<StandardSiteDocument[]>([])
  const publications = ref<StandardSitePublication[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)
  const access = ref<AccessLevel>('none')
  const policyRecord = ref<LichenPolicyRecord | null>(null)
  const pageGrants = ref<LichenPageGrantRecord[]>([])
  const approvedMedia = ref<LichenApprovedMediaRecord[]>([])
  const capabilities = ref<WikiCapabilities>({ ...NO_WIKI_ACCESS })
  const incomingSuggestions = ref<LichenSuggestionRecord[]>([])
  const suggestionsLoading = ref(false)
  const currentViewerDid = ref<string | null>(null)
  const firehoseUnsub = ref<ReturnType<typeof subscribeFirehose> | null>(null)
  const activeWikiScope = ref<string | null>(null)
  const forkInfo = ref<ForkRecord | null>(null)
  const forkChanges = ref<ForkChange[]>([])
  const forkChecking = ref(false)
  const forking = ref(false)
  const forkProgress = ref<ForkProgress | null>(null)
  const lastSyncedAt = ref<number | null>(null)
  const cachedFrom = ref<number | null>(null)
  let loadSeq = 0
  /**
   * Whether `revisions` currently holds the wiki's ENTIRE history. Page views
   * load newest-first with snapshot anchoring; history/merge/rewind pages call
   * ensureFullHistory() before reading deep history.
   */
  const fullHistoryLoaded = ref(false)
  const bulkRecentChanges = ref<RecentChangeTeaser[]>()
  let historyRequest: Promise<void> | undefined
  let refreshRequest: Promise<void> | undefined
  let historyScan: RevisionScan | undefined
  let historyRoute = () => true

  const activeWikis = computed(() =>
    wikis.value.filter((wiki) => !isWikiTrashed(wiki) && !wiki.redirectSlug),
  )
  const trashedWikis = computed(() =>
    wikis.value
      .filter((wiki) => isWikiTrashed(wiki) && !isWikiTrashExpired(wiki) && !wiki.redirectSlug)
      .slice()
      .sort((a, b) => Date.parse(b.deletedAt ?? '') - Date.parse(a.deletedAt ?? '')),
  )
  const wikiRedirectSlug = ref<string | null>(null)

  function refreshForkInfo(): void {
    forkInfo.value = currentWiki.value
      ? getForkByWikiUri(currentWiki.value.uri) ?? null
      : null
  }

  /**
   * When a fork is opened on a device without a local registry entry, rebuild
   * sync state from wiki.forkedFrom. Baselines are seeded from current fork
   * content so the first upstream check only surfaces genuine divergence.
   */
  async function rehydrateForkInfo(): Promise<void> {
    if (forkInfo.value) return
    const wiki = currentWiki.value
    if (!wiki?.forkedFrom || !canManage(access.value)) return

    const parsed = parseAtUri(wiki.forkedFrom)
    if (!parsed || parsed.collection !== 'wiki.lichen.wiki') return

    try {
      const profile = await getActorProfile(await getPublicAgent(), parsed.did)
      const sourceHandle = profile.handle
      if (!sourceHandle || currentWiki.value?.uri !== wiki.uri || !canManage(access.value)) return

      const baselines: Record<string, ForkNoteBaseline> = {}
      for (const note of notes.value) {
        baselines[note.slug] = {
          sourceContent: note.content,
          sourceRevisionUri: note.latestRevisionUri,
        }
      }

      saveFork({
        forkWikiUri: wiki.uri,
        forkSlug: wiki.slug,
        forkHandle: ownerHandle.value ?? '',
        sourceDid: parsed.did,
        sourceHandle,
        sourceSlug: parsed.rkey,
        sourceWikiUri: wiki.forkedFrom,
        createdAt: wiki.forkedAt ?? wiki.createdAt,
        autoSync: false,
        lastCheckedAt: null,
        baselines,
      })
      refreshForkInfo()
    } catch {
      // Source actor may be unavailable; attribution badge still works via forkedFrom.
    }
  }

  // Live events can arrive before a failed archive-policy read recovers.
  let unconfirmedPolicyUri: string | undefined

  function currentWikiAsPublicEntry(): PublicWikiCacheEntry {
    if (!currentWiki.value) throw new Error('No wiki selected')
    return {
      handle: ownerHandle.value ?? '',
      slug: currentWiki.value.slug,
      did: currentWiki.value.ownerDid,
      wiki: currentWiki.value,
      noteRecords: notes.value,
      revisionRecords: revisions.value,
      notesWithContent: notes.value,
      fetchedAt: Date.now(),
    }
  }

  /** Keep the browse/session cache aligned after local writes so refresh does not revive stale warnings. */
  function persistCurrentWikiContentCache(): void {
    const handle = ownerHandle.value
    const wiki = currentWiki.value
    if (!handle || !wiki) return
    let pending: Set<string>
    try {
      pending = new Set(readQueue().map((edit) => edit.noteUri))
    } catch {
      // Keep the last confirmed copy when local storage is inaccessible.
      return
    }
    const hasPending = pending.size > 0 && notes.value.some((note) => pending.has(note.uri))
    // Never expose an owner's unsent text or title through search or a later viewer's session.
    const previous = hasPending ? getPublicWikiCache(handle, wiki.slug, Infinity) : null
    const confirmed = hasPending ? buildNoteContents(revisions.value) : null
    const titles = new Map(previous?.noteRecords.map((note) => [note.uri, note.title]))
    const records = notes.value.map((note) => {
      if (!pending.has(note.uri)) return { ...note }
      const head = confirmed?.get(note.uri)
      return { ...note, title: head?.title ?? titles.get(note.uri) ?? note.slug,
        content: head?.content ?? '', latestRevisionUri: head?.latestRevisionUri ?? null }
    })
    setPublicWikiCache({
      ...currentWikiAsPublicEntry(), noteRecords: records, notesWithContent: records,
      sessionOnly: hasPending || unconfirmedPolicyUri === wiki.uri,
    })
  }

  function wikiRepoDid(): string {
    if (!currentWiki.value) throw new Error('No wiki selected')
    return currentWiki.value.ownerDid
  }

  function assertCanEdit(): void {
    if (!canEdit(access.value)) {
      throw new Error('You do not have permission to edit this wiki')
    }
  }

  // Share one set of reactive subscriptions across the read-only sidebar,
  // graph, search and backlink passes. Editors still use the live notes.
  const readerNotes = computed(() => notes.value.map(note => {
    // Track edits once. A new list invalidates consumers while the stable
    // underlying records let the indexes reuse unchanged entries.
    void note.slug
    void note.title
    void note.navTitle
    void note.content
    return toRaw(note)
  }))

  const allLinks = computed(() =>
    currentWiki.value ? computeBacklinks(readerNotes.value, currentWiki.value.slug) : [],
  )

  function getWantedCount(visible: LichenNoteWithContent[]) {
    return countWantedPages(visible, allLinks.value)
  }

  const backlinks = computed(() => {
    if (!currentWiki.value) return []
    const known = new Set(wikis.value.map((wiki) => wiki.slug))
    known.add(currentWiki.value.slug)
    return allLinks.value.filter((link) => known.has(link.wikiSlug))
  })

  function stopFirehose() {
    firehoseUnsub.value?.()
    firehoseUnsub.value = null
  }

  function startFirehose(ownerDid: string) {
    stopFirehose()
    const stop = subscribeFirehose(ownerDid, async (commit) => {
      if (!commit.record || commit.did !== ownerDid) return
      const record = commit.record
      const note = notes.value.find((item) => item.uri === record.noteRef)
      if (!note) return

      let verified: LichenRevisionRecord | undefined
      if (carriesSnapshot(record)) {
        // A relay notification is not authority to replace an entire page.
        const uri = 'at://' + ownerDid + '/' + commit.collection + '/' + commit.rkey
        const parent = note.latestRevisionUri
        if (!parent || parent !== record.parentRevision || commit.operation !== 'create' ||
          (record.diffFormat === 'full-text' && typeof record.diff !== 'string') || toRaw(revisions.value).some((item) => item.uri === uri)) return
        const result = await readRevisionRecord(await getReadAgentForRepo(ownerDid), uri)
        if (!result || firehoseUnsub.value !== stop || !notes.value.includes(note) ||
          note.latestRevisionUri !== parent) return
        verified = result
      }
      const pending = getPendingEdits().some((edit) => edit.noteUri === note.uri)
      const applied = applyFirehoseRevision(toRaw(revisions.value), commit, verified)
      if (!applied) return

      revisions.value = applied.revisions
      // Keep the new head for conflict detection while preserving the optimistic draft.
      if (pending) {
        persistCurrentWikiContentCache()
        return
      }
      note.content = applied.content
      note.latestRevisionUri = applied.latestRevisionUri
      if (verified?.title) note.title = verified.title
      if (applied.damagedRevisions > 0) {
        note.damagedRevisions = applied.damagedRevisions
        note.damagedRevisionUris = applied.damagedRevisionUris
      } else {
        clearNoteDamage(note)
      }
      persistCurrentWikiContentCache()
    })
    firehoseUnsub.value = stop
  }

  async function resolveAccess(
    _agent: RepoReader | null,
    wiki: LichenWikiRecord,
    userDid: string | null,
    isCurrent = () => currentWiki.value?.uri === wiki.uri,
  ) {
    const wikiMemberships = memberships.value.filter((item) => item.wikiRef === wiki.uri)
    const member = userDid
      ? wikiMemberships.find((item) => item.memberDid === userDid)
      : null
    access.value = getAccessLevel(
      wiki.ownerDid,
      wiki.visibility,
      userDid,
      member ? normalizeRole(member.role) : null,
    )

    const policy = resolveWikiPolicy(
      policyRecord.value?.wikiRef === wiki.uri ? policyRecord.value : null,
    )
    const ownerFollowsViewer =
      policy.editAccess === 'followers' &&
      !!userDid &&
      userDid !== wiki.ownerDid &&
      !member
        ? await doesFollow(wiki.ownerDid, userDid)
        : false
    if (!isCurrent()) return
    capabilities.value = resolveViewerCapabilities({
      ownerDid: wiki.ownerDid,
      visibility: wiki.visibility,
      viewerDid: userDid,
      memberRole: member ? normalizeRole(member.role) : null,
      policy,
      ownerFollowsViewer,
    })
  }

  /** Wiki-wide capabilities with the viewer's grant for one article applied. */
  function capabilitiesForNote(noteSlug: string): WikiCapabilities {
    const wiki = currentWiki.value
    if (!wiki) return capabilities.value
    const grant = findPageGrant(
      pageGrants.value,
      wiki.uri,
      noteSlug,
      currentViewerDid.value,
    )
    return withPageGrant(
      capabilities.value,
      grant,
      resolveWikiPolicy(policyRecord.value?.wikiRef === wiki.uri ? policyRecord.value : null),
    )
  }

  async function loadOwnerWikis(agent: Agent): Promise<void> {
    const seq = ++accountLoadSeq
    const did = agent.accountDid
    accountError.value = null
    try {
      const [wikiList, profileData] = await Promise.all([
        listWikis(agent, did),
        getActorProfile(agent, did),
      ])
      if (seq !== accountLoadSeq) return
      wikis.value = wikiList
      accountProfile.value = profileData
      accountProfileDid.value = did
    } catch (err) {
      if (seq === accountLoadSeq) accountError.value = toUserFacingNetworkError(err)
    }
  }

  function failLoad(message: string): void {
    ++loadSeq
    clearWikiView()
    loading.value = false
    error.value = message
  }

  function prepareWikiLookup(handle: string, slug: string, viewerDid: string | null): void {
    if (activeWikiScope.value === `${handle}/${slug}` && currentViewerDid.value === viewerDid) return
    ++loadSeq
    clearWikiView()
    error.value = null
    loading.value = true
  }

  function clearWikiView(): void {
    stopFirehose()
    lastSyncedAt.value = null
    offlineIssues.clear()
    lastSync.value = null
    activeWikiScope.value = null
    wikiRedirectSlug.value = null
    currentWiki.value = null
    currentViewerDid.value = null
    ownerHandle.value = null
    profile.value = null
    notes.value = []
    archivedNotes.value = []
    revisions.value = []
    bulkRecentChanges.value = undefined
    fullHistoryLoaded.value = false
    historyRequest = refreshRequest = historyScan = undefined
    memberships.value = []
    access.value = 'none'
    capabilities.value = { ...NO_WIKI_ACCESS }
    policyRecord.value = null
    pageGrants.value = []
    approvedMedia.value = []
    incomingSuggestions.value = []
    blogPosts.value = []
    publications.value = []
    forkInfo.value = null
    forkChanges.value = []
    cachedFrom.value = null
  }

  function consumeWikiRedirectSlug(): string | null {
    const slug = wikiRedirectSlug.value
    wikiRedirectSlug.value = null
    return slug
  }

  function applyCacheHit(
    cacheHit: PublicWikiCacheEntry,
    handle: string | undefined,
  ): void {
    currentWiki.value = cacheHit.wiki
    unconfirmedPolicyUri = cacheHit.sessionOnly ? cacheHit.wiki?.uri : undefined
    revisions.value = cacheHit.revisionRecords
    const rebuilt = attachContentToNotes(
      cacheHit.noteRecords,
      buildNoteContents(cacheHit.revisionRecords),
    )
    if (handle) ownerHandle.value = handle
    partitionArchived(rebuilt)
    cachedFrom.value = cacheHit.fetchedAt
  }

  /**
   * Archive a page: flips it hidden immediately (removed from navigation,
   * search, and direct URLs) by listing its slug in the wiki's policy record.
   * The record and history stay in the repo until permanently deleted from
   * the archive.
   */
  async function archiveNote(agent: Agent, note: LichenNoteWithContent): Promise<void> {
    const wiki = currentWiki.value
    if (!wiki) throw new Error('No wiki selected')
    const existing = resolveWikiPolicy(policyRecord.value)
    if (!existing.archivedSlugs.includes(note.slug)) {
      await setWikiPolicy(agent, {
        editAccess: existing.editAccess,
        suggestionsEnabled: existing.suggestionsEnabled,
        imageMode: existing.imageMode,
        imageSubmissions: existing.imageSubmissions,
        forumEnabled: existing.forumEnabled,
        forumThreads: existing.forumThreads,
        forumMods: existing.forumMods,
        forumHiddenPosts: existing.forumHiddenPosts,
        archivedSlugs: [...existing.archivedSlugs, note.slug],
      })
    }
    notes.value = notes.value.filter((item) => item.uri !== note.uri)
    archivedNotes.value = [...archivedNotes.value, note]
    persistCurrentWikiContentCache()
    const handle = ownerHandle.value
    if (handle) void removeStoredNotes(handle, wiki.slug, wiki.uri, (item) => item.uri === note.uri)
  }

  /** Bring an archived page back — visible everywhere again. */
  async function unarchiveNote(agent: Agent, note: LichenNoteWithContent): Promise<void> {
    const wiki = currentWiki.value
    if (!wiki) throw new Error('No wiki selected')
    const existing = resolveWikiPolicy(policyRecord.value)
    if (existing.archivedSlugs.includes(note.slug)) {
      await setWikiPolicy(agent, {
        editAccess: existing.editAccess,
        suggestionsEnabled: existing.suggestionsEnabled,
        imageMode: existing.imageMode,
        imageSubmissions: existing.imageSubmissions,
        forumEnabled: existing.forumEnabled,
        forumThreads: existing.forumThreads,
        forumMods: existing.forumMods,
        forumHiddenPosts: existing.forumHiddenPosts,
        archivedSlugs: existing.archivedSlugs.filter((slug) => slug !== note.slug),
      })
    }
    archivedNotes.value = archivedNotes.value.filter((item) => item.uri !== note.uri)
    notes.value = [...notes.value, note]
    persistCurrentWikiContentCache()
    // The archived window may have skipped this note's older revisions —
    // pull the full chain so its content replays completely.
    fullHistoryLoaded.value = false
    await ensureFullHistory(agent)
  }

  /**
   * Permanently delete an archived page from the PDS: the note record and
   * every revision record are removed. Irreversible.
   */
  async function permanentlyDeleteArchivedNote(
    agent: Agent,
    note: LichenNoteWithContent,
  ): Promise<void> {
    const wiki = currentWiki.value
    if (!wiki) throw new Error('No wiki selected')
    const all = await listRevisions(agent, wiki.ownerDid)
    const revisionUris = all
      .filter((item) => item.noteRef === note.uri)
      .map((item) => item.uri)
    await deleteNoteWithRevisionsPartial(agent, revisionUris, wiki.ownerDid)
    archivedNotes.value = archivedNotes.value.filter((item) => item.uri !== note.uri)
    revisions.value = revisions.value.filter((item) => item.noteRef !== note.uri)
  }

  /**
   * Split a freshly loaded note list into visible vs archived, using the
   * policy record when it is already known. The archived half goes to
   * `archivedNotes` so the archive UI can restore or permanently delete it.
   */
  function partitionArchived(records: LichenNoteWithContent[]): void {
    const archived = resolveWikiPolicy(policyRecord.value).archivedSlugs
    const visible: LichenNoteWithContent[] = []
    const hidden: LichenNoteWithContent[] = []
    for (const note of records) {
      if (note.status === 'deleted') continue
      (archived.includes(note.slug) ? hidden : visible).push(note)
    }
    notes.value = visible
    archivedNotes.value = hidden
    restoreQueuedText()
  }

  function matchesWiki(edit: PendingEdit, wiki: LichenWikiRecord): boolean {
    return sameQueuedWiki(edit, wiki.uri, wiki.slug, ownerHandle.value ?? '')
  }

  function restoreQueuedText(): void {
    const wiki = currentWiki.value
    if (!wiki || !ownerHandle.value || currentViewerDid.value !== wiki.ownerDid) return
    const latest = new Map(getPendingEdits().filter((edit) => matchesWiki(edit, wiki)).map((edit) => [edit.noteUri, edit]))
    if (!latest.size) return
    for (const note of notes.value) {
      const edit = latest.get(note.uri)
      if (edit && note.wikiRef === wiki.uri && edit.latestRevisionUri === note.latestRevisionUri) {
        note.title = edit.title
        note.content = edit.content
      }
    }
  }

  async function tryOfflineCache(
    handle: string,
    wikiSlug: string,
    ownerDid: string,
  ): Promise<PublicWikiCacheEntry | null> {
    const stored = await loadPublicWikiCache(handle, wikiSlug, { allowStale: true })
    if (!stored?.wiki || stored.did !== ownerDid || stored.wiki.ownerDid !== ownerDid ||
      stored.handle !== handle || stored.slug !== wikiSlug || stored.wiki.slug !== wikiSlug ||
      stored.wiki.deletedAt || stored.wiki.redirectSlug) return null
    return stored
  }

  async function loadWiki(
    agent: RepoReader | null,
    ownerDid: string,
    wikiSlug: string,
    viewerDid: string | null,
    handle?: string,
    isRouteCurrent = () => true,
    includeHistory = false,
  ): Promise<void> {
    const scope = handle ? `${handle}/${wikiSlug}` : wikiSlug
    const sameWiki =
      activeWikiScope.value === scope &&
      currentWiki.value?.slug === wikiSlug &&
      currentWiki.value?.ownerDid === ownerDid &&
      currentViewerDid.value === viewerDid

    const seq = ++loadSeq
    const isCurrent = () => seq === loadSeq && isRouteCurrent()
    error.value = null

    if (!sameWiki) {
      loading.value = true
      clearWikiView()
    }
    currentViewerDid.value = viewerDid
    historyRoute = isRouteCurrent
    historyRequest = refreshRequest = historyScan = undefined
    fullHistoryLoaded.value = false

    /**
     * The full fetch-and-apply pass. Also runs in the background after a
     * cache paint (stale-while-revalidate), so a repeat visit paints instantly
     * and then quietly catches up with the PDS.
     */
    let pendingNotes: LichenNoteWithContent[] | null = null

    const fetchAndApply = async (agent: RepoReader): Promise<void> => {
      const cached =
        handle && wikiSlug ? getPublicWikiCache(handle, wikiSlug) : null
      const cacheHit =
        cached && cached.did === ownerDid && cached.wiki?.slug === wikiSlug ? cached : null

      // With a verified handle, the profile only supplies optional display details.
      const profileRequest = getPublicAgent()
        .then((profileAgent) => getActorProfile(profileAgent, ownerDid))
        .catch((): ActorProfile => ({}))
      const readBlog = () => Promise.all([
        listStandardPublications(agent, ownerDid).catch(() => [] as StandardSitePublication[]),
        listStandardDocuments(agent, ownerDid).catch(() => [] as StandardSiteDocument[]),
      ])

      let failed = false
      const reading = () => !failed && isCurrent()
      const initial = takeInitialRead(agent, ownerDid, wikiSlug, includeHistory, !viewerDid && isOnline(), reading)
      const scan: RevisionScan | undefined = initial?.scan ?? (includeHistory ? { records: [], seen: new Set() } : undefined)
      // Two full pages plus one distinct note can already justify a second
      // continuation. Verify that against actual replay anchors before reading.
      const expectedUri = `at://${ownerDid}/${COLLECTIONS.wiki}/${wikiSlug}`
      const knownUris = initial?.known ?? new Set<string>()
      let ready!: () => void
      const largeWiki = initial?.large ?? new Promise<void>((resolve) => { ready = resolve })
      const offline = cacheHit && !isOnline() ? cacheHit : null
      const notesDone = offline
        ? Promise.resolve(offline.noteRecords)
        : (initial?.notes ?? listNotes(agent, ownerDid, isCurrent, (note) => {
          if (note.wikiRef !== expectedUri) return
          knownUris.add(note.uri)
          if (knownUris.size === 201) ready()
        })).catch((error) => {
          failed = true
          throw error
        })
      const [
        wiki,
        initialNotes,
        revisionResult,
        membershipRecords,
        policyRecords,
        grantRecords,
        approvedMediaRecords,
        blog,
      ] = await Promise.all([
        // Always refresh wiki metadata when online so settings writes (header links,
        // navbar links, header image, theme, visibility) are not stuck behind the browse cache.
        offline ? offline.wiki : initial?.wiki ?? getWikiBySlug(agent, ownerDid, wikiSlug),
        Promise.race([notesDone, largeWiki]),
        // Newest-first with snapshot anchoring: pages needing full history
        // (page history, merges, rewind) call ensureFullHistory() instead.
        offline
          ? { records: offline.revisionRecords, complete: true, cursor: undefined }
          : initial?.revisions ?? listRecentRevisions(agent, ownerDid, { isCurrent, scan }),
        viewerDid ? listMemberships(agent, ownerDid).catch(() => []) : [],
        initial?.policies ?? listPolicies(agent, ownerDid).catch(() => null),
        viewerDid ? listPageGrants(agent, ownerDid).catch(() => []) : [],
        viewerDid ? listApprovedMedia(agent, ownerDid).catch(() => []) : [],
        viewerDid ? readBlog() : null,
      ])

      const canOverlap = wiki?.visibility === 'public' && wiki.uri === expectedUri &&
        !wiki.redirectSlug && !isWikiTrashed(wiki) && !!policyRecords
      let listing: ReturnType<typeof publicNoteHeads> | undefined = initial && canOverlap ? initial.heads.then(rows => rows ?? []) : undefined
      function continueHistory(target: LichenWikiRecord, pending?: Promise<unknown>) {
        const readHeads = () => listing ??= publicNoteHeads(target.uri, reading)
        return listMissingNoteRevisions(
          agent, ownerDid, revisionResult.cursor, knownUris, revisionResult.records, reading, scan,
          target.visibility === 'public' ? {
            notesDone: pending,
            onContinue: canOverlap ? readHeads : undefined,
            extraBudget: async (missing) => ownerPageBudget(ownerDid, missing, await readHeads()),
          } : undefined,
        )
      }

      // A failed or cancelled metadata read must never publish a partial wiki.
      const [noteRecords, early, bulk] = await Promise.all([
        notesDone,
        !initialNotes && canOverlap && revisionResult.cursor ? continueHistory(wiki, notesDone) : undefined,
        initial?.bulk,
      ])
      if (!isCurrent()) return

      if (!wiki) {
        error.value = 'Wiki not found'
        return
      }

      if (wiki.redirectSlug) {
        wikiRedirectSlug.value = wiki.redirectSlug
        currentWiki.value = null
        notes.value = []
        revisions.value = []
        return
      }

      wikiRedirectSlug.value = null

      if (isWikiTrashed(wiki)) {
        if (viewerDid === ownerDid) {
          error.value = 'This wiki is in the trash. Restore it from My wikis within 30 days.'
        } else {
          error.value = 'Wiki not found'
        }
        return
      }

      currentWiki.value = wiki
      bulkRecentChanges.value = bulk?.recentChanges
      unconfirmedPolicyUri = policyRecords ? undefined : wiki.uri
      const policy = policyRecords?.find((item) => item.wikiRef === wiki.uri) ?? null

      // A guest needs publishing records only for a blog page. Check again
      // after merging contributors because navigation reuses this wiki load.
      let guestBlog: ReturnType<typeof readBlog> | undefined
      function checkForBlog(pages: LichenNoteRecord[]) {
        if (!blog && !guestBlog && wiki?.visibility === 'public' && pages.some((note) => note.slug === 'blog')) {
          guestBlog = readBlog()
        }
      }

      if (offline) {
        revisions.value = offline.revisionRecords
        // Rebuild so damage flags match current replay rules, not a stale snapshot.
        notes.value = attachContentToNotes(
          offline.noteRecords,
          buildNoteContents(offline.revisionRecords),
        ).filter((note) => note.status !== 'deleted')
        cachedFrom.value = offline.fetchedAt
      } else {
        let filteredNotes: LichenNoteRecord[]
        let loadedRevisions: LichenRevisionRecord[]
        if (bulk) {
          // The gateway supplies exactly one replayed head per article.
          // Use those bodies directly and keep full history on its live route.
          filteredNotes = bulk.notes
          loadedRevisions = bulk.revisions
          pendingNotes = filteredNotes.map((note, index) => {
            const revision = loadedRevisions[index]
            return {
              ...note,
              title: revision.title ?? note.title,
              content: revision.snapshot!,
              latestRevisionUri: revision.uri,
              ...(revision.status ? { status: revision.status } : {}),
            }
          })
        } else {
          const ownNotes = noteRecords.filter((note) => note.wikiRef === wiki.uri)
          checkForBlog(ownNotes)
          if (wiki.uri !== expectedUri) {
            knownUris.clear()
            for (const note of ownNotes) knownUris.add(note.uri)
          }
          const ownRevisions = revisionResult.records.filter((revision) => knownUris.has(revision.noteRef))
          if (revisionResult.cursor && (wiki.visibility === 'public' ||
            canReadPrivateWikiNotes(wiki, membershipRecords, viewerDid))) {
            const older = early ?? await continueHistory(wiki)
            if (!isCurrent()) return
            ownRevisions.push(...older)
          }
          const heads = listing && await listing
          if (!isCurrent()) return
          const view = wiki.visibility === 'private'
            ? await mergePrivateWikiNotes(wiki, ownNotes, ownRevisions, membershipRecords, viewerDid)
            : await mergeLichenAppViewNotes(wiki, ownNotes, ownRevisions, heads, isCurrent)
          if (!isCurrent()) return
          filteredNotes = view.noteRecords
          const noteUris = new Set(filteredNotes.map((note) => note.uri))
          const byUri = new Map(revisionResult.records.filter((revision) => noteUris.has(revision.noteRef)).map((revision) => [revision.uri, revision]))
          for (const revision of view.revisionRecords) byUri.set(revision.uri, revision)
          loadedRevisions = [...byUri.values()]
          // The window covered the whole chain → this load has full history and
          // ensureFullHistory() is a no-op until the next wiki change.
          fullHistoryLoaded.value = revisionResult.complete &&
            loadedRevisions.every((revision) => !revision.parentRevision || byUri.has(revision.parentRevision))

          if (!fullHistoryLoaded.value) historyScan = scan
          const contents = 'content' in view && view.content instanceof Map &&
            view.revisionRecords.length === loadedRevisions.length &&
            loadedRevisions.every((rev, i) => rev === view.revisionRecords[i])
            ? view.content : buildNoteContents(loadedRevisions)
          pendingNotes = attachContentToNotes(filteredNotes, contents)
        }
        const revisionCount = loadedRevisions.length
        revisions.value = loadedRevisions
        cachedFrom.value = null

        if (handle) {
          const pdsUrl = await resolvePdsUrl(ownerDid).catch(() => null)
          if (!isCurrent()) return
          // Policy is not part of the offline schema. Never expose archived pages
          // by replaying a snapshot without it, or persist a locally edited window.
          const stable = toRaw(revisions.value) === loadedRevisions && loadedRevisions.length === revisionCount
          if (wiki.visibility !== 'public') void withdrawPublicCopy(handle, wikiSlug, wiki.uri)
          const cacheable = stable && policyRecords && !policy?.archivedSlugs?.length && wiki.visibility === 'public'
          setPublicWikiCache(
            withoutArchived({
              handle,
              slug: wikiSlug,
              did: ownerDid,
              // IndexedDB opens asynchronously. Keep subsequent reactive edits
              // and revision pushes out of this public snapshot.
              wiki: cacheable ? { ...wiki } : wiki,
              sessionOnly: !policyRecords,
              noteRecords: filteredNotes,
              revisionRecords: cacheable ? loadedRevisions.slice() : revisions.value,
              notesWithContent: pendingNotes.map((note) => ({ ...note })),
              fetchedAt: Date.now(),
            }, policy?.archivedSlugs),
            cacheable ? { access: 'public', pdsUrl } : undefined,
          )
        }
      }

      checkForBlog(pendingNotes ?? notes.value)
      const [publicationData, documentData] = blog ?? (guestBlog ? await guestBlog : [[], []])
      if (!isCurrent()) return

      memberships.value = membershipRecords
      policyRecord.value = policy
      if (handle) ownerHandle.value = handle
      if (pendingNotes) partitionArchived(pendingNotes)
      pendingNotes = null
      pageGrants.value = grantRecords.filter(
        (item: LichenPageGrantRecord) => item.wikiRef === wiki.uri,
      )
      approvedMedia.value = approvedMediaRecords.filter(
        (item: LichenApprovedMediaRecord) => item.wikiRef === wiki.uri,
      )
      if (handle) {
        void profileRequest.then((data) => {
          if (isCurrent() && currentWiki.value?.uri === wiki.uri) profile.value = { ...data, handle }
        })
      } else {
        // DID-only imports need the profile's handle before loadWiki resolves.
        const data = await profileRequest
        if (!isCurrent()) return
        profile.value = data
        ownerHandle.value = data.handle ?? null
      }
      publications.value = publicationData
      blogPosts.value = documentData

      await resolveAccess(agent, wiki, viewerDid, isCurrent)
      if (!isCurrent()) return

      if (wiki.visibility === 'private' && access.value === 'none') {
        error.value = 'This wiki is private'
        notes.value = []
        return
      }

      activeWikiScope.value = scope
      if (!offline) lastSyncedAt.value = Date.now()
      forkChanges.value = []
      refreshForkInfo()
      void rehydrateForkInfo()
      startFirehose(ownerDid)
    }

    try {
      const cached =
        handle && wikiSlug ? getPublicWikiCache(handle, wikiSlug) : null
      const cacheHit =
        cached && cached.did === ownerDid && cached.wiki?.slug === wikiSlug ? cached : null

      if ((!isOnline() || !agent) && handle) {
        const offline = await tryOfflineCache(handle, wikiSlug, ownerDid)
        if (!isCurrent()) return
        if (!agent && (offline?.wiki?.visibility !== 'public' || offline.sessionOnly)) {
          error.value = 'Wiki is not available offline'
          return
        }
        if (offline) {
          applyCacheHit(offline, handle)
          if (offline.wiki) {
            await resolveAccess(agent, offline.wiki, viewerDid, isCurrent)
            if (!isCurrent()) return
            if (offline.wiki.visibility === 'private' && access.value === 'none') {
              error.value = 'This wiki is private'
              notes.value = []
              return
            }
            activeWikiScope.value = scope
            forkChanges.value = []
            refreshForkInfo()
            return
          }
        }
      }

      if (!agent) return

      // Stale-while-revalidate: a cached wiki paints instantly (online or not),
      // then the live fetch runs in the background and quietly updates.
      if (cacheHit && cacheHit.wiki) {
        applyCacheHit(cacheHit, handle)
        await resolveAccess(agent, cacheHit.wiki, viewerDid, isCurrent)
        if (!isCurrent()) return
        if (cacheHit.wiki.visibility === 'private' && access.value === 'none') {
          error.value = 'This wiki is private'
          notes.value = []
          return
        }
        activeWikiScope.value = scope
        forkChanges.value = []
        refreshForkInfo()
        loading.value = false
        if (isOnline()) {
          refreshRequest = fetchAndApply(agent).catch(() => {
            // The cached view stays on screen; a network failure is not worth
            // blanking it for.
          })
        }
        return
      }

      await fetchAndApply(agent)
    } catch (err) {
      if (!isCurrent()) return
      if (agent && handle) {
        const stale = await tryOfflineCache(handle, wikiSlug, ownerDid)
        if (!isCurrent()) return
        if (stale?.wiki) {
          applyCacheHit(stale, handle)
          await resolveAccess(agent, stale.wiki, viewerDid, isCurrent)
          if (!isCurrent()) return
          if (stale.wiki.visibility === 'private' && access.value === 'none') {
            error.value = 'This wiki is private'
            notes.value = []
          } else {
            error.value = null
            activeWikiScope.value = scope
            forkChanges.value = []
            refreshForkInfo()
          }
          return
        }
      }
      if (!sameWiki) clearWikiView()
      error.value = toUserFacingNetworkError(err)
    } finally {
      if (seq === loadSeq) loading.value = false
    }
  }

  async function createWiki(
    agent: Agent,
    name: string,
    language = 'en',
    visibility: LichenWikiRecord['visibility'] = 'public',
    description = '',
    homeContent?: string,
    preferredSlug?: string,
    starterPages: readonly Pick<LichenNoteWithContent, 'slug' | 'title' | 'content'>[] = [],
  ): Promise<LichenWikiRecord> {
    const existing = await listWikis(agent, agent.accountDid)
    const slug = uniqueSlug(
      preferredSlug?.trim() || name,
      existing.map((wiki) => wiki.slug),
    )
    if (!isValidSlug(slug)) throw new Error('Invalid wiki slug')

    let wiki: LichenWikiRecord | null = null
    let membershipUri: string | null = null
    const newNotes: string[] = []
    const newRevisions: string[] = []

    try {
      wiki = await writeWikiRecord(agent, slug, name, visibility, language, description || undefined)
      const membership = await writeMembershipRecord(agent, agent.accountDid, wiki.uri, 'admin')
      membershipUri = membership.uri
      const home = {
        slug: 'home', title: 'Home',
        content: homeContent?.trim() ? homeContent : defaultHomeContent(name),
      }
      for (const page of [home, ...starterPages]) {
        const note = await writeNoteRecord(agent, page.slug, page.title, wiki.uri)
        newNotes.push(note.uri)
        const message = page.slug === 'home' ? 'Initial revision' : 'Starter page'
        const revision = await writeRevisionRecord(agent, note.uri, '', page.content, null, message)
        newRevisions.push(revision.uri)
      }
      wikis.value.push(wiki)
      return wiki
    } catch (err) {
      if (wiki) {
        for (const uri of newRevisions) await deleteRevisionRecord(agent, uri).catch(() => {})
        for (const uri of newNotes) await deleteNoteRecord(agent, uri).catch(() => {})
        if (membershipUri) {
          await deleteMembershipRecord(agent, membershipUri).catch(() => {})
        }
        await deleteWikiRecord(agent, wiki).catch(() => {})
      }
      throw err
    }
  }

  async function createNote(
    agent: Agent, title: string, content = '', blobs?: Array<Record<string, unknown>>,
  ): Promise<LichenNoteWithContent> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    const slug = uniqueSlug(
      title,
      notes.value.map((note) => note.slug),
    )
    return createNoteWithSlug(agent, slug, title, content, 'Initial revision', blobs)
  }

  async function createNoteWithSlug(
    agent: Agent,
    slug: string,
    title: string,
    content = '',
    message = 'Initial revision',
    blobs?: Array<Record<string, unknown>>,
    options?: { createOnly: true },
  ): Promise<LichenNoteWithContent> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    assertCanEdit()
    const destination = currentWiki.value.uri
    const duplicate = 'This page already exists. Open it to make changes.'
    const normalized = normalizeArticleSlug(slug)
    if (!normalized || (!isValidSlug(normalized) && !normalized.includes(':'))) {
      throw new Error('Invalid article slug')
    }

    const existing = notes.value.find((note) => note.slug === normalized)
    if (existing) {
      if (options?.createOnly) throw new Error(duplicate)
      await saveNoteEdit(
        agent,
        existing,
        title.trim() || existing.title,
        content,
        message,
        existing.latestRevisionUri,
        existing.content,
        false,
        blobs,
      )
      return existing
    }

    // The in-memory check above is not enough on its own: two calls in the same
    // tick both pass it (nothing awaits between check and write), and a list
    // rehydrated from cache can omit a note that already exists in the repo.
    // Either way the result is a second record on the same slug, which strands
    // the first. Serialise per slug, then confirm against the repo.
    const pending = creatingBySlug.get(normalized)
    if (pending && options?.createOnly) throw new Error(duplicate)
    if (pending) return pending

    const create = (async () => {
      const repoDid = agent.assertDid
      const ownerDid = wikiRepoDid()
      const [ownerNotes, ownNotes] = await Promise.all([
        listNotes(repoDid === ownerDid ? agent : await getReadAgentForRepo(ownerDid), ownerDid),
        repoDid === ownerDid ? Promise.resolve([]) : listNotes(agent, repoDid),
      ])
      if (options?.createOnly && (currentWiki.value?.uri !== destination || currentViewerDid.value !== agent.accountDid)) {
        throw new Error('The active wiki changed. Reopen the original wiki and try again.')
      }
      const remote = [...ownerNotes, ...ownNotes]
      const alreadyThere = remote.find(
        (note) => note.slug === normalized && note.wikiRef === currentWiki.value?.uri,
      )
      if (alreadyThere) {
        if (options?.createOnly) throw new Error(duplicate)
        const known = notes.value.find((note) => note.uri === alreadyThere.uri)
        const target: LichenNoteWithContent =
          known ?? { ...alreadyThere, content: '', latestRevisionUri: null }
        if (!known) notes.value = [...notes.value, target]
        await saveNoteEdit(
          agent,
          target,
          title.trim() || target.title,
          content,
          message,
          target.latestRevisionUri,
          target.content,
          false,
          blobs,
        )
        return target
      }
      return writeNewNote(agent, normalized, title, content, message, blobs)
    })()

    creatingBySlug.set(normalized, create)
    try {
      return await create
    } finally {
      creatingBySlug.delete(normalized)
    }
  }

  /** In-flight creates keyed by slug, so concurrent calls share one write. */
  const creatingBySlug = new Map<string, Promise<LichenNoteWithContent>>()

  async function writeNewNote(
    agent: Agent,
    slug: string,
    title: string,
    content: string,
    message: string,
    blobs?: Array<Record<string, unknown>>,
  ): Promise<LichenNoteWithContent> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    const destination = currentWiki.value.uri
    const repoDid = agent.assertDid
    const note = await writeNoteRecord(
      agent,
      slug,
      title.trim() || slug,
      currentWiki.value.uri,
      undefined,
      repoDid,
    )
    const revision = await writeRevisionRecord(
      agent,
      note.uri,
      '',
      content,
      null,
      message,
      undefined,
      repoDid,
      // First revision is a full snapshot so the page always has authoritative text
      // even if later diffs fail to replay.
      true,
      blobs,
    )

    const withContent: LichenNoteWithContent = {
      ...note,
      content,
      latestRevisionUri: revision.uri,
    }
    if (currentWiki.value?.uri !== destination) return withContent
    // Replace the array so every computed/watcher depending on `notes` refreshes.
    notes.value = [...toRaw(notes.value), withContent]
    revisions.value = [...toRaw(revisions.value), revision]

    persistCurrentWikiContentCache()
    return withContent
  }

  function guardBlankEdit(content: string, oldContent: string) {
    if (!content.trim() && oldContent.trim()) {
      throw new Error(
        'This edit would blank the page. If you meant to delete it, use the page menu; old text can always be restored from history.',
      )
    }
  }

  async function saveNoteEdit(
    agent: Agent,
    note: LichenNoteWithContent,
    title: string,
    content: string,
    message?: string,
    parentRevision: string | null = note.latestRevisionUri,
    oldContent: string = note.content,
    forceSnapshot = false,
    blobs?: Array<Record<string, unknown>>,
    /**
     * Blank-page guard override. Writing empty text over real content is how
     * pages end up "Nothing written yet" with all history apparently gone —
     * the empty snapshots re-anchor replay to nothing. Merges and rewinds may
     * pass true when an empty state is the point.
     */
    allowBlank = false,
    /** Delete every prior revision after this save — purge-on-save. */
    purgeHistory = false,
    uploadKey?: string,
  ): Promise<void> {
    assertCanEdit()
    const seq = loadSeq
    const isCurrentWiki = () => currentWiki.value?.uri === note.wikiRef &&
      (!uploadKey || (seq === loadSeq && currentViewerDid.value === agent.accountDid))
    if (!isCurrentWiki()) throw new Error('This page belongs to another wiki.')
    if (!allowBlank) guardBlankEdit(content, oldContent)
    saving.value = true
    error.value = null
    try {
      const priorRevisions = revisions.value.filter((item) => item.noteRef === note.uri)
      const titleChange = title !== note.title ? title : undefined
      const snapshot = forceSnapshot || shouldSnapshot(priorRevisions.length)
      const revision = await writeRevisionRecord(
        agent,
        note.uri,
        oldContent,
        content,
        parentRevision,
        message,
        uploadKey,
        agent.assertDid,
        snapshot,
        blobs,
        snapshot ? title : titleChange,
        !!uploadKey,
      )

      // A relay echo and even its successor can arrive before the PUT response.
      const echoed = isCurrentWiki() ? toRaw(revisions.value).findIndex((item) => item.uri === revision.uri) : -1
      if (echoed !== -1) {
        revisions.value[echoed] = revision
        if (!purgeHistory && note.latestRevisionUri !== revision.uri && note.latestRevisionUri !== parentRevision) {
          persistCurrentWikiContentCache()
          return
        }
      }
      if (titleChange) note.title = titleChange

      note.content = content
      note.latestRevisionUri = revision.uri
      // Current text is authoritative after a successful write — drop a stale
      // incomplete-rebuild warning until the next full replay.
      clearNoteDamage(note)
      if (isCurrentWiki()) {
        if (echoed === -1) revisions.value.push(revision)
        persistCurrentWikiContentCache()
      }

      // Purge-on-save: the fresh revision above is the only history that
      // remains. Prior revision records are deleted from the PDS.
      if (purgeHistory) {
        const observedRevisions = isCurrentWiki() ? revisions.value : priorRevisions
        const stale = observedRevisions.filter(
          (item) => item.noteRef === note.uri && item.uri !== revision.uri && parseAtUri(item.uri)?.did === agent.assertDid,
        )
        await deleteNoteWithRevisionsPartial(
          agent,
          stale.map((item) => item.uri),
          agent.assertDid,
        )
        if (isCurrentWiki()) {
          const removed = new Set(stale.map((item) => item.uri))
          revisions.value = revisions.value.filter((item) => !removed.has(item.uri))
        }
      }
    } catch (err) {
      if (isCurrentWiki()) error.value = toUserFacingNetworkError(err)
      throw err
    } finally {
      saving.value = false
    }
  }

  /**
   * Treat the text on screen as complete: write a snapshot revision so future
   * replays re-anchor here, and clear the incomplete-rebuild banner.
   */
  async function acceptCurrentNoteContent(
    agent: Agent,
    note: LichenNoteWithContent,
    handle?: string,
    wikiSlug?: string,
  ): Promise<'saved' | 'queued'> {
    assertCanEdit()
    const message = 'Kept current page text'
    if (!isOnline()) {
      enqueue({
        handle: handle ?? ownerHandle.value ?? '',
        wikiSlug: wikiSlug ?? currentWiki.value?.slug ?? '',
        noteSlug: note.slug,
        noteUri: note.uri,
        title: note.title,
        content: note.content,
        message,
        latestRevisionUri: note.latestRevisionUri,
      })
      clearNoteDamage(note)
      persistCurrentWikiContentCache()
      return 'queued'
    }

    await saveNoteEdit(
      agent,
      note,
      note.title,
      note.content,
      message,
      note.latestRevisionUri,
      note.content,
      true,
    )
    return 'saved'
  }

  /**
   * Delete a note and the revisions holding its text. Record listing pages
   * through to the end, so `revisions` holds every revision in the repo and
   * filtering locally catches all of them.
   */
  /**
   * Move a branch record onto the current slug format, in place.
   *
   * Branches are addressed by slug but reviewed from their parent, and nothing
   * links to them by wikilink, so unlike an article rename there is nothing to
   * rewrite and no redirect worth leaving behind — the record keeps its URI and
   * its whole revision history.
   */
  async function migrateBranchSlug(
    agent: Agent,
    note: LichenNoteWithContent,
  ): Promise<string> {
    assertCanEdit()
    const target = migratedBranchSlug(note.slug)
    if (!target) throw new Error('This branch slug is already in the current format')
    if (notes.value.some((item) => item.slug === target)) {
      throw new Error(`Another record already uses "${target}"`)
    }

    await updateNoteSlug(agent, note, target)
    note.slug = target
    return target
  }

  /** Revisions a merge would carry over: every branch revision after the fork copy. */
  function countMergeableRevisions(branchNote: LichenNoteWithContent): number {
    return Math.max(0, replayRevisions(branchNote.uri, revisions.value).length - 1)
  }

  const MERGE_MESSAGE_MAX = 1024

  function mergeRevisionMessage(
    revision: LichenRevisionRecord,
    branchSlug: string,
  ): string {
    const branchName = branchNameFromSlug(branchSlug) ?? branchSlug
    const suffix = ` (branch ${branchName}, ${revision.createdAt.slice(0, 10)})`
    const base = revision.message?.trim() || 'Edit on branch'
    const room = MERGE_MESSAGE_MAX - suffix.length
    return `${base.length > room ? `${base.slice(0, room - 1)}…` : base}${suffix}`
  }

  /**
   * Merge a branch into its parent, replaying the branch's edits as individual
   * revisions on the parent, then deleting the branch.
   *
   * The branch's revision records cannot be copied across verbatim. Their diffs
   * chain off the branch's own history, and orderRevisions sorts a note's
   * revisions by createdAt while buildNoteContents skips any whose
   * parentRevision is not the running head — so records carrying the branch's
   * original timestamps would sort in among the parent's own and break the
   * chain, silently reconstructing the wrong content. Each branch content state
   * is therefore re-diffed against its predecessor and written fresh: a rebase,
   * not a graft. The original date survives in the revision message.
   *
   * The first replayed step is diffed against the parent's current content, so
   * it absorbs any drift since the branch was taken — the same overwrite the
   * old squash merge performed, just no longer hidden in a single revision.
   */
  async function mergeBranchIntoParent(
    agent: Agent,
    branchNote: LichenNoteWithContent,
    parentNote: LichenNoteWithContent,
  ): Promise<number> {
    assertCanEdit()

    // The first state is the fork copy of the parent, not an edit made on the
    // branch; replaying it would write a revision reverting the parent to the
    // content it had when the branch was taken.
    const states = replayRevisions(branchNote.uri, revisions.value).slice(1)

    // A merge that failed part-way leaves the parent sitting on one of these
    // states with the branch still in place. Resuming after the last state the
    // parent already matches makes a retry pick up where it stopped, instead of
    // walking it back through steps it has taken.
    const done = states.map((state) => state.content).lastIndexOf(parentNote.content)

    let imported = 0
    for (const state of states.slice(done + 1)) {
      if (state.content === parentNote.content) continue
      await saveNoteEdit(
        agent,
        parentNote,
        parentNote.title,
        state.content,
        mergeRevisionMessage(state.revision, branchNote.slug),
        undefined,
        undefined,
        false,
        undefined,
        // A branch state can legitimately be empty (content was removed on
        // the branch); the blank-page guard is for accidental wipes.
        true,
      )
      imported += 1
    }

    // Replay is best-effort: an unreadable branch revision is dropped rather
    // than guessed at, so square up against the branch's final content to
    // guarantee the merge lands exactly what the branch holds.
    if (parentNote.content !== branchNote.content) {
      await saveNoteEdit(
        agent,
        parentNote,
        parentNote.title,
        branchNote.content,
        `Merged from branch ${branchNote.slug}`,
        undefined,
        undefined,
        false,
        undefined,
        true,
      )
      imported += 1
    }

    await removeNote(agent, branchNote)
    return imported
  }

  async function removeNote(agent: Agent, note: LichenNoteWithContent): Promise<void> {
    assertCanEdit()
    if (currentWiki.value?.uri !== note.wikiRef) throw new Error('This page belongs to another wiki.')
    const handle = ownerHandle.value
    const wiki = currentWiki.value
    await deleteNoteWithRevisions(agent, note.uri, wikiRepoDid())
    if (handle) void removeStoredNotes(handle, wiki.slug, wiki.uri, (item) => item.uri === note.uri)
    if (currentWiki.value?.uri !== note.wikiRef) return
    notes.value = notes.value.filter((item) => item.uri !== note.uri)
    revisions.value = revisions.value.filter((item) => item.noteRef !== note.uri)
    persistCurrentWikiContentCache()
  }

  /**
   * Merge duplicate notes that share one slug: the survivor keeps its text and
   * absorbs the others' content (each appended after a separator), and the
   * remaining records are deleted with their revisions. Wikilinks need no
   * rewriting — duplicates share the same slug, so links already point at the
   * survivor's address.
   */
  async function mergeDuplicateNotes(
    agent: Agent,
    survivor: LichenNoteWithContent,
    others: LichenNoteWithContent[],
  ): Promise<{ deleted: number; appendedNotes: number }> {
    assertCanEdit()
    if (!others.length) throw new Error('No duplicate notes to merge')
    if (others.some((other) => other.slug !== survivor.slug)) {
      throw new Error('Duplicates must share the same slug')
    }

    let merged = survivor.content
    let appendedNotes = 0
    for (const other of others) {
      if (!other.content.trim()) continue
      merged += (merged.trim() ? '\n\n---\n\n' : '') + other.content
      appendedNotes += 1
    }
    if (merged !== survivor.content) {
      await saveNoteEdit(agent, survivor, survivor.title, merged, 'Merged duplicate pages')
    }
    for (const other of others) {
      await removeNote(agent, other)
    }
    return { deleted: others.length, appendedNotes }
  }

  function patchWikiInList(wiki: LichenWikiRecord): void {
    const index = wikis.value.findIndex((item) => item.uri === wiki.uri)
    if (index >= 0) {
      wikis.value[index] = wiki
    } else {
      wikis.value.push(wiki)
    }
    if (currentWiki.value?.uri === wiki.uri) {
      currentWiki.value = wiki
    }
  }

  function clearLoadedWikiState(wikiUri: string, slug: string): void {
    const handle = ownerHandle.value
    if (handle) clearPublicWikiCache(handle, slug)
    if (forkInfo.value?.forkWikiUri === wikiUri) {
      removeFork(wikiUri)
    }
    if (currentWiki.value?.uri === wikiUri) {
      stopFirehose()
      currentWiki.value = null
      notes.value = []
      revisions.value = []
      access.value = 'none'
      activeWikiScope.value = null
      forkInfo.value = null
      forkChanges.value = []
      cachedFrom.value = null
    }
    memberships.value = memberships.value.filter((item) => item.wikiRef !== wikiUri)
    pageGrants.value = pageGrants.value.filter((item) => item.wikiRef !== wikiUri)
    approvedMedia.value = approvedMedia.value.filter((item) => item.wikiRef !== wikiUri)
    if (policyRecord.value?.wikiRef === wikiUri) policyRecord.value = null
  }

  /** Soft-delete: hide the wiki for 30 days so it can be restored. */
  async function trashWiki(agent: Agent, selected: LichenWikiRecord): Promise<void> {
    if (selected.ownerDid !== agent.accountDid) {
      throw new Error('Only the wiki owner can delete it')
    }
    const wiki = await getWikiBySlug(agent, selected.ownerDid, selected.slug)
    if (!wiki || wiki.uri !== selected.uri || wiki.name !== selected.name) {
      throw new Error('The wiki changed. Reload the Dashboard before moving it to Trash.')
    }
    if (isWikiTrashed(wiki)) {
      throw new Error('This wiki is already in the trash')
    }
    if (wiki.redirectSlug) {
      throw new Error('This wiki slug is a redirect and cannot be trashed')
    }

    const trashed: LichenWikiRecord = {
      ...wiki,
      deletedAt: new Date().toISOString(),
      deletedFromVisibility: wiki.visibility,
      visibility: 'private',
    }
    await updateWikiRecord(agent, trashed, wiki.cid)
    patchWikiInList(trashed)
    clearLoadedWikiState(wiki.uri, wiki.slug)
  }

  /**
   * Change the wiki URL slug. Creates a new wiki record, rewrites notes/memberships,
   * and leaves the old slug as a redirect stub.
   */
  async function renameCurrentWikiSlug(
    agent: Agent,
    nextSlugRaw: string,
  ): Promise<LichenWikiRecord> {
    const wiki = currentWiki.value
    if (!wiki) throw new Error('No wiki selected')
    if (wiki.ownerDid !== agent.accountDid) {
      throw new Error('Only the wiki owner can change the wiki URL')
    }
    if (isWikiTrashed(wiki) || wiki.redirectSlug) {
      throw new Error('Cannot change the URL of a trashed or redirect wiki')
    }

    const nextSlug = nextSlugRaw.trim().toLowerCase()
    if (!isValidSlug(nextSlug)) {
      throw new Error('URL must use lowercase letters, numbers, and hyphens')
    }
    if (nextSlug === wiki.slug) {
      throw new Error('That is already this wiki’s URL')
    }

    if (wikis.value.some((item) => item.slug === nextSlug)) {
      throw new Error('That URL is already in use')
    }
    const remote = await getWikiBySlug(agent, wiki.ownerDid, nextSlug)
    if (remote) {
      throw new Error('That URL is already in use')
    }

    const oldUri = wiki.uri
    const oldSlug = wiki.slug
    const created = await putWikiAtSlug(agent, nextSlug, wiki)

    await mapWithConcurrency(notes.value, 6, async (note) => {
      await updateNoteWikiRef(agent, note, created.uri)
      note.wikiRef = created.uri
    })

    const wikiMemberships = memberships.value.filter((item) => item.wikiRef === oldUri)
    await mapWithConcurrency(wikiMemberships, 6, async (membership) => {
      const parsed = parseAtUri(membership.uri)
      if (!parsed) return
      const updated = await writeMembershipRecord(
        agent,
        membership.memberDid,
        created.uri,
        membership.role,
        parsed.rkey,
        wiki.ownerDid,
      )
      memberships.value = memberships.value.map((item) =>
        item.uri === membership.uri ? updated : item,
      )
    })

    // Policy, page grants and approved media follow the wiki like memberships do;
    // otherwise the renamed wiki falls back to the default (looser) policy and
    // loses its per-article grants and approved photos.
    const wikiPolicies = (await listPolicies(agent, wiki.ownerDid)).filter(
      (item) => item.wikiRef === oldUri,
    )
    await mapWithConcurrency(wikiPolicies, 6, async (policy) => {
      const parsed = parseAtUri(policy.uri)
      if (!parsed) return
      const updated = await writePolicyRecord(
        agent,
        created.uri,
        {
          editAccess: policy.editAccess,
          suggestionsEnabled: policy.suggestionsEnabled,
          imageMode: policy.imageMode,
          imageSubmissions: policy.imageSubmissions,
        },
        parsed.rkey,
        wiki.ownerDid,
      )
      if (policyRecord.value?.uri === policy.uri) policyRecord.value = updated
    })

    const wikiGrants = (await listPageGrants(agent, wiki.ownerDid)).filter(
      (item) => item.wikiRef === oldUri,
    )
    await mapWithConcurrency(wikiGrants, 6, async (grant) => {
      const parsed = parseAtUri(grant.uri)
      if (!parsed) return
      const updated = await writePageGrantRecord(
        agent,
        created.uri,
        grant.noteSlug,
        grant.memberDid,
        grant.role,
        parsed.rkey,
        wiki.ownerDid,
      )
      pageGrants.value = pageGrants.value.map((item) => (item.uri === grant.uri ? updated : item))
    })

    const wikiMedia = (await listApprovedMedia(agent, wiki.ownerDid)).filter(
      (item) => item.wikiRef === oldUri,
    )
    await mapWithConcurrency(wikiMedia, 6, async (media) => {
      const parsed = parseAtUri(media.uri)
      if (!parsed) return
      const updated = await writeApprovedMediaRecord(
        agent,
        created.uri,
        media.imageCid,
        {
          blob: media.blob,
          mimeType: media.mimeType,
          alt: media.alt,
          addedBy: media.addedBy,
          source: media.source,
        },
        parsed.rkey,
        wiki.ownerDid,
      )
      approvedMedia.value = approvedMedia.value.map((item) =>
        item.uri === media.uri ? updated : item,
      )
    })

    const stub: LichenWikiRecord = {
      uri: oldUri,
      cid: wiki.cid,
      slug: oldSlug,
      ownerDid: wiki.ownerDid,
      name: wiki.name,
      visibility: 'private',
      language: wiki.language,
      createdAt: wiki.createdAt,
      description: `Moved to /${nextSlug}`,
      redirectSlug: nextSlug,
    }
    await updateWikiRecord(agent, stub)

    const handle = ownerHandle.value
    if (handle) {
      clearPublicWikiCache(handle, oldSlug)
    }

    remapWikiWatchRefs(oldUri, {
      wikiUri: created.uri,
      wikiSlug: nextSlug,
      wikiName: created.name,
    })
    remapForkWikiRefs(oldUri, { wikiUri: created.uri, slug: nextSlug })

    try {
      const existing = await findBookmarkForWiki(agent, agent.accountDid, oldUri)
      if (existing) {
        await deleteBookmark(agent, existing.uri)
        await writeBookmark(agent, created.uri)
      }
    } catch {
      // Bookmark rewrite is best-effort
    }

    wikis.value = wikis.value.map((item) => {
      if (item.uri === oldUri) return stub
      return item
    })
    if (!wikis.value.some((item) => item.uri === created.uri)) {
      wikis.value.push(created)
    } else {
      patchWikiInList(created)
    }

    currentWiki.value = created
    if (handle) {
      activeWikiScope.value = `${handle}/${nextSlug}`
    }
    refreshForkInfo()

    return created
  }

  async function restoreWiki(agent: Agent, wiki: LichenWikiRecord): Promise<void> {
    if (wiki.ownerDid !== agent.accountDid) {
      throw new Error('Only the wiki owner can restore it')
    }
    if (!isWikiTrashed(wiki)) return
    if (isWikiTrashExpired(wiki)) {
      throw new Error('This wiki can no longer be restored')
    }

    const restored: LichenWikiRecord = {
      ...wiki,
      visibility: wiki.deletedFromVisibility ?? wiki.visibility,
      deletedAt: undefined,
      deletedFromVisibility: undefined,
    }
    await updateWikiRecord(agent, restored)
    patchWikiInList(restored)
  }

  async function hardDeleteWikiRecords(agent: Agent, wiki: LichenWikiRecord): Promise<void> {
    // Only `.uri` is read here, so the bare record type is enough — and it is
    // what the listNotes refresh below assigns.
    let wikiNotes: LichenNoteRecord[] = notes.value.filter((note) => note.wikiRef === wiki.uri)
    let wikiRevisions = revisions.value.filter((item) =>
      wikiNotes.some((note) => note.uri === item.noteRef),
    )
    let wikiMemberships = memberships.value.filter((item) => item.wikiRef === wiki.uri)

    if (currentWiki.value?.uri !== wiki.uri) {
      const [allNotes, allRevisions, allMemberships] = await Promise.all([
        listNotes(agent, wiki.ownerDid),
        listRevisions(agent, wiki.ownerDid),
        listMemberships(agent, wiki.ownerDid),
      ])
      wikiNotes = allNotes.filter((note) => note.wikiRef === wiki.uri)
      const noteUris = new Set(wikiNotes.map((note) => note.uri))
      wikiRevisions = allRevisions.filter((item) => noteUris.has(item.noteRef))
      wikiMemberships = allMemberships.filter((item) => item.wikiRef === wiki.uri)
    }

    await mapWithConcurrency(wikiRevisions, 6, async (revision) => {
      await deleteRevisionRecord(agent, revision.uri)
    })
    await mapWithConcurrency(wikiNotes, 6, async (note) => {
      await deleteNoteRecord(agent, note.uri)
    })
    await mapWithConcurrency(wikiMemberships, 6, async (membership) => {
      await deleteMembershipRecord(agent, membership.uri)
    })

    // Policy, page grants and approved media point at the wiki by at-uri, and
    // the at-uri is slug-derived — left behind, they would silently apply again
    // to a new wiki created later under the same slug. Always read them from
    // the repo: in-memory state only covers the currently loaded wiki.
    const [allPolicies, allGrants, allMedia] = await Promise.all([
      listPolicies(agent, wiki.ownerDid),
      listPageGrants(agent, wiki.ownerDid),
      listApprovedMedia(agent, wiki.ownerDid),
    ])
    await mapWithConcurrency(
      allPolicies.filter((item) => item.wikiRef === wiki.uri),
      6,
      async (policy) => deletePolicyRecord(agent, policy.uri),
    )
    await mapWithConcurrency(
      allGrants.filter((item) => item.wikiRef === wiki.uri),
      6,
      async (grant) => deletePageGrantRecord(agent, grant.uri),
    )
    await mapWithConcurrency(
      allMedia.filter((item) => item.wikiRef === wiki.uri),
      6,
      async (media) => deleteApprovedMediaRecord(agent, media.uri),
    )
    await deleteWikiRecord(agent, wiki)
  }

  /** Permanently delete a wiki (notes, revisions, memberships, record). */
  async function purgeWiki(agent: Agent, wiki: LichenWikiRecord): Promise<void> {
    if (wiki.ownerDid !== agent.accountDid) {
      throw new Error('Only the wiki owner can permanently delete it')
    }
    await hardDeleteWikiRecords(agent, wiki)
    wikis.value = wikis.value.filter((item) => item.uri !== wiki.uri)
    clearLoadedWikiState(wiki.uri, wiki.slug)
  }

  /** Hard-delete trashed wikis past the restore window. Safe to call on dashboard load. */
  async function purgeExpiredTrashedWikis(agent: Agent): Promise<void> {
    const expired = wikis.value.filter((wiki) => isWikiTrashExpired(wiki))
    for (const wiki of expired) {
      try {
        await purgeWiki(agent, wiki)
      } catch {
        // Keep trying others; owner can retry later
      }
    }
  }

  async function setWikiTheme(
    agent: Agent,
    theme: LichenWikiRecord['theme'] | WikiThemeFields,
  ): Promise<void> {
    const target = currentWiki.value
    if (!target) return
    const fields: WikiThemeFields =
      theme === undefined || typeof theme === 'string' ? { theme } : theme
    await updateWikiTheme(agent, target, fields)
    const wiki = currentWiki.value
    if (wiki?.uri !== target.uri) return
    if ('theme' in fields) wiki.theme = fields.theme
    if ('accentColor' in fields) wiki.accentColor = fields.accentColor
    if ('bgColor' in fields) wiki.bgColor = fields.bgColor
    if ('cardColor' in fields) wiki.cardColor = fields.cardColor
    if ('sidebarColor' in fields) wiki.sidebarColor = fields.sidebarColor
    if ('headerColor' in fields) wiki.headerColor = fields.headerColor
    if ('fontFamily' in fields) wiki.fontFamily = fields.fontFamily
    if ('layoutWidth' in fields) wiki.layoutWidth = fields.layoutWidth
  }

  async function setWikiHeaderLinks(
    agent: Agent,
    headerLinks: LichenWikiRecord['headerLinks'],
  ): Promise<void> {
    const target = currentWiki.value
    if (!target) throw new Error('No wiki selected')
    const links = headerLinks ?? []
    await updateWikiHeaderLinks(agent, target, links)
    if (currentWiki.value !== target) return
    target.headerLinks = links.length ? links : undefined

    const handle = ownerHandle.value
    if (handle) {
      const cached = getPublicWikiCache(handle, target.slug, Number.POSITIVE_INFINITY)
      if (cached?.wiki) {
        setPublicWikiCache({
          ...cached,
          wiki: { ...cached.wiki, headerLinks: target.headerLinks },
          fetchedAt: Date.now(),
        })
      } else {
        clearPublicWikiCache(handle, target.slug)
      }
    }
  }

  async function setWikiNavbarLinks(
    agent: Agent,
    navbarLinks: LichenWikiRecord['navbarLinks'],
  ): Promise<void> {
    const target = currentWiki.value
    if (!target) throw new Error('No wiki selected')
    const links = navbarLinks ?? []
    await updateWikiNavbarLinks(agent, target, links)
    if (currentWiki.value !== target) return
    target.navbarLinks = links.length ? links : undefined

    const handle = ownerHandle.value
    if (handle) {
      const cached = getPublicWikiCache(handle, target.slug, Number.POSITIVE_INFINITY)
      if (cached?.wiki) {
        setPublicWikiCache({
          ...cached,
          wiki: { ...cached.wiki, navbarLinks: target.navbarLinks },
          fetchedAt: Date.now(),
        })
      } else {
        clearPublicWikiCache(handle, target.slug)
      }
    }
  }

  async function setWikiSidebarOrder(agent: Agent, sidebarOrder: string[]): Promise<void> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    const order = sidebarOrder.filter((slug) => slug.trim()).map((slug) => slug.trim())
    await updateWikiSidebarOrder(agent, currentWiki.value, order)
    // Keep empty arrays — they mean "customized, show nothing".
    currentWiki.value.sidebarOrder = order

    const handle = ownerHandle.value
    if (handle) {
      const cached = getPublicWikiCache(handle, currentWiki.value.slug, Number.POSITIVE_INFINITY)
      if (cached?.wiki) {
        setPublicWikiCache({
          ...cached,
          wiki: { ...cached.wiki, sidebarOrder: currentWiki.value.sidebarOrder },
          fetchedAt: Date.now(),
        })
      } else {
        clearPublicWikiCache(handle, currentWiki.value.slug)
      }
    }
  }

  async function setNoteSubheaderLinks(
    agent: Agent,
    note: LichenNoteWithContent,
    subheaderLinks: LichenNoteRecord['subheaderLinks'],
  ): Promise<void> {
    assertCanEdit()
    if (!currentWiki.value) throw new Error('No wiki selected')
    const links = subheaderLinks ?? []
    await updateNoteSubheaderLinks(agent, note, links)
    note.subheaderLinks = links.length ? links : undefined

    persistCurrentWikiContentCache()
  }

  /** Set or clear a note's sidebar label. Empty string clears back to `title`. */
  async function setNoteNavTitle(
    agent: Agent,
    note: LichenNoteWithContent,
    navTitle: string,
  ): Promise<void> {
    assertCanEdit()
    if (!currentWiki.value) throw new Error('No wiki selected')
    const trimmed = navTitle.trim() || undefined
    await updateNoteNavTitle(agent, note, trimmed)
    note.navTitle = trimmed

    persistCurrentWikiContentCache()
  }

  async function setWikiHeaderImage(
    agent: Agent,
    headerImage: LichenWikiRecord['headerImage'] | undefined,
  ): Promise<void> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    await updateWikiHeaderImage(agent, currentWiki.value, headerImage)
    currentWiki.value.headerImage = headerImage

    const handle = ownerHandle.value
    if (handle) {
      const cached = getPublicWikiCache(handle, currentWiki.value.slug, Number.POSITIVE_INFINITY)
      if (cached?.wiki) {
        setPublicWikiCache({
          ...cached,
          wiki: { ...cached.wiki, headerImage: currentWiki.value.headerImage },
          fetchedAt: Date.now(),
        })
      } else {
        clearPublicWikiCache(handle, currentWiki.value.slug)
      }
    }
  }

  async function setWikiVisibility(
    agent: Agent,
    visibility: LichenWikiRecord['visibility'],
  ): Promise<void> {
    const wiki = currentWiki.value
    if (!wiki) return
    const handle = ownerHandle.value
    await updateWikiVisibility(agent, wiki, visibility)
    wiki.visibility = visibility
    if (handle) {
      const cached = getPublicWikiCache(handle, wiki.slug, Infinity)
      if (cached?.wiki?.uri === wiki.uri) {
        setPublicWikiCache({ ...cached, wiki: { ...cached.wiki, visibility }, fetchedAt: Date.now() })
      }
      if (visibility !== 'public') await withdrawPublicCopy(handle, wiki.slug, wiki.uri)
    }
    if (currentWiki.value === wiki) await resolveAccess(agent, wiki, agent.accountDid)
  }

  async function setWikiName(
    agent: Agent,
    wiki: LichenWikiRecord,
    name: string,
  ): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Wiki name is required')
    if (trimmed.length > 256) throw new Error('Wiki name is too long')
    if (trimmed === wiki.name) return

    await updateWikiName(agent, wiki, trimmed)

    const index = wikis.value.findIndex((item) => item.uri === wiki.uri)
    if (index >= 0) {
      wikis.value[index] = { ...wikis.value[index]!, name: trimmed }
    }
    if (currentWiki.value?.uri === wiki.uri) {
      currentWiki.value = { ...currentWiki.value, name: trimmed }
    }

    const handle = ownerHandle.value
    if (handle) {
      const cached = getPublicWikiCache(handle, wiki.slug, Number.POSITIVE_INFINITY)
      if (cached?.wiki) {
        setPublicWikiCache({
          ...cached,
          wiki: { ...cached.wiki, name: trimmed },
          fetchedAt: Date.now(),
        })
      }
    }
  }

  async function addMember(
    agent: Agent,
    memberDid: string,
    role: MemberRole,
  ): Promise<void> {
    if (!currentWiki.value) return
    const trimmed = memberDid.trim()
    const exists = memberships.value.some(
      (item) => item.wikiRef === currentWiki.value!.uri && item.memberDid === trimmed,
    )
    if (exists) {
      throw new Error('This member already has access to the wiki')
    }
    const membership = await writeMembershipRecord(
      agent,
      trimmed,
      currentWiki.value.uri,
      role,
      undefined,
      currentWiki.value.ownerDid,
    )
    memberships.value.push(membership)
  }

  async function updateMemberRole(
    agent: Agent,
    membershipUri: string,
    role: MemberRole,
  ): Promise<void> {
    const existing = memberships.value.find((item) => item.uri === membershipUri)
    if (!existing || !currentWiki.value) return
    const updated = await updateMembershipRole(agent, existing, role)
    memberships.value = memberships.value.map((item) =>
      item.uri === membershipUri ? updated : item,
    )
  }

  async function removeMember(agent: Agent, membershipUri: string): Promise<void> {
    await deleteMembershipRecord(agent, membershipUri)
    memberships.value = memberships.value.filter((item) => item.uri !== membershipUri)
  }

  // ---------------------------------------------------------------------
  // Collaboration policy, page grants, approved media, suggestions
  // ---------------------------------------------------------------------

  /** Create or update the wiki's collaboration policy record. */
  async function setWikiPolicy(agent: Agent, fields: PolicyFields): Promise<void> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    const existing = policyRecord.value?.wikiRef === currentWiki.value.uri
      ? policyRecord.value
      : null
    const saved = existing
      ? await updatePolicyRecord(agent, existing, fields)
      : await writePolicyRecord(agent, currentWiki.value.uri, fields)
    policyRecord.value = saved
    await resolveAccess(agent, currentWiki.value, currentViewerDid.value)
  }

  /**
   * Permanently purge a page's edit history: every revision record is deleted
   * from the PDS and replaced with a single fresh revision holding only the
   * current text. The changelog is gone — diffs that contained removed text
   * no longer exist anywhere in the repo. Owner-only; irreversible.
   */
  async function purgeNoteHistory(agent: Agent, note: LichenNoteWithContent): Promise<void> {
    const wiki = currentWiki.value
    if (!wiki) throw new Error('No wiki selected')
    if (wiki.ownerDid !== agent.accountDid) {
      throw new Error('Only the wiki owner can purge history')
    }
    const originalHead = note.latestRevisionUri
    const originalContent = note.content
    const revisionUris = revisions.value
      .filter((item) => item.noteRef === note.uri)
      .map((item) => item.uri)
    // Delete every existing revision first — if any delete fails, stop before
    // writing the replacement so the note never loses its real history chain.
    await deleteNoteWithRevisionsPartial(agent, revisionUris, wiki.ownerDid)
    const replacement = await writeRevisionRecord(
      agent,
      note.uri,
      '',
      note.content,
      null,
      'History purged — current text only',
      undefined,
      wiki.ownerDid,
      true, // full snapshot; this is the only revision that exists now
    )
    const fresh = await listRevisions(agent, wiki.ownerDid)
    if (currentWiki.value !== wiki) return

    // A repository read may lag the write. Keep the confirmed snapshot and
    // any concurrent edits, updating only the page whose history changed.
    const removed = new Set(revisionUris)
    const history = new Map([[replacement.uri, replacement]])
    for (const revision of [...fresh, ...revisions.value]) {
      if (revision.noteRef === note.uri && !removed.has(revision.uri)) history.set(revision.uri, revision)
    }
    const updated = [...history.values()]
    revisions.value = [...revisions.value.filter((item) => item.noteRef !== note.uri), ...updated]
    const target = notes.value.find((item) => item.uri === note.uri)
    if (target && target.latestRevisionUri === originalHead && target.content === originalContent) {
      clearNoteDamage(target)
      const [replayed] = attachContentToNotes([target], buildNoteContents(updated))
      Object.assign(target, replayed)
    }
  }

  /**
   * Count where a piece of text appears in a page's saved history (diffs,
   * snapshots, messages, and the current text). Read-only — powers the
   * redaction preview on the History page.
   */
  function findTextInHistory(noteUri: string, searchText: string): {
    revisionsAffected: number
    occurrencesInCurrent: number
  } {
    const noteRevisions = revisions.value.filter((item) => item.noteRef === noteUri)
    if (!searchText.trim()) return { revisionsAffected: 0, occurrencesInCurrent: 0 }
    const plan = planTextRedaction(noteRevisions, searchText, '')
    const current = notes.value.find((item) => item.uri === noteUri)
    const occurrencesInCurrent = current
      ? current.content.split(searchText).length - 1
      : 0
    return { revisionsAffected: plan.revisionsAffected, occurrencesInCurrent }
  }

  /**
   * Erase a piece of text from a page's entire saved history. Every revision
   * record that carries the text (diff, snapshot, or edit message) is
   * rewritten in place at its own rkey and timestamp with the text replaced —
   * the changelog survives, but the text was never there. If the text is in
   * the current page too, it is removed there as part of the rewrite.
   */
  async function redactTextFromHistory(
    agent: Agent,
    note: LichenNoteWithContent,
    searchText: string,
    replaceText: string,
  ): Promise<number> {
    const wiki = currentWiki.value
    if (!wiki) throw new Error('No wiki selected')
    if (wiki.ownerDid !== agent.accountDid) {
      throw new Error('Only the wiki owner can erase text from history')
    }
    if (!searchText.trim()) throw new Error('Enter the exact text to erase')

    const noteRevisions = revisions.value.filter((item) => item.noteRef === note.uri)
    const plan = planTextRedaction(noteRevisions, searchText, replaceText)
    let written = 0
    for (const item of plan.changedItems) {
      const parsed = parseAtUri(item.uri)
      if (!parsed) continue
      await agent.com.atproto.repo.putRecord({
        repo: wiki.ownerDid,
        collection: 'wiki.lichen.noteRevision',
        rkey: parsed.rkey,
        record: item.record,
      })
      written += 1
    }

    // Rebuild local state from the redacted chain.
    revisions.value = revisions.value.map((item) => {
      const planned = plan.items.find((p) => p.uri === item.uri)
      if (!planned || !planned.changed) return item
      const record = planned.record
      return {
        ...item,
        diff: String(record.diff ?? ''),
        message: record.message as string | undefined,
        snapshot: record.snapshot as string | undefined,
      }
    })
    const contents = buildNoteContents(revisions.value)
    notes.value = attachContentToNotes(
      notes.value.map(({ content: _c, latestRevisionUri: _l, ...record }) => record),
      contents,
    )
    return written
  }

  /**
   * Hide (or restore) a Bluesky post on this wiki's forum — the owner/mod
   * moderation action. The post itself stays in its author's repo; the wiki's
   * policy record carries the hidden list every visitor reads.
   */
  async function setForumPostHidden(
    agent: Agent,
    postUri: string,
    hidden: boolean,
  ): Promise<void> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    const existing = resolveWikiPolicy(policyRecord.value)
    const set = new Set(existing.forumHiddenPosts)
    if (hidden) set.add(postUri)
    else set.delete(postUri)
    await setWikiPolicy(agent, {
      editAccess: existing.editAccess,
      suggestionsEnabled: existing.suggestionsEnabled,
      imageMode: existing.imageMode,
      imageSubmissions: existing.imageSubmissions,
      forumEnabled: existing.forumEnabled,
      forumThreads: existing.forumThreads,
      forumMods: existing.forumMods,
      forumHiddenPosts: [...set],
    })
  }

  async function deleteNoteWithRevisionsPartial(
    agent: Agent,
    revisionUris: string[],
    repoDid: string,
  ): Promise<void> {
    const writes = []
    for (const uri of revisionUris) {
      const parsed = parseAtUri(uri)
      if (parsed) {
        writes.push({
          $type: 'com.atproto.repo.applyWrites#delete' as const,
          collection: 'wiki.lichen.noteRevision',
          rkey: parsed.rkey,
        })
      }
    }
    for (let i = 0; i < writes.length; i += 200) {
      await agent.com.atproto.repo.applyWrites({ repo: repoDid, writes: writes.slice(i, i + 200) })
    }
  }

  async function addPageGrant(
    agent: Agent,
    noteSlug: string,
    memberDid: string,
    role: PageGrantRole,
  ): Promise<void> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    const trimmed = memberDid.trim()
    const duplicate = pageGrants.value.some(
      (item) =>
        item.wikiRef === currentWiki.value!.uri &&
        item.noteSlug === noteSlug &&
        item.memberDid === trimmed,
    )
    if (duplicate) {
      throw new Error('This member already has a grant on that article')
    }
    const grant = await writePageGrantRecord(
      agent,
      currentWiki.value.uri,
      noteSlug,
      trimmed,
      role,
      undefined,
      currentWiki.value.ownerDid,
    )
    pageGrants.value = [...pageGrants.value, grant]
  }

  async function removePageGrant(agent: Agent, grantUri: string): Promise<void> {
    await deletePageGrantRecord(agent, grantUri)
    pageGrants.value = pageGrants.value.filter((item) => item.uri !== grantUri)
  }

  async function addApprovedMedia(
    agent: Agent,
    imageCid: string,
    options: {
      blob?: unknown
      mimeType?: string
      alt?: string
      addedBy?: string
      source?: 'owner' | 'submission'
    } = {},
  ): Promise<LichenApprovedMediaRecord> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    if (approvedMedia.value.some((item) => item.imageCid === imageCid)) {
      return approvedMedia.value.find((item) => item.imageCid === imageCid)!
    }
    const record = await writeApprovedMediaRecord(
      agent,
      currentWiki.value.uri,
      imageCid,
      options,
      undefined,
      currentWiki.value.ownerDid,
    )
    approvedMedia.value = [...approvedMedia.value, record]
    return record
  }

  async function removeApprovedMedia(agent: Agent, mediaUri: string): Promise<void> {
    await deleteApprovedMediaRecord(agent, mediaUri)
    approvedMedia.value = approvedMedia.value.filter((item) => item.uri !== mediaUri)
  }

  /**
   * File a suggestion against the current wiki. The record is written to the
   * signed-in user's own repo — the only repo they can write to — and picked
   * up by the wiki's review queue via Constellation. Authorisation is checked
   * against the target article so per-article grants count.
   */
  async function submitSuggestion(
    agent: Agent,
    input: Omit<SuggestionInput, 'wikiRef'>,
  ): Promise<LichenSuggestionRecord> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    if (!capabilitiesForNote(input.noteSlug).canSuggest) {
      throw new Error('This wiki does not accept suggestions from your account')
    }
    return writeSuggestionRecord(agent, { ...input, wikiRef: currentWiki.value.uri })
  }

  async function refreshIncomingSuggestions(agent: Agent): Promise<void> {
    if (!currentWiki.value) return
    suggestionsLoading.value = true
    try {
      incomingSuggestions.value = await listIncomingSuggestions(
        agent,
        currentWiki.value.uri,
      )
    } catch {
      incomingSuggestions.value = []
    } finally {
      suggestionsLoading.value = false
    }
  }

  /**
   * Publish an approved suggestion into the wiki. Only the wiki owner's
   * session can do this — publishing means writing to their repo.
   *
   * Photo blobs in a suggestion live in the author's repo, so they are copied
   * here first: fetch from the author's PDS, re-upload to the wiki repo, and
   * rewrite the `blob:CID` embeds in the content before the revision lands.
   * Copied photos are registered as approved media so approved-only wikis
   * keep accepting them.
   */
  async function approveSuggestion(
    agent: Agent,
    suggestion: LichenSuggestionRecord,
  ): Promise<void> {
    const wiki = currentWiki.value
    if (!wiki) throw new Error('No wiki selected')
    if (wiki.ownerDid !== agent.accountDid) {
      throw new Error('Only the wiki owner can publish approved suggestions')
    }

    if (suggestion.kind === 'image') {
      for (const blobRef of suggestion.blobs ?? []) {
        const { imageCid, blob } = await transferBlob(agent, suggestion.authorDid, blobRef)
        await addApprovedMedia(agent, imageCid, {
          blob,
          mimeType: (blob as { mimeType?: string }).mimeType,
          alt: suggestion.alt,
          addedBy: suggestion.authorDid,
          source: 'submission',
        })
      }
      return
    }

    let content = suggestion.content ?? ''
    if (!content.trim()) throw new Error('The suggestion has no content to publish')

    // Transfer the blobs the author embedded (uploaded to their own PDS). Only
    // CIDs the approved content actually embeds are copied: the review screen
    // shows the text diff, so an unreferenced entry in `blobs` is an image the
    // owner never saw and must not land in the wiki repo or approved media.
    for (const blobRef of suggestion.blobs ?? []) {
      const json = blobRefToJson(blobRef)
      const oldCid =
        (json?.ref as { $link?: string } | undefined)?.$link ?? undefined
      if (!oldCid || !content.includes(`blob:${oldCid}`)) continue
      const { imageCid, blob } = await transferBlob(agent, suggestion.authorDid, blobRef, oldCid)
      content = rewriteBlobCid(content, oldCid, imageCid)
      await addApprovedMedia(agent, imageCid, {
        blob,
        mimeType: (blob as { mimeType?: string }).mimeType,
        alt: suggestion.alt,
        addedBy: suggestion.authorDid,
        source: 'submission',
      })
    }

    const existingNote = notes.value.find(
      (note) => note.slug === suggestion.noteSlug && note.wikiRef === wiki.uri,
    )
    const attribution = `Accepted suggestion from ${suggestion.authorDid}`
    if (existingNote) {
      await saveNoteEdit(
        agent,
        existingNote,
        suggestion.title?.trim() || existingNote.title,
        content,
        suggestion.message ? `${attribution}: ${suggestion.message}` : attribution,
        existingNote.latestRevisionUri,
        existingNote.content,
        false,
      )
    } else {
      await createNoteWithSlug(
        agent,
        suggestion.noteSlug,
        suggestion.title?.trim() || suggestion.noteSlug,
        content,
        attribution,
      )
    }
  }

  function rejectIncomingSuggestion(suggestion: LichenSuggestionRecord): void {
    rejectSuggestionLocally(suggestion.uri)
    incomingSuggestions.value = incomingSuggestions.value.filter(
      (item) => item.uri !== suggestion.uri,
    )
  }

  function getNoteBySlug(slug: string): LichenNoteWithContent | undefined {
    if (!slug) return undefined
    const exact = notes.value.find((note) => note.slug === slug)
    if (exact) return exact

    // URLs are matched case-insensitively (and after normalize), so /Foo and /foo
    // resolve to the same page.
    const normalized = normalizeArticleSlug(slug)
    if (normalized && normalized !== slug) {
      const byNormalized = notes.value.find((note) => note.slug === normalized)
      if (byNormalized) return byNormalized
    }

    const lower = slug.toLowerCase()
    return notes.value.find((note) => note.slug.toLowerCase() === lower)
  }

  function getResolvedNote(slug: string): LichenNoteWithContent | null {
    const note = getNoteBySlug(slug)
    if (!note) return null
    const resolved = resolveRedirectTarget(note, notes.value)
    return resolved ?? note
  }

  function getBlogStubSuggestions(): BlogStubSuggestion[] {
    return findBlogStubSuggestions(blogPosts.value, notes.value)
  }

  async function createBlogStub(
    agent: Agent,
    suggestion: BlogStubSuggestion,
  ): Promise<LichenNoteWithContent> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    assertCanEdit()
    const blogUrl = documentToPcktBlogUrl(suggestion.post, publications.value[0]?.url)
    const content = defaultBlogStubContent(suggestion.post, blogUrl)
    const repoDid = wikiRepoDid()
    const note = await writeNoteRecord(
      agent,
      suggestion.suggestedSlug,
      suggestion.post.title ?? 'Blog post',
      currentWiki.value.uri,
      undefined,
      repoDid,
    )
    const revision = await writeRevisionRecord(
      agent,
      note.uri,
      '',
      content,
      null,
      'Blog stub from pckt.blog',
      undefined,
      repoDid,
    )
    const withContent: LichenNoteWithContent = {
      ...note,
      content,
      latestRevisionUri: revision.uri,
    }
    notes.value.push(withContent)
    revisions.value.push(revision)
    return withContent
  }

  async function createAllBlogStubs(agent: Agent): Promise<number> {
    const suggestions = getBlogStubSuggestions()
    let created = 0
    for (const suggestion of suggestions) {
      await createBlogStub(agent, suggestion)
      created += 1
    }
    return created
  }

  async function forkCurrentWiki(
    agent: Agent,
    options: {
      name?: string
      autoSync: boolean
      forkHandle: string
      visibility?: LichenWikiRecord['visibility']
    },
  ): Promise<LichenWikiRecord> {
    if (!currentWiki.value) throw new Error('No wiki to fork')
    if (forkInfo.value) throw new Error('This wiki is already a fork')

    forking.value = true
    forkProgress.value = null
    try {
      const source = currentWikiAsPublicEntry()
      const slug = uniqueSlug(
        options.name?.trim() || currentWiki.value.name,
        wikis.value.map((wiki) => wiki.slug),
      )
      const { wiki, baselines } = await forkWikiRecords(agent, source, {
        slug,
        name: options.name,
        visibility: options.visibility,
        onProgress: (progress) => {
          forkProgress.value = progress
        },
      })
      wikis.value.push(wiki)
      const record = buildForkRecord({
        wiki,
        forkHandle: options.forkHandle,
        source,
        baselines,
        autoSync: options.autoSync,
      })
      saveFork(record)
      return wiki
    } finally {
      forking.value = false
      forkProgress.value = null
    }
  }

  async function applyAcceptChange(agent: Agent, change: ForkChange, contentOverride?: string): Promise<void> {
    const info = forkInfo.value
    if (!info) throw new Error('This wiki is not a fork')
    const note = notes.value.find((item) => item.slug === change.slug)
    const content = contentOverride ?? change.theirs

    if (change.type === 'removed') {
      if (note) await removeNote(agent, note)
      removeForkBaseline(info.forkWikiUri, change.slug)
      refreshForkInfo()
      return
    }

    if (note) {
      await saveNoteEdit(agent, note, note.title, content, 'Synced from upstream')
    } else {
      await createNoteWithSlug(agent, change.slug, change.title, content, 'Synced from upstream')
    }
    setForkBaseline(info.forkWikiUri, change.slug, {
      sourceContent: change.theirs,
      sourceRevisionUri: change.sourceRevisionUri,
    })
    refreshForkInfo()
  }

  async function acceptForkChange(
    agent: Agent,
    change: ForkChange,
    contentOverride?: string,
  ): Promise<void> {
    await applyAcceptChange(agent, change, contentOverride)
    forkChanges.value = forkChanges.value.filter((item) => item.slug !== change.slug)
  }

  async function acceptAllNonConflicting(agent: Agent): Promise<number> {
    const toAccept = forkChanges.value.filter((c) => !c.conflicted)
    for (const change of toAccept) {
      await applyAcceptChange(agent, change)
    }
    forkChanges.value = forkChanges.value.filter((c) => c.conflicted)
    return toAccept.length
  }

  function denyForkChange(change: ForkChange): void {
    const info = forkInfo.value
    if (!info) return
    if (change.type === 'removed') {
      // Keep your copy and stop tracking the note from upstream.
      removeForkBaseline(info.forkWikiUri, change.slug)
    } else {
      // Keep your version but advance the merge base so it won't re-prompt.
      setForkBaseline(info.forkWikiUri, change.slug, {
        sourceContent: change.theirs,
        sourceRevisionUri: change.sourceRevisionUri,
      })
    }
    forkChanges.value = forkChanges.value.filter((item) => item.slug !== change.slug)
    refreshForkInfo()
  }

  async function checkForkUpdates(agent: Agent | null): Promise<void> {
    const info = forkInfo.value
    if (!info) return
    forkChecking.value = true
    try {
      const { loadPublicWikiData } = await import('@/lib/lichen/load-public-wiki')
      const source = await loadPublicWikiData(info.sourceHandle, info.sourceSlug, {
        force: true,
      })
      let changes = computeForkChanges(info, source.notesWithContent, notes.value)

      if (info.autoSync && agent) {
        for (const change of changes.filter((item) => !item.conflicted)) {
          await applyAcceptChange(agent, change)
        }
        refreshForkInfo()
        if (forkInfo.value) {
          changes = computeForkChanges(forkInfo.value, source.notesWithContent, notes.value)
        }
      }

      forkChanges.value = changes
      updateFork(info.forkWikiUri, { lastCheckedAt: new Date().toISOString() })
      refreshForkInfo()
    } finally {
      forkChecking.value = false
    }
  }

  function setForkAutoSyncPref(autoSync: boolean): void {
    if (!forkInfo.value) return
    setForkAutoSync(forkInfo.value.forkWikiUri, autoSync)
    refreshForkInfo()
  }

  function detachFork(): void {
    if (!forkInfo.value) return
    removeFork(forkInfo.value.forkWikiUri)
    forkChanges.value = []
    refreshForkInfo()
  }

  function getWikiTimeline(): WikiVersionEntry[] {
    return buildWikiTimeline(notes.value, revisions.value)
  }

  function getRewindPlan(targetTime: string): WikiRewindPlan {
    return planWikiRewind(notes.value, revisions.value, targetTime)
  }

  function getWikiContentAtTime(noteRef: string, targetTime: string): string | null {
    return reconstructNoteAtTime(noteRef, revisions.value, targetTime)
  }

  async function rewindWikiToTime(agent: Agent, targetTime: string): Promise<void> {
    if (!currentWiki.value) throw new Error('No wiki selected')
    assertCanEdit()
    const plan = planWikiRewind(notes.value, revisions.value, targetTime)
    const label = new Date(targetTime).toLocaleString()
    for (const state of plan.restore) {
      await saveNoteEdit(
        agent,
        state.note,
        state.note.title,
        state.contentAtTime,
        `Rewound to ${label}`,
        undefined,
        undefined,
        false,
        undefined,
        // Rewinding to a moment when the page was empty is intentional.
        true,
      )
    }
    for (const state of plan.remove) {
      await removeNote(agent, state.note)
    }
  }

  function enqueue(edit: Parameters<typeof queueEdit>[0]) {
    try {
      queueEdit({ ...edit, wikiUri: currentWiki.value?.uri })
      error.value = null
    } catch (err) {
      error.value = 'Could not save this edit offline. Keep this tab open and check your browser storage.'
      throw err
    }
  }

  /** A lost PUT response is safe to acknowledge only for our exact saved snapshot. */
  async function recoverUpload(agent: Agent, edit: PendingEdit, note: LichenNoteWithContent) {
    if (!edit.uploadKey) return false
    const createdAt = new Date(TID.parse(edit.uploadKey).timestamp / 1000).toISOString()
    const uri = 'at://' + agent.accountDid + '/wiki.lichen.noteRevision/' + edit.uploadKey
    const saved = await readRevisionRecord(agent, uri).catch((err) => {
      if (err?.error === 'RecordNotFound') return null
      throw err
    })
    if (!saved) return false
    if (saved.uri !== uri || saved.noteRef !== edit.noteUri || saved.createdAt !== createdAt ||
      (saved.parentRevision ?? null) !== edit.latestRevisionUri || saved.diffFormat !== 'full-text' ||
      saved.diff !== edit.content || saved.title !== (edit.title || undefined) ||
      saved.message !== (edit.message || undefined) || saved.status || saved.blobs?.length ||
      (saved.snapshot !== undefined && saved.snapshot !== edit.content)) {
      throw new Error('The uploaded revision does not match this offline edit.')
    }
    const latest = replayNote(note.uri, revisions.value, { enforceParentChain: true, headOnly: true })
    if (currentWiki.value?.uri !== note.wikiRef || !notes.value.includes(note) ||
      currentViewerDid.value !== agent.accountDid || firehoseUnsub.value?.hasPending(note.uri) ||
      (latest.latestRevisionUri !== edit.latestRevisionUri && latest.latestRevisionUri !== uri) ||
      (note.latestRevisionUri !== edit.latestRevisionUri && note.latestRevisionUri !== uri)) {
      throw new Error('The page changed during sync.')
    }
    if (!revisions.value.some((item) => item.uri === uri)) revisions.value.push(saved)
    note.latestRevisionUri = uri
    error.value = null
    note.content = edit.content
    note.title = edit.title
    clearNoteDamage(note)
    return true
  }

  const syncingOfflineWikis = shallowReactive(new Set<string>())
  const offlineIssues = shallowReactive(new Map<string, 'conflict' | 'failed' | 'missing'>())
  const lastSync = ref<{ wiki: string; count: number } | null>(null)
  const syncingOffline = computed(() => syncingOfflineWikis.has(currentWiki.value?.uri ?? ''))

  function pendingForOwner(viewer?: string | null) {
    const wiki = currentWiki.value
    if (!viewer || !wiki || wiki.ownerDid !== viewer || currentViewerDid.value !== viewer || !activeWikiScope.value) return []
    return readQueue().filter(edit => matchesWiki(edit, wiki) && (
      edit.wikiUri === wiki.uri || notes.value.some(note => note.uri === edit.noteUri && note.wikiRef === wiki.uri)
    ))
  }

  /** Optimistic note.content can already contain the queued body. */
  function confirmedText(noteUri: string, viewer?: string | null): string | null {
    const wiki = currentWiki.value
    if (!viewer || !wiki || wiki.ownerDid !== viewer || currentViewerDid.value !== viewer) return null
    const note = notes.value.find(note => note.uri === noteUri && note.wikiRef === wiki.uri)
    if (!note || !note.latestRevisionUri) return null
    const head = replayNote(note.uri, revisions.value, { enforceParentChain: true, headOnly: true })
    return head.latestRevisionUri === note.latestRevisionUri && !head.damaged.length ? head.content : null
  }

  async function processOfflineQueue(agent: Agent): Promise<number> {
    const seq = loadSeq
    const wiki = currentWiki.value
    if (!isOnline() || !activeWikiScope.value || wiki?.ownerDid !== agent.accountDid ||
      currentViewerDid.value !== agent.accountDid) return 0
    const ids = getPendingEdits().filter((edit) => matchesWiki(edit, wiki)).map((edit) => edit.id)
    if (!ids.length) return 0
    if (syncingOfflineWikis.has(wiki.uri)) return 0
    syncingOfflineWikis.add(wiki.uri)
    lastSync.value = null
    const report = (id: string, issue: 'conflict' | 'failed' | 'missing') => {
      if (currentWiki.value?.uri === wiki.uri && currentViewerDid.value === agent.accountDid) offlineIssues.set(id, issue)
    }
    let synced = 0
    const blocked = new Set<string>()
    try {
      // A pin may be months old. Compare against a live owner head on reconnect.
      if (refreshRequest) await refreshRequest
      if (seq !== loadSeq || !historyRoute()) return 0
      if (cachedFrom.value !== null) {
        const handle = ownerHandle.value
        if (!handle) return 0
        await loadWiki(agent, wiki.ownerDid, wiki.slug, agent.accountDid, handle, historyRoute)
        if (refreshRequest) await refreshRequest
        if (cachedFrom.value !== null || error.value || !historyRoute()) return 0
      }
      for (const id of ids) {
        // A successful earlier upload may have advanced this edit's parent.
        const edit = getPendingEdits().find((item) => item.id === id)
        if (!edit || !matchesWiki(edit, wiki)) continue
        if (currentWiki.value?.uri !== wiki.uri || currentViewerDid.value !== agent.accountDid) break
        const note = notes.value.find((item) => item.uri === edit.noteUri && item.wikiRef === wiki.uri)
        if (blocked.has(edit.noteUri)) continue
        offlineIssues.delete(id)
        if (!note) {
          report(id, 'missing')
          continue
        }
        if (firehoseUnsub.value?.hasPending(edit.noteUri)) {
          report(id, 'conflict')
          blocked.add(edit.noteUri)
          continue
        }
        // The displayed body and title already include optimistic edits. Diffing
        // against them can publish an empty patch and discard the only copy.
        const head = replayNote(note.uri, revisions.value, { enforceParentChain: true, headOnly: true })
        const attempted = edit.uploadKey && 'at://' + wiki.ownerDid + '/wiki.lichen.noteRevision/' + edit.uploadKey
        if (head.latestRevisionUri !== attempted &&
          (head.latestRevisionUri !== note.latestRevisionUri || head.latestRevisionUri !== edit.latestRevisionUri)) {
          report(id, 'conflict')
          blocked.add(edit.noteUri)
          continue
        }
        try {
          if (!edit.uploadKey || !await recoverUpload(agent, edit, note)) {
            if (head.latestRevisionUri !== edit.latestRevisionUri || currentWiki.value?.uri !== wiki.uri ||
              currentViewerDid.value !== agent.accountDid || note.latestRevisionUri !== head.latestRevisionUri ||
              !notes.value.includes(note) || (edit.uploadKey && (firehoseUnsub.value?.hasPending(edit.noteUri) ||
                replayNote(note.uri, revisions.value, { enforceParentChain: true, headOnly: true }).latestRevisionUri !== edit.latestRevisionUri))) {
              report(id, 'conflict')
              blocked.add(edit.noteUri)
              continue
            }
            const key = edit.uploadKey ?? reserveUpload(edit)
            edit.uploadKey = key
            await saveNoteEdit(agent, note, edit.title, edit.content, edit.message, head.latestRevisionUri,
              head.content, true, undefined, false, false, key)
          }
          const sent = 'at://' + wiki.ownerDid + '/wiki.lichen.noteRevision/' + edit.uploadKey
          if (note.latestRevisionUri !== sent) throw new Error('Page changed during offline upload')
          completePendingEdit(edit, sent)
          synced += 1
        } catch {
          report(id, 'failed')
          // Do not upload a later edit ahead of its failed predecessor.
          blocked.add(edit.noteUri)
        }
      }
      if (synced && currentWiki.value?.uri === wiki.uri && currentViewerDid.value === agent.accountDid) {
        lastSync.value = { wiki: wiki.uri, count: synced }
        persistCurrentWikiContentCache()
      }
      return synced
    } finally {
      syncingOfflineWikis.delete(wiki.uri)
      if (currentWiki.value?.uri === wiki.uri) restoreQueuedText()
    }
  }

  async function queueOrSaveNoteEdit(
    agent: Agent,
    note: LichenNoteWithContent,
    title: string,
    content: string,
    message?: string,
    handle?: string,
    wikiSlug?: string,
    blobs?: Array<Record<string, unknown>>,
    purgeHistory = false,
  ): Promise<'saved' | 'queued'> {
    // Only the owner's session can write to the wiki's repo. Every other
    // contributor — members included — files a suggestion on their own repo
    // for the review queue instead. The image policy is enforced here too, so
    // the inline editors cannot smuggle fresh images past the photo ladder.
    if (currentWiki.value && agent.accountDid !== currentWiki.value.ownerDid) {
      const caps = capabilitiesForNote(note.slug)
      const disallowed = findDisallowedImages(
        note.content,
        content,
        approvedMedia.value,
        caps.imageMode,
      )
      if (disallowed.length) {
        throw new Error(
          caps.imageMode === 'none'
            ? 'This wiki only accepts text-only edits'
            : 'This wiki only allows approved photos — remove the new images you added',
        )
      }
      await submitSuggestion(agent, {
        noteSlug: note.slug,
        kind: 'edit',
        content,
        title: title !== note.title ? title : undefined,
        baseRevision: note.latestRevisionUri ?? undefined,
        message: message?.trim() || undefined,
        blobs,
      })
      return 'saved'
    }
    assertCanEdit()
    if (!isOnline()) {
      guardBlankEdit(content, note.content)
      enqueue({
        handle: handle ?? ownerHandle.value ?? '',
        wikiSlug: wikiSlug ?? currentWiki.value?.slug ?? '',
        noteSlug: note.slug,
        noteUri: note.uri,
        title,
        content,
        message,
        latestRevisionUri: note.latestRevisionUri,
      })
      note.content = content
      note.title = title
      clearNoteDamage(note)
      persistCurrentWikiContentCache()
      return 'queued'
    }

    await saveNoteEdit(
      agent,
      note,
      title,
      content,
      message,
      note.latestRevisionUri,
      note.content,
      false,
      blobs,
      false,
      purgeHistory,
    )
    return 'saved'
  }

  function getBacklinksFor(slug: string): Backlink[] {
    return getBacklinksForNote(backlinks.value, slug)
  }

  /**
   * Load any revisions the newest-first page-view fetch skipped. Pages that
   * read deep history (page history, wiki versions, rewind, merges,
   * suggestions) call this first; it's a no-op when the last load already
   * covered the whole chain.
   */
  async function ensureFullHistory(agent: Agent | null, onPage?: (rows: LichenRevisionRecord[]) => void): Promise<void> {
    const seq = loadSeq
    // A late window must not replace the complete history after it is applied.
    if (refreshRequest) await refreshRequest
    const wiki = currentWiki.value
    if (seq !== loadSeq || !wiki || cachedFrom.value !== null || fullHistoryLoaded.value || error.value || access.value === 'none' || !isOnline()) return
    if (historyRequest) return historyRequest
    const viewer = currentViewerDid.value
    const isCurrent = () => seq === loadSeq && historyRoute() && currentWiki.value?.uri === wiki.uri && currentViewerDid.value === viewer
    if (!isCurrent()) return
    const scan = historyScan
    historyScan = undefined
    historyRequest = (async () => {
      const readAgent = await getReadAgentForRepo(wiki.ownerDid, agent, agent?.accountDid ?? null)
      if (!isCurrent()) return
      const preview = !viewer && wiki.visibility === 'public' && onPage
        ? (rows: LichenRevisionRecord[]) => { if (isCurrent()) onPage(rows) }
        : undefined
      const all = await listRevisions(readAgent, wiki.ownerDid, isCurrent, scan, preview)
      if (!isCurrent()) return
      const noteUris = new Set(notes.value.filter((note) => note.wikiRef === wiki.uri).map((note) => note.uri))
      const history = new Map(all.filter((revision) => noteUris.has(revision.noteRef)).map((revision) => [revision.uri, revision]))
      for (const revision of revisions.value) {
        if (noteUris.has(revision.noteRef) && !history.has(revision.uri)) history.set(revision.uri, revision)
      }
      const complete = await loadLichenRevisionAncestors(history, notes.value, isCurrent)
      if (!isCurrent()) return
      fullHistoryLoaded.value = complete
      const currentUris = new Set(notes.value.map((note) => note.uri))
      for (const revision of revisions.value) {
        if (currentUris.has(revision.noteRef) && !history.has(revision.uri)) history.set(revision.uri, revision)
      }
      revisions.value = [...history.values()]
      const contents = buildNoteContents(revisions.value)
      notes.value = attachContentToNotes(
        notes.value.map(({ content: _content, latestRevisionUri: _lru, ...record }) => record),
        contents,
      )
      restoreQueuedText()
    })().catch((err) => {
      if (isCurrent()) throw err
    }).finally(() => {
      if (seq === loadSeq) historyRequest = undefined
    })
    return historyRequest
  }

  function getHistory(noteRef: string): LichenRevisionRecord[] {
    return listRevisionHistory(noteRef, revisions.value)
  }

  function reset() {
    ++accountLoadSeq
    ++loadSeq
    wikis.value = []
    accountProfile.value = null
    accountProfileDid.value = null
    accountError.value = null
    clearWikiView()
    error.value = null
    loading.value = false
    forkChecking.value = false
    forking.value = false
    forkProgress.value = null
  }

  return {
    wikis,
    accountProfile,
    accountProfileDid,
    accountError,
    activeWikis,
    trashedWikis,
    currentWiki,
    activeWikiScope,
    notes,
    archivedNotes,
    revisions,
    memberships,
    policyRecord,
    pageGrants,
    approvedMedia,
    capabilities,
    incomingSuggestions,
    suggestionsLoading,
    profile,
    ownerHandle,
    blogPosts,
    publications,
    loading,
    saving,
    error,
    access,
    backlinks,
    readerNotes,
    forkInfo,
    forkChanges,
    forkChecking,
    forking,
    forkProgress,
    cachedFrom,
    lastSyncedAt,
    loadOwnerWikis,
    prepareWikiLookup,
    loadWiki,
    failLoad,
    consumeWikiRedirectSlug,
    createWiki,
    createNote,
    createNoteWithSlug,
    saveNoteEdit,
    acceptCurrentNoteContent,
    removeNote,
    mergeDuplicateNotes,
    archiveNote,
    unarchiveNote,
    permanentlyDeleteArchivedNote,
    mergeBranchIntoParent,
    countMergeableRevisions,
    migrateBranchSlug,
    trashWiki,
    renameCurrentWikiSlug,
    restoreWiki,
    purgeWiki,
    purgeExpiredTrashedWikis,
    setWikiVisibility,
    setWikiName,
    setWikiTheme,
    setWikiHeaderLinks,
    setWikiNavbarLinks,
    setWikiSidebarOrder,
    setNoteSubheaderLinks,
    setNoteNavTitle,
    setWikiHeaderImage,
    addMember,
    updateMemberRole,
    removeMember,
    setWikiPolicy,
    setForumPostHidden,
    purgeNoteHistory,
    findTextInHistory,
    redactTextFromHistory,
    addPageGrant,
    removePageGrant,
    addApprovedMedia,
    removeApprovedMedia,
    submitSuggestion,
    refreshIncomingSuggestions,
    approveSuggestion,
    rejectIncomingSuggestion,
    capabilitiesForNote,
    getNoteBySlug,
    getResolvedNote,
    getBlogStubSuggestions,
    createBlogStub,
    createAllBlogStubs,
    processOfflineQueue,
    pendingForOwner,
    confirmedText,
    syncingOffline,
    offlineIssues,
    lastSync,
    queueOrSaveNoteEdit,
    getWantedCount,
    getBacklinksFor,
    getHistory,
    ensureFullHistory,
    fullHistoryLoaded,
    bulkRecentChanges,
    forkCurrentWiki,
    checkForkUpdates,
    acceptForkChange,
    acceptAllNonConflicting,
    denyForkChange,
    setForkAutoSyncPref,
    detachFork,
    refreshForkInfo,
    rehydrateForkInfo,
    getWikiTimeline,
    getRewindPlan,
    getWikiContentAtTime,
    rewindWikiToTime,
    reset,
  }
})
