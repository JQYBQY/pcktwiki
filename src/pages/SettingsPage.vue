<script setup lang="ts">
import { appUrl } from '@/lib/base-url'
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { loadWikiByHandle } from '@/lib/atproto/wiki-loader'
import { normalizeHandle } from '@/lib/config'
import { resolveHandleToDid } from '@/lib/atproto/auth'
import HandleTypeahead from '@/components/HandleTypeahead.vue'
import CollaborationSettings from '@/components/settings/CollaborationSettings.vue'
import DockButtonsSettings from '@/components/settings/DockButtonsSettings.vue'
import { DOCK_ENABLED } from '@/lib/wiki-dock'
import type { MemberRole } from '@/types/lichen'
import { canManage } from '@/lib/lichen/collections'
import { isValidSlug } from '@/lib/atproto/lichen'
const WikiMediaLibrary = defineAsyncComponent(() => import('@/components/WikiMediaLibrary.vue'))
const props = defineProps<{ embedded?: boolean }>()
defineEmits(['close', 'theme'])
const auth = useAuthStore()
const lichen = useLichenStore()
const route = useRoute()
const router = useRouter()

const handle = computed(() => normalizeHandle(String(route.meta.domainWiki?.handle ?? route.params.handle)))
const wikiSlug = computed(() => String(route.meta.domainWiki?.wikiSlug ?? route.params.wikiSlug))
const sections = [
  { id: 'access', label: 'Access' },
  { id: 'theme', label: 'Theme' },
  { id: 'media', label: 'Media' },
  { id: 'forum', label: 'Forum' },
  { id: 'domain', label: 'Address' },
]
const selected = ref('access')
const activeSection = computed(() => props.embedded
  ? selected.value
  : sections.find(section => section.id === route.query.section)?.id ?? 'access')

const visibility = ref<'public' | 'private'>('public')
const memberHandle = ref('')
const memberRole = ref<MemberRole>('viewer')
const saved = ref(false)
const memberError = ref('')
const inviteCopied = ref(false)

const loadedWiki = computed(() => {
  const wiki = lichen.currentWiki
  return wiki?.slug === wikiSlug.value && lichen.ownerHandle === handle.value ? wiki : null
})
const canManageWiki = computed(() => !!loadedWiki.value && canManage(lichen.access))
const isOwner = computed(
  () => !!auth.did && loadedWiki.value?.ownerDid === auth.did,
)
const wikiMembers = computed(() =>
  lichen.memberships.filter((m) => m.wikiRef === lichen.currentWiki?.uri),
)

const slugExpanded = ref(false)
const newSlug = ref('')
const slugConfirmText = ref('')
const renamingSlug = ref(false)
const slugError = ref('')

const slugConfirmTarget = computed(() => lichen.currentWiki?.slug ?? '')
const normalizedNewSlug = computed(() => newSlug.value.trim().toLowerCase())
const canConfirmSlugChange = computed(() => {
  const next = normalizedNewSlug.value
  const current = slugConfirmTarget.value
  return (
    !!current &&
    !!next &&
    next !== current &&
    isValidSlug(next) &&
    slugConfirmText.value.trim() === current
  )
})
const previewPath = computed(() =>
  auth.handle && normalizedNewSlug.value
    ? `/@${auth.handle}/${normalizedNewSlug.value}`
    : '',
)

const inviteUrl = computed(() => {
  if (!lichen.currentWiki || typeof window === 'undefined') return ''
  const url = new URL(appUrl(`/@${handle.value}/${wikiSlug.value}`))
  url.searchParams.set('invite', lichen.currentWiki.uri)
  return url.toString()
})

onMounted(async () => {
  if (!auth.agent) {
    router.replace('/')
    return
  }

  if (props.embedded) {
    if (loadedWiki.value) visibility.value = loadedWiki.value.visibility
    return
  }

  const did = await loadWikiByHandle(lichen, {
    handle: handle.value,
    wikiSlug: wikiSlug.value,
    viewerDid: auth.did,
    authAgent: auth.agent,
  })
  if (!did) return

  if (lichen.currentWiki) visibility.value = lichen.currentWiki.visibility
})

async function saveVisibility() {
  if (!auth.agent || !canManageWiki.value) return
  await lichen.setWikiVisibility(auth.agent, visibility.value)
  saved.value = true
  setTimeout(() => { saved.value = false }, 2000)
}

async function resolveMemberDid(input: string): Promise<string> {
  const trimmed = input.trim()
  if (trimmed.startsWith('did:')) return trimmed
  return resolveHandleToDid(trimmed)
}

async function addMember() {
  if (!auth.agent || !memberHandle.value.trim() || !canManageWiki.value) return
  memberError.value = ''
  try {
    const did = await resolveMemberDid(memberHandle.value)
    await lichen.addMember(auth.agent, did, memberRole.value)
    memberHandle.value = ''
  } catch (err) {
    memberError.value = err instanceof Error ? err.message : 'Could not add member'
  }
}

async function changeRole(uri: string, role: MemberRole) {
  if (!auth.agent || !canManageWiki.value) return
  await lichen.updateMemberRole(auth.agent, uri, role)
}

async function removeMember(uri: string) {
  if (!auth.agent || !canManageWiki.value) return
  if (!confirm('Remove this member?')) return
  await lichen.removeMember(auth.agent, uri)
}

async function copyInvite() {
  if (!inviteUrl.value) return
  await navigator.clipboard.writeText(inviteUrl.value)
  inviteCopied.value = true
  setTimeout(() => { inviteCopied.value = false }, 2000)
}

// --- Custom domain wizard --------------------------------------------------

const domainInput = ref('')
const dnsChecking = ref(false)
const dnsResults = ref<Array<{ label: string; ok: boolean; detail: string }> | null>(null)
const GITHUB_PAGES_IPS = ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153']

async function dohQuery(name: string, type: string): Promise<{ Answer?: Array<{ type: number; data: string }> }> {
  const response = await fetch(
    `https://mozilla.cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
    { headers: { accept: 'application/dns-json' } },
  )
  if (!response.ok) throw new Error(`DNS lookup failed (${response.status})`)
  return response.json()
}

async function checkDomainDns() {
  const domain = domainInput.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (!domain) return
  dnsChecking.value = true
  dnsResults.value = null
  try {
    const [apex, www] = await Promise.all([
      dohQuery(domain, 'A'),
      dohQuery(`www.${domain}`, 'CNAME').catch(() => ({}) as { Answer?: Array<{ type: number; data: string }> }),
    ])
    const aIps = (apex.Answer ?? []).filter((a) => a.type === 1).map((a) => a.data)
    const aOk = GITHUB_PAGES_IPS.some((ip) => aIps.includes(ip))
    const cnames = (www.Answer ?? []).filter((a) => a.type === 5).map((a) => a.data)
    const cnameOk = cnames.some((d) => /\.github\.io\.?$/i.test(d))
    dnsResults.value = [
      {
        label: `${domain} points at GitHub Pages`,
        ok: aOk,
        detail: aIps.length ? aIps.join(', ') : 'no A records found',
      },
      {
        label: `www.${domain} points at your github.io page`,
        ok: cnameOk,
        detail: cnames.length ? cnames.join(', ') : 'no CNAME record found',
      },
    ]
  } catch (err) {
    dnsResults.value = [
      { label: 'DNS lookup', ok: false, detail: err instanceof Error ? err.message : 'failed' },
    ]
  } finally {
    dnsChecking.value = false
  }
}

function toggleSlugSection() {
  slugExpanded.value = !slugExpanded.value
  newSlug.value = ''
  slugConfirmText.value = ''
  slugError.value = ''
}

async function changeWikiSlug() {
  if (!auth.agent || !isOwner.value || !canConfirmSlugChange.value || renamingSlug.value) return
  renamingSlug.value = true
  slugError.value = ''
  try {
    const wiki = await lichen.renameCurrentWikiSlug(auth.agent, normalizedNewSlug.value)
    slugExpanded.value = false
    await router.replace({ name: 'wiki-settings', params: { handle: handle.value, wikiSlug: wiki.slug }, query: { section: 'domain' } })
  } catch (err) {
    slugError.value = err instanceof Error ? err.message : 'Could not change wiki URL'
  } finally {
    renamingSlug.value = false
  }
}

</script>

<template>
  <div class="settings-page">
    <div class="settings-inner">
      <header>
        <div class="settings-heading">
          <h1>Wiki settings</h1>
          <button v-if="embedded" type="button" class="btn btn-ghost btn-sm" @click="$emit('close')">Done</button>
        </div>
        <nav v-if="canManageWiki" class="settings-nav" aria-label="Settings sections">
          <template v-for="section in sections" :key="section.id">
            <button
              v-if="embedded"
              type="button"
              :aria-pressed="activeSection === section.id"
              @click="selected = section.id"
            >{{ section.label }}</button>
            <RouterLink
              v-else
              :to="{ query: section.id === 'access' ? {} : { section: section.id } }"
              :aria-current-value="activeSection === section.id ? 'page' : 'false'"
            >{{ section.label }}</RouterLink>
          </template>
        </nav>
      </header>

      <section v-if="canManageWiki && activeSection === 'theme'" class="card section">
        <button v-if="embedded" type="button" class="btn btn-primary" @click="$emit('theme')">Edit theme</button>
        <RouterLink v-else class="btn btn-primary" :to="{ name: 'wiki-home', params: { handle, wikiSlug }, query: { theme: 'edit' } }">
          Edit theme
        </RouterLink>
      </section>

      <template v-if="canManageWiki && activeSection === 'media'">
        <WikiMediaLibrary :notes="lichen.notes" can-edit />
        <CollaborationSettings section="media" />
      </template>
      <CollaborationSettings v-if="canManageWiki && activeSection === 'forum'" section="forum" />

      <section v-if="canManageWiki && activeSection === 'access'" class="card section">
        <h2>Visibility</h2>
        <div class="field">
          <label class="label" for="visibility">Listing</label>
          <select id="visibility" v-model="visibility" class="select">
            <option value="public">Public</option>
            <option value="private">Unlisted</option>
          </select>
        </div>
        <p class="muted visibility-note">
          Unlisted pages and history remain public on your server.
        </p>
        <button type="button" class="btn btn-primary" @click="saveVisibility">
          {{ saved ? 'Saved' : 'Save visibility' }}
        </button>
      </section>

      <section v-if="canManageWiki && activeSection === 'access'" class="card section">
        <h2>Members</h2>

        <div class="invite-row">
          <button type="button" class="btn btn-secondary btn-sm" @click="copyInvite">
            {{ inviteCopied ? 'Invite link copied' : 'Copy invite link' }}
          </button>
        </div>

        <ul class="member-list">
          <li v-for="member in wikiMembers" :key="member.uri">
            <code class="member-id">{{ member.memberDid }}</code>
            <select
              class="select select-sm"
              :value="member.role"
              @change="changeRole(member.uri, ($event.target as HTMLSelectElement).value as MemberRole)"
            >
              <option value="admin">Admin</option>
              <option value="contributor">Contributor</option>
              <option value="viewer">Viewer</option>
            </select>
            <button type="button" class="btn btn-ghost btn-sm" @click="removeMember(member.uri)">
              Remove
            </button>
          </li>
        </ul>

        <div class="field">
          <label class="label" for="member-handle">Member handle or DID</label>
          <HandleTypeahead
            id="member-handle"
            v-model="memberHandle"
            placeholder="@friend.bsky.social"
            @select="addMember"
          />
        </div>
        <div class="field">
          <label class="label" for="member-role">Role</label>
          <select id="member-role" v-model="memberRole" class="select">
            <option value="admin">Admin</option>
            <option value="contributor">Contributor</option>
            <option value="viewer">Viewer</option>
          </select>
        </div>
        <button type="button" class="btn btn-secondary" @click="addMember">Add member</button>
        <p v-if="memberError" class="error-text">{{ memberError }}</p>
      </section>

      <CollaborationSettings v-if="canManageWiki && activeSection === 'access'" section="access" />
      <DockButtonsSettings v-if="DOCK_ENABLED && canManageWiki && activeSection === 'access'" />

      <section v-if="canManageWiki && activeSection === 'domain'" class="card section">
        <h2>Custom domain</h2>
        <div class="domain-check">
          <input
            aria-label="Custom domain"
            v-model="domainInput"
            class="input"
            type="text"
            placeholder="your-domain.wiki"
            spellcheck="false"
            autocomplete="off"
            @keydown.enter="checkDomainDns"
          />
          <button type="button" class="btn btn-secondary" :disabled="dnsChecking || !domainInput.trim()" @click="checkDomainDns">
            {{ dnsChecking ? 'Checking…' : 'Check DNS' }}
          </button>
        </div>
        <ul v-if="dnsResults" class="domain-results">
          <li v-for="result in dnsResults" :key="result.label">
            <span :class="result.ok ? 'domain-ok' : 'domain-bad'">{{ result.ok ? '✓' : '✗' }}</span>
            {{ result.label }}
            <span class="muted">— {{ result.detail }}</span>
          </li>
        </ul>
      </section>

      <section v-if="isOwner && activeSection === 'domain'" class="card section">
        <h2>Change URL</h2>
        <p class="muted">
          The old URL redirects. AT-URI bookmarks still point to the old record.
        </p>

        <button
          v-if="!slugExpanded"
          type="button"
          class="btn btn-danger-outline"
          @click="toggleSlugSection"
        >
          Change wiki URL…
        </button>

        <div v-else class="slug-form">
          <div class="field">
            <label class="label" for="new-slug">New URL slug</label>
            <input
              id="new-slug"
              v-model="newSlug"
              class="input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :disabled="renamingSlug"
              placeholder="oseanworld"
            />
            <p v-if="previewPath" class="muted slug-preview">
              New path: <code>{{ previewPath }}</code>
            </p>
            <p
              v-if="normalizedNewSlug && !isValidSlug(normalizedNewSlug)"
              class="error-text"
            >
              Use lowercase letters, numbers, and hyphens only.
            </p>
          </div>
          <div class="field">
            <label class="label" for="slug-confirm">
              Type the current slug <strong>{{ slugConfirmTarget }}</strong> to confirm
            </label>
            <input
              id="slug-confirm"
              v-model="slugConfirmText"
              class="input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :disabled="renamingSlug"
              :placeholder="slugConfirmTarget"
            />
          </div>
          <div class="slug-actions">
            <button
              type="button"
              class="btn btn-secondary"
              :disabled="renamingSlug"
              @click="toggleSlugSection"
            >
              Cancel
            </button>
            <button
              type="button"
              class="btn btn-danger"
              :disabled="renamingSlug || !canConfirmSlugChange"
              @click="changeWikiSlug"
            >
              {{ renamingSlug ? 'Changing…' : 'Change URL' }}
            </button>
          </div>
          <p v-if="slugError" class="error-text">{{ slugError }}</p>
        </div>
      </section>

      <p v-if="lichen.error" class="error-text">{{ lichen.error }}</p>
    </div>
  </div>
</template>

<style scoped>
.settings-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.settings-nav {
  display: flex;
  flex-wrap: wrap;
  margin-top: 0.5rem;
  border-bottom: 1px solid var(--pckt-border);
}

.settings-nav > * {
  flex: 1 0 auto;
  padding: 0.75rem 0.25rem;
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--pckt-text-muted);
  font: 600 0.875rem var(--pckt-font-ui);
  text-align: center;
  text-decoration: none;
  cursor: pointer;
}

.settings-nav [aria-current="page"],
.settings-nav [aria-pressed="true"] {
  color: var(--pckt-text);
  border-bottom-color: var(--pckt-blue);
}

@media (max-width: 480px) {
  .settings-nav > * { font-size: 0.8125rem; padding-inline: 0.15rem; }
}

.visibility-note {
  margin: 0.5rem 0 1rem;
  font-size: 0.8125rem;
  line-height: 1.5;
}

.settings-page {
  padding: clamp(1rem, 4vw, 2rem) clamp(0.5rem, 2.5vw, 1.25rem) 2rem;
}

.settings-inner {
  grid-template-columns: minmax(0, 1fr);
  max-width: 640px;
  margin: 0 auto;
  display: grid;
  gap: 1rem;
}

header h1 {
  margin: 0 0 0.25rem;
  font-family: var(--pckt-font-content);
}

.section {
  padding: 1.25rem;
}

.section h2 {
  margin: 0 0 1rem;
  font-size: 1rem;
}

.invite-row {
  margin-bottom: 0.75rem;
}

.member-list {
  list-style: none;
  margin: 0 0 1rem;
  padding: 0;
}

.member-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--pckt-border);
  font-size: 0.875rem;
}

.member-id {
  flex: 1 1 12rem;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.select-sm {
  width: auto;
  min-width: 8rem;
}

.slug-preview {
  margin: 0.375rem 0 0;
  font-size: 0.8125rem;
}

.slug-form {
  display: grid;
  gap: 0.75rem;
}

.slug-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: flex-end;
}

.btn-danger-outline {
  border-color: color-mix(in srgb, var(--pckt-danger) 45%, transparent);
  background: color-mix(in srgb, var(--pckt-danger) 6%, var(--pckt-bg-elevated));
  color: color-mix(in srgb, var(--pckt-danger) 90%, var(--pckt-text));
  box-shadow: var(--pckt-shadow-xs);
}

.btn-danger-outline:hover:not(:disabled) {
  background: color-mix(in srgb, var(--pckt-danger) 12%, var(--pckt-bg-elevated));
  border-color: color-mix(in srgb, var(--pckt-danger) 60%, transparent);
  color: var(--pckt-danger);
}

.btn-danger {
  border-color: color-mix(in srgb, var(--pckt-danger) 55%, transparent);
  background: var(--pckt-danger);
  color: #fff;
  box-shadow: var(--pckt-shadow-xs);
}

.btn-danger:hover:not(:disabled) {
  filter: brightness(0.95);
}

.btn-danger:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

code {
  font-family: var(--pckt-font-mono);
  font-size: 0.8125em;
}

.domain-check {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.domain-check .input {
  flex: 1 1 14rem;
  min-width: 0;
}

.domain-results {
  list-style: none;
  margin: 0.75rem 0 0;
  padding: 0;
  display: grid;
  gap: 0.25rem;
  font-size: 0.875rem;
}

.domain-ok {
  color: #1faf38;
  font-weight: 700;
}

.domain-bad {
  color: var(--pckt-danger);
  font-weight: 700;
}
</style>
