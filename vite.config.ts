import { publicReadSchemas } from './scripts/public-read-schemas.ts'
import { build, defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Plugin } from 'vite'
// The OAuth scope has one home. client-metadata.json is generated from it below
// so the served document and the app can never drift apart.
import { OAUTH_SCOPE } from './src/lib/lichen/collections.ts'
import { offlineAssets } from './scripts/offline-assets.ts'
import { routePreloads } from './scripts/route-preloads.ts'
import { staticPagesPlugin } from './scripts/static-pages.ts'
import { NON_CUSTOM_WIKI_HOST } from './src/lib/wiki-hosts.ts'

// Dropbox-synced node_modules makes Vite's dep optimizer hang (white screen).
const viteCacheDir = join(tmpdir(), 'pcktwiki-vite')
const offlineFiles = new Set<string>()
const projectRoot = import.meta.dirname

/**
 * Where this build will be served from. Everything origin- or path-dependent
 * (Vite's base, the PWA manifest, the OAuth client id, CNAME) is derived from
 * this single value so a fork only has to answer one question: what URL is it?
 *
 * Unset means the canonical deployment. Forks set VITE_SITE_URL — either a
 * custom domain (https://my.wiki/) or a GitHub Pages project page
 * (https://user.github.io/repo/), which is served under a subpath.
 */
const DEFAULT_SITE_URL = 'https://pckt.wiki/'

// Both real environment variables and a local .env file, so `VITE_SITE_URL=… npm
// run build` and a checked-out .env behave the same. See .env.example.
const siteEnv = loadEnv(process.env.NODE_ENV || 'production', process.cwd(), '')

function resolveSiteUrl(): URL {
  const raw = siteEnv.VITE_SITE_URL?.trim() || DEFAULT_SITE_URL

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`VITE_SITE_URL must be an absolute URL (got: ${raw})`)
  }

  // The PDS fetches the client id over the network and refuses anything else.
  if (url.protocol !== 'https:') {
    throw new Error(`VITE_SITE_URL must use https:// — AT Protocol OAuth rejects ${url.protocol}//`)
  }

  url.hash = ''
  url.search = ''
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}

const siteUrl = resolveSiteUrl()
/** Shown on the PDS consent screen, so a fork should say who it is. */
const siteName =
  siteEnv.SITE_NAME?.trim() || (siteUrl.href === DEFAULT_SITE_URL ? 'pckt.wiki' : siteUrl.host)
/** Always starts and ends with '/': '/' for a domain, '/repo/' for a project page. */
const base = siteUrl.pathname
const clientId = `${siteUrl.href}client-metadata.json`

/**
 * Additional origins that may finish an OAuth sign-in — a custom-domain handle
 * proxied to this deployment (`https://joyboy.wiki/`). Every redirect URI must
 * appear in client-metadata.json or the PDS rejects the request.
 */
const extraRedirectUris = (siteEnv.VITE_OAUTH_REDIRECT_URIS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => {
    const url = new URL(value)
    if (url.protocol !== 'https:') {
      throw new Error(`VITE_OAUTH_REDIRECT_URIS must use https:// (got: ${value})`)
    }
    url.hash = ''
    url.search = ''
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    return url.href
  })
const redirectUris = [...new Set([
  siteUrl.href,
  ...extraRedirectUris,
  ...(extraRedirectUris.includes('https://joyboy.wiki/') ? ['https://www.joyboy.wiki/'] : []),
])]
const hasCommerce = Boolean(siteEnv.VITE_DONATIONS_API_URL?.trim())

/**
 * A custom domain needs a CNAME file; *.github.io does not (and writing one
 * there would fight the repository's own Pages settings).
 */
function resolveCname(): string | null {
  if (siteEnv.SITE_CNAME === '0') return null
  if (siteEnv.SITE_CNAME) return siteEnv.SITE_CNAME.trim()
  if (siteUrl.hostname.endsWith('.github.io')) return null
  return siteUrl.hostname
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function siteConfigPlugin(): Plugin {
  let isBuild = false

  return {
    name: 'site-config',
    configResolved(config) {
      isBuild = config.command === 'build'
    },
    // Emitted during buildStart rather than committed to the repo: the document
    // has to name the URL it is actually served from, which only this build
    // knows. Emitting this early also puts it in the bundle before the PWA
    // plugin builds its precache manifest.
    buildStart() {
      if (!isBuild) return

      const metadata = {
        client_id: clientId,
        client_name: siteName,
        client_uri: siteUrl.href,
        logo_uri: `${siteUrl.href}android-chrome-512x512.png`,
        policy_uri: new URL('privacy/', siteUrl).href,
        redirect_uris: redirectUris,
        scope: OAUTH_SCOPE,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: 'web',
        dpop_bound_access_tokens: true,
      }

      this.emitFile({
        type: 'asset',
        fileName: 'client-metadata.json',
        source: `${JSON.stringify(metadata, null, 2)}\n`,
      })

      const cname = resolveCname()
      if (cname) {
        this.emitFile({ type: 'asset', fileName: 'CNAME', source: `${cname}\n` })
      }

      console.log(`[site-config] building for ${siteUrl.href} (base ${base})`)
    },
    transformIndexHtml: {
      // After Vite's own HTML asset handling, so it never sees (and warns about)
      // an already-based path.
      order: 'post',
      handler(html, { bundle }) {
        return html
          .replaceAll('%SITE_URL%', siteUrl.href)
          .replace('%SITE_HOSTNAME%', () => JSON.stringify(siteUrl.hostname.replace(/^www\./, '')))
          .replace('%NON_CUSTOM_WIKI_HOST%', () => JSON.stringify(NON_CUSTOM_WIKI_HOST.source))
          .replaceAll('%BASE_URL%', base)
          .replace('<!-- route-preloads -->', () => routePreloads(bundle, base, siteEnv.VITE_WIKI_BULK === '1'))
      },
    },
  }
}

/**
 * Dev-only: point identity resolution at a local mock PDS so a local preview
 * can serve draft records. Enabled by setting VITE_DEV_MOCK_PDS to the mock's
 * base URL (e.g. http://127.0.0.1:8790). Everything the app reads (wiki, notes,
 * revisions, blobs) then comes from that server; only the two identity hops for
 * the mock's own account — handle → DID (public.api.bsky.app) and DID → PDS
 * (plc.directory) — are redirected by the injected bootstrap. The mock's DID
 * and handle are read from its own /did.json at server start: redirecting
 * lookups for any OTHER identity would resolve every DID doc on the network to
 * the mock, poisoning the handle/DID caches until a random user's profile
 * (avatar and bio included) is painted onto the preview.
 */
function mockPdsPlugin(): Plugin {
  const mockUrl = siteEnv.VITE_DEV_MOCK_PDS?.trim()
  if (!mockUrl) return { name: 'mock-pds-disabled' }

  type MockIdentity = { did: string; handle: string | null }
  let identity: MockIdentity | null = null
  let identityPromise: Promise<MockIdentity | null> | null = null

  function loadIdentity(): Promise<MockIdentity | null> {
    if (identity) return Promise.resolve(identity)
    if (!identityPromise) {
      identityPromise = (async () => {
        try {
          const response = await fetch(`${mockUrl}/did.json`, {
            signal: AbortSignal.timeout(5_000),
          })
          if (!response.ok) return null
          const doc = (await response.json()) as { id?: string; alsoKnownAs?: string[] }
          if (!doc.id) return null
          const alias = doc.alsoKnownAs?.find((entry) => entry.startsWith('at://'))
          identity = {
            did: doc.id,
            handle: alias ? alias.slice('at://'.length).toLowerCase() : null,
          }
          return identity
        } catch {
          return null
        }
      })()
    }
    return identityPromise
  }

  return {
    name: 'mock-pds',
    transformIndexHtml: {
      order: 'pre',
      handler: async (html) => {
        const mock = await loadIdentity()
        // Mock unreachable: no redirect, the app just talks to the real network.
        if (!mock) return html

        const bootstrap = `<script>(function () {
  var MOCK = ${JSON.stringify(mockUrl)}
  var DID = ${JSON.stringify(mock.did)}
  var HANDLE = ${JSON.stringify(mock.handle ?? '')}
  var orig = window.fetch.bind(window)
  window.fetch = function (input, init) {
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || ''
      if (url.indexOf('https://plc.directory/') === 0) {
        // Only the mock's own document lives here; every other DID resolves
        // against the real directory.
        var asked = decodeURIComponent(url.slice('https://plc.directory/'.length).split(/[?#]/)[0])
        if (asked === DID) return orig(MOCK + '/did.json', init)
        return orig(input, init)
      }
      if (HANDLE && url.indexOf('com.atproto.identity.resolveHandle') !== -1) {
        var match = /[?&]handle=([^&]+)/.exec(url)
        var handle = match ? decodeURIComponent(match[1]).replace(/^@/, '').toLowerCase() : ''
        if (handle === HANDLE) {
          return orig(MOCK + '/xrpc/com.atproto.identity.resolveHandle?handle=' + encodeURIComponent(HANDLE), init)
        }
        return orig(input, init)
      }
    } catch (e) {}
    return orig(input, init)
  }
  console.info('[mock-pds] dev reads for ' + HANDLE + ' served from ' + MOCK)
})()</script>`
        return html.replace('<head>', '<head>\n    ' + bootstrap)
      },
    },
  }
}

function guestFeedSnapshotPlugin(): Plugin {
  let root = process.cwd()

  return {
    name: 'guest-feed-snapshot',
    // Snapshot generation fetches the network and can block startup for minutes.
    apply: 'build',
    configResolved(config) {
      root = config.root
    },
    async buildStart() {
      if (process.env.REFRESH_GUEST_FEED_SNAPSHOT !== '1' || process.env.SKIP_GUEST_FEED_SNAPSHOT === '1') return

      const outPath = resolve(root, 'public/guest-feed-snapshot.json')
      if (existsSync(outPath)) {
        try {
          const existing = JSON.parse(readFileSync(outPath, 'utf8')) as { fetchedAt?: string }
          const age = Date.now() - Date.parse(existing.fetchedAt ?? '')
          if (!Number.isNaN(age) && age < 30 * 60 * 1000) {
            console.log('[guest-feed-snapshot] reusing recent public/guest-feed-snapshot.json')
            return
          }
        } catch {
          // Regenerate below.
        }
      }

      const snapshotTimeoutMs = 120_000
      let server: Awaited<ReturnType<(typeof import('vite'))['createServer']>> | null = null
      let timeout: ReturnType<typeof setTimeout> | undefined

      try {
        const { createServer } = await import('vite')
        server = await createServer({
          configFile: resolve(projectRoot, 'vite.snapshot.config.ts'),
          root,
          logLevel: 'error',
        })
        const mod = (await server.ssrLoadModule('/src/lib/lichen/guest-feed.ts')) as {
          fetchGuestFeedCore: () => Promise<unknown>
          buildGuestFeedSnapshot: (core: unknown, network: unknown[], degraded: boolean) => unknown
        }

        const core = await Promise.race([
          mod.fetchGuestFeedCore(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('guest feed snapshot timed out')), snapshotTimeoutMs)
          }),
        ])
        const snapshot = mod.buildGuestFeedSnapshot(core, [], false)

        writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
        console.log('[guest-feed-snapshot] wrote public/guest-feed-snapshot.json')
      } catch (error) {
        console.warn('[guest-feed-snapshot] skipped:', error)
      } finally {
        clearTimeout(timeout)
        await server?.close()
      }
    },
  }
}

export default defineConfig({
  base,
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'public-sdk', test: /\/src\/lib\/atproto\/public-agent\.ts$/, priority: 25 },
            { name: 'initial-read', test: /\/src\/lib\/atproto\/initial-read\.ts$/, priority: 30 },
            // Keep the shared app dependencies together before grouping reader helpers.
            { name: 'app-shell', test: /\/src\/main\.ts$/, priority: 20 },
            // Avoid making directory and discovery pages import the article UI.
            {
              name: 'shared-wiki',
              priority: 14,
              test: /\/src\/(?:data\/featured-wikis|lib\/(?:atproto\/wiki-loader|lichen\/(?:load-public-wiki|public-article|featured-wiki-loader|search)|reading|export\/download|notifications|bluesky-prefs|wiki-dock))\.ts$/,
            },
            { name: 'reader', test: /\/src\/pages\/WikiPage\.vue$/, priority: 10 },
            {
              name: 'wiki-tools',
              priority: 12,
              test: /\/src\/lib\/(?:lichen\/(?:categories|maintenance|timeline|templates|sidebar-order|map-fog|map-progress|bookmark-sync|member-requests|fork-discovery)|pckt-records)\.ts$/,
            },
          ],
        },
      },
    },
  },
  define: {
    __PUBLIC_READ__: JSON.stringify(publicReadSchemas),
    __HANDLE_QUERY__: JSON.stringify({ method: publicReadSchemas.methods.resolveHandle, labelers: publicReadSchemas.labelers }),
    // Read by src/lib/config.ts so the app's OAuth client id is the same string
    // the emitted client-metadata.json advertises.
    __SITE_URL__: JSON.stringify(siteUrl.href),
    __OAUTH_REDIRECT_URIS__: JSON.stringify(redirectUris),
  },
  // Keep Vite caches on a local disk, not Dropbox.
  cacheDir: viteCacheDir,
  optimizeDeps: {
    // Prefer a local node_modules (symlink out of Dropbox). Dropbox-synced
    // node_modules hangs Vite's dep crawler; if you must keep deps in Dropbox,
    // set noDiscovery: true and explicitly include CJS packages below.
    include: [
      '@codemirror/lang-markdown',
      'diff-match-patch',
      'core-js/es/symbol/dispose.js',
      'core-js/es/symbol/async-dispose.js',
    ],
    // Silkdown must share the app's CodeMirror instance. Prebundling it pulls
    // nested @codemirror copies from silkdown-monorepo and breaks live preview.
    exclude: ['@silkdown/core', 'silkdown-monorepo'],
  },
  server: {
    // AT Protocol OAuth loopback requires 127.0.0.1 (not localhost/::1).
    host: '127.0.0.1',
    port: 5173,
    fs: {
      // node_modules is often symlinked to a local cache outside the Dropbox project root.
      allow: [
        projectRoot,
        viteCacheDir,
        resolve(process.env.HOME ?? '', 'Library/Caches/pcktwiki'),
      ],
    },
  },
  plugins: [
    vue(),
    siteConfigPlugin(),
    mockPdsPlugin(),
    guestFeedSnapshotPlugin(),
    staticPagesPlugin(siteUrl, hasCommerce),
    offlineAssets(offlineFiles),
    {
      name: 'anonymous-embed',
      apply: 'build',
      // Shared entry chunks can execute the application and its session
      // restoration inside a third-party iframe. Keep its entry independent.
      async writeBundle(output) {
        await build({
          configFile: false, base, logLevel: 'error', publicDir: false,
          resolve: { alias: { '@': resolve(projectRoot, 'src') } },
          define: {
            __PUBLIC_READ__: JSON.stringify(publicReadSchemas),
            __SITE_URL__: JSON.stringify(siteUrl.href),
            __OAUTH_REDIRECT_URIS__: '[]',
          },
          build: {
            outDir: output.dir, emptyOutDir: false,
            rolldownOptions: { input: resolve(projectRoot, 'embed.html') },
          },
        })
      },
    },
    VitePWA({
      devOptions: {
        enabled: false,
      },
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: [
        'favicon-16x16.png',
        'favicon-32x32.png',
        'apple-touch-icon.png',
        'android-chrome-192x192.png',
        'android-chrome-512x512.png',
      ],
      manifest: {
        name: 'pckt.wiki',
        short_name: 'pckt',
        description: 'Your personal wiki on the open social web',
        theme_color: '#ff5d5b',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait-primary',
        scope: base,
        start_url: base,
        categories: ['productivity', 'social'],
        icons: [
          {
            src: `${base}favicon-16x16.png`,
            sizes: '16x16',
            type: 'image/png',
          },
          {
            src: `${base}favicon-32x32.png`,
            sizes: '32x32',
            type: 'image/png',
          },
          {
            src: `${base}android-chrome-192x192.png`,
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: `${base}android-chrome-512x512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // Keep the app entry available offline after updating the AT Protocol SDK.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        globPatterns: ['assets/**/*.{js,css}', 'index.html', '*.svg', '*.woff2', 'fonts/legible/*.woff2', 'manifest.webmanifest'],
        manifestTransforms: [async (entries) => {
          if (!offlineFiles.size) throw new Error('Missing offline dependency graph')
          return { manifest: entries.filter(({ url }) => !url.startsWith('assets/') || offlineFiles.has(url)), warnings: [] }
        }],
        globIgnores: ['**/node_modules/**/*', 'fonts/allo/*.woff2', 'wiki-directory-snapshot.json'],
        navigateFallback: `${base}index.html`,
        // The PDS fetches this document directly; it must never be answered
        // with the app shell.
        navigateFallbackDenylist: [
          new RegExp(`^${escapeRegExp(base)}(?:embed\\.html|client-metadata\\.json|store/thanks/?)(?:\\?|$)`),
        ],
        runtimeCaching: [
          {
            // Optional pages, syntax highlighting and the map are cached on first use.
            urlPattern: ({ sameOrigin, url }) => sameOrigin && (/\/assets\/[^/]+-[\w-]{8,}\.(js|css)$/.test(url.pathname)),
            handler: 'CacheFirst',
            options: { cacheName: 'optional-assets', expiration: { maxEntries: 250, maxAgeSeconds: 2592000 } },
          },
          {
            urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.endsWith('/ow-map.webp'),
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'map-image' },
          },
          {
            urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.endsWith('/fonts/allo/AlloVariable.woff2'),
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'allo-font' },
          },
          {
            urlPattern: /^https:\/\/plc\.directory\//i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'plc-directory',
              expiration: { maxEntries: 200, maxAgeSeconds: 86_400 },
            },
          },
          {
            urlPattern: /^https:\/\/public\.api\.bsky\.app\//i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'bsky-public-api',
              expiration: { maxEntries: 120, maxAgeSeconds: 3_600 },
            },
          },
          {
            // Avatars/media from Bluesky's CDN (versioned URLs, immutable).
            urlPattern: /^https:\/\/cdn\.bsky\.app\/img\//i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bsky-cdn-images',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 300, maxAgeSeconds: 2_592_000 },
            },
          },
          {
            urlPattern: /^https:\/\/constellation\.microcosm\.blue\//i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'constellation',
              expiration: { maxEntries: 100, maxAgeSeconds: 600 },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.includes('/xrpc/com.atproto.repo.'),
            // Reloads should see the links and articles the owner just saved.
            handler: 'NetworkFirst',
            options: {
              cacheName: 'atproto-repo-reads',
              fetchOptions: { cache: 'no-cache' },
              expiration: { maxEntries: 400, maxAgeSeconds: 1_800 },
            },
          },
          {
            // Wiki media is immutable by CID: the same URL always returns the
            // same bytes, so CacheFirst is forever-correct. PDSes send
            // `cache-control: private`, which makes the browser refetch on
            // every refresh — this cache is what stops that. 600 entries /
            // 180 days holds a media-heavy wiki's whole library.
            urlPattern: ({ url }) => url.pathname.includes('/xrpc/com.atproto.sync.getBlob'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'atproto-blobs',
              cacheableResponse: { statuses: [0, 200] },
              expiration: {
                maxEntries: 600,
                maxAgeSeconds: 15_552_000,
              },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    // One CodeMirror identity — Silkdown decorations break with duplicates.
    dedupe: [
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/commands',
      '@codemirror/language',
      '@codemirror/lang-markdown',
      '@codemirror/language-data',
      '@lezer/common',
      '@lezer/highlight',
      '@lezer/markdown',
    ],
    alias: [
      {
        find: '@silkdown/core/theme.css',
        replacement: resolve(
          projectRoot,
          'node_modules/silkdown-monorepo/packages/core/dist/theme.css',
        ),
      },
      {
        find: '@silkdown/core',
        replacement: resolve(
          projectRoot,
          'node_modules/silkdown-monorepo/packages/core/dist/index.js',
        ),
      },
      {
        find: '@',
        replacement: resolve(projectRoot, 'src'),
      },
    ],
  },
})
