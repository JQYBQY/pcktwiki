import type { RouteRecordRaw } from 'vue-router'
import { primaryWikiForHost } from '@/lib/host-routing'

declare module 'vue-router' {
  interface RouteMeta {
    domainWiki?: NonNullable<ReturnType<typeof primaryWikiForHost>>
  }
}

const domainWiki = typeof window === 'undefined' ? undefined : primaryWikiForHost(window.location.hostname)

type Page = NonNullable<RouteRecordRaw['component']>

function page(path: string, name: string, component: Page, requiresAuth = false): RouteRecordRaw {
  return { path, name, component, ...(requiresAuth ? { meta: { requiresAuth } } : {}) }
}

function wikiPage(path: string, name: string, component: Page, requiresAuth = false): RouteRecordRaw {
  return page(`/@:handle/:wikiSlug${path}`, name, component, requiresAuth)
}

const appRoutes: RouteRecordRaw[] = [
  domainWiki
    ? { ...page('/', 'home', () => import('@/pages/WikiPage.vue')), meta: { domainWiki } }
    : page('/', 'home', () => import('@/pages/LandingPage.vue')),
  page('/learn', 'learn', () => import('@/pages/LearnPage.vue')),
  { ...page('/wikis', 'browse-wikis', () => import('@/pages/BrowseWikisPage.vue')), alias: '/explore' },
  page('/repos', 'tangled-repos', () => import('@/pages/TangledReposPage.vue')),
  page('/blogs/write', 'write-blog', () => import('@/pages/WriteBlogPage.vue'), true),
  page('/blogs/:did/:publication/:post?', 'read-blog', () => import('@/pages/BlogReadPage.vue')),
  page('/by/:sub', 'handle-profile', () => import('@/pages/HandleProfilePage.vue')),
  page('/by/:sub/:pathMatch(.*)*', 'handle-path', () => import('@/pages/HandlePathRedirect.vue')),
  page('/faq', 'faq', () => import('@/pages/FaqPage.vue')),
  page('/donate', 'donate', () => import('@/pages/DonatePage.vue')),
  page('/store', 'store', () => import('@/pages/StorePage.vue')),
  page('/store/thanks', 'store-thanks', () => import('@/pages/StoreThanksPage.vue')),
  page('/store/help', 'store-help', () => import('@/pages/SiteInformationPage.vue')),
  page('/privacy', 'privacy', () => import('@/pages/SiteInformationPage.vue')),
  page('/search', 'global-search', () => import('@/pages/GlobalSearchPage.vue')),
  page('/library', 'library', () => import('@/pages/LibraryPage.vue')),
  page('/library/:handle/:wikiSlug/transfers', 'wiki-transfers', () => import('@/pages/WikiTransfersPage.vue'), true),
  page('/feed', 'follow-feed', () => import('@/pages/FollowFeedPage.vue')),
  page('/draft/:draftId/:noteSlug?', 'draft-wiki', () => import('@/pages/DraftWikiPage.vue')),
  page('/dashboard', 'dashboard', () => import('@/pages/DashboardPage.vue'), true),
  page('/wiki/new', 'create-wiki', () => import('@/pages/CreateWikiPage.vue')),
  page('/dock-button', 'dock-button', () => import('@/pages/DockButtonPage.vue')),
]

const wikiRoutes = [
  wikiPage('/edit/:noteSlug', 'edit-note', () => import('@/pages/EditPage.vue'), true),
  wikiPage('/:noteSlug/history', 'note-history', () => import('@/pages/HistoryPage.vue')),
  wikiPage('/settings', 'wiki-settings', () => import('@/pages/SettingsPage.vue'), true),
  wikiPage('/versions', 'wiki-versions', () => import('@/pages/WikiVersionsPage.vue'), true),
  wikiPage('/recent', 'wiki-recent', () => import('@/pages/RecentChangesPage.vue')),
  wikiPage('/search', 'wiki-search', () => import('@/pages/SearchPage.vue')),
  wikiPage('/category/:categorySlug', 'wiki-category', () => import('@/pages/CategoryPage.vue')),
  wikiPage('/special/maintenance', 'wiki-maintenance', () => import('@/pages/MaintenancePage.vue')),
  wikiPage('/special/timeline', 'wiki-timeline', () => import('@/pages/TimelinePage.vue')),
  wikiPage('/special/graph', 'wiki-graph', () => import('@/pages/GraphPage.vue')),
  wikiPage('/special/map', 'wiki-map', () => import('@/pages/MapPage.vue')),
  wikiPage('/special/rename', 'wiki-rename', () => import('@/pages/RenamePage.vue'), true),
  wikiPage('/special/import', 'wiki-import', () => import('@/pages/WikiImportPage.vue')),
  wikiPage('/forum', 'wiki-forum', () => import('@/pages/ForumPage.vue')),
  wikiPage('/suggestions', 'wiki-suggestions', () => import('@/pages/SuggestionsPage.vue')),
  wikiPage('', 'wiki-home', () => import('@/pages/WikiPage.vue')),
  wikiPage('/:noteSlug', 'wiki-note', () => import('@/pages/WikiPage.vue')),
]

export const routes = [...appRoutes, ...wikiRoutes]
