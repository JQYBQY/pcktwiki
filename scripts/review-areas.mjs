export const reviewAreas = [
  {
    id: 'identity', name: 'Accounts and protocol', protected: true,
    paths: ['packages/atproto/**', 'scripts/public-read-schemas.ts', 'src/lib/pckt-records.ts', 'lexicons/**', 'src/lib/atproto/**', 'src/stores/auth.ts', 'src/lib/config.ts'],
    verify: 'OAuth callbacks, verified identity, repo records, and lexicon fields',
  },
  {
    id: 'wiki', name: 'Wiki reading and history', protected: true,
    paths: ['src/lib/lichen/**', 'src/lib/reader-markdown*', 'src/composables/useWikiRoute.ts', 'src/lib/offline-queue.ts', 'src/lib/offline/wiki-store.ts', 'src/lib/offline/wiki-write.worker.ts', 'scripts/build-wiki-mirror.mjs', 'scripts/wiki-bulk-server.mjs', 'scripts/wiki-reader.mjs', 'scripts/wiki-agent.mjs', 'src/stores/lichen*', 'src/components/ForkSyncPanel.vue', 'src/components/WikisLikeThis.vue', 'src/components/WikiNav.vue', 'src/components/WikiPortal.vue', 'src/components/RecentChangesList.vue', 'src/components/MarkdownRenderer.vue', 'src/pages/WikiPage.vue', 'src/pages/*History*', 'src/pages/MaintenancePage.vue', 'src/pages/SuggestionsPage.vue', 'src/pages/*Changes*', 'src/pages/CategoryPage.vue', 'src/pages/GraphPage.vue', 'src/pages/SearchPage.vue', 'src/pages/TimelinePage.vue', 'src/pages/WikiVersionsPage.vue', 'src/composables/useWikiRoute.ts'],
    verify: 'Public and unlisted wikis, revision chains, redirects, and history',
  },
  {
    id: 'editor', name: 'Editing and local drafts', protected: true,
    paths: ['src/components/*Editor*', 'src/components/WikiToolbar*.vue', 'src/lib/block-drag.ts', 'src/lib/wiki-dom-picker.ts', 'src/components/editor/**', 'src/components/WikiEdit*.vue', 'src/components/WikiDomPickerOverlay.vue', 'src/components/WikiCreateFields.vue', 'src/components/WikiHeaderLinks.vue', 'src/components/NoteContent.vue', 'src/composables/useCreateWiki.ts', 'src/composables/useDeleteWikiArticle.ts', 'src/composables/useWikiEditMode.ts', 'src/composables/useEditorDraft*.ts', 'src/lib/editor*/**', 'src/lib/editor-*.ts', 'src/lib/silkdown-*.ts', 'src/lib/offline/**', 'src/pages/EditPage.vue', 'src/pages/DraftWikiPage.vue', 'src/pages/CreateWikiPage.vue', 'vendor/**', 'vendor-src/**'],
    verify: 'Both editors, offline drafts, undo, attachments, and publishing',
  },
  {
    id: 'formats', name: 'Import and export', protected: true,
    paths: ['packages/wiki/**', 'src/lib/export/**', 'src/lib/import/**', 'src/pages/WikiImportPage.vue'],
    verify: 'Markdown, Obsidian, Kiwix ZIM, Wikipedia, and existing backups',
  },
  {
    id: 'discovery', name: 'Discovery and backlinks',
    paths: ['src/lib/constellation/**', 'src/components/BacklinksPanel.vue', 'src/components/ArticleKnowledgeGraph.vue', 'src/composables/useGuestFeed.ts', 'src/composables/useGlobalWikiSearch*.ts', 'src/lib/lichen/wiki-directory*.ts', 'scripts/build-directory-snapshot.mjs', 'src/lib/http-retry.ts', 'src/lib/concurrency.ts', 'src/lib/lichen/*search*.ts', 'src/pages/BrowseWikisPage.vue', 'src/data/**'],
    verify: 'Directory results, backlink paths and cursors, and request budgets',
  },
  {
    id: 'publishing', name: 'Blogs and social publishing',
    paths: ['packages/publishing/**', 'src/lib/standardsite/**', 'src/lib/blog-sync.ts', 'src/pages/*Blog*.vue', 'src/components/*Blog*.vue'],
    verify: 'Standard.site publications and documents, follows, and post links',
  },
  {
    id: 'tangled', name: 'Tangled and Git sync', protected: true,
    paths: ['src/lib/tangled*.ts', 'src/pages/TangledReposPage.vue', 'scripts/tangled-sync*', 'scripts/tangled-sync/**', 'docs/tangled-wiki-sync.md'],
    verify: 'Public repo browsing, verified pushes, conflict handling, and retry recovery',
  },
  {
    id: 'commerce', name: 'Payments and fulfillment', protected: true,
    paths: ['worker/**', 'src/lib/donations*.ts', 'src/lib/store.ts', 'src/components/donations/**', 'src/pages/Store*.vue', 'src/pages/DonatePage.vue'],
    verify: 'Stripe mode, payment returns, shipping, downloads, and Printful jobs',
  },
  {
    id: 'shell', name: 'Navigation and themes',
    paths: ['src/App.vue', 'src/main.ts', 'src/boot.ts', 'src/router/**', 'src/components/AppHeader.vue', 'src/components/HeaderProfileMenu.vue', 'src/components/landing/**', 'src/components/settings/DockButtonsSettings.vue', 'src/assets/**', 'src/pages/LearnPage.vue', 'src/composables/use*Keyboard*.ts', 'src/composables/useMediaQuery.ts', 'src/lib/keyboard-*.ts', 'src/styles/**', 'src/lib/theme.ts', 'src/pages/LandingPage.vue', 'src/pages/DashboardPage.vue', 'src/pages/HandlePathRedirect.vue'],
    verify: 'Saved URLs, keyboard navigation, visual themes, and deep links',
  },
  {
    id: 'hosting', name: 'Hosting and deployment', protected: true,
    paths: ['.github/**', 'infra/**', 'vite.config.ts', 'scripts/route-preloads.ts', 'index.html', '.env.example', 'src/env.d.ts', 'src/lib/host-routing*'],
    verify: 'Production base path, custom domains, static routes, and OAuth metadata',
  },
  {
    id: 'verification', name: 'Verification and tooling',
    paths: ['e2e/**', 'e2e.config.ts', 'scripts/review-*.mjs', 'scripts/verify-*.mjs', 'docs/verification.md', '.codex/**', 'package*.json', 'vitest.config.ts', 'tsconfig*.json', 'AGENTS.md', 'README.md', '.gitignore'],
    verify: 'Build, unit tests, browser coverage, and developer integrations',
  },
]
