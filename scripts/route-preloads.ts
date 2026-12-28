import type { IndexHtmlTransformContext } from 'vite'

/** Start route downloads while the app boots. Only the global stylesheet is applied eagerly. */
export function routePreloads(bundle: IndexHtmlTransformContext['bundle'], base: string, earlyShell = false) {
  if (!bundle) return ''

  const chunks = Object.values(bundle)
  function collect(name: string, files: Set<string>) {
    const chunk = bundle?.[name]
    if (!chunk || chunk.type !== 'chunk' || files.has(name)) return
    files.add(name)
    for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css)
    for (const dependency of chunk.imports) collect(dependency, files)
  }

  // Vite already emits links for the entry's static dependencies.
  const eager = new Set<string>()
  for (const chunk of chunks) {
    if (chunk.type === 'chunk' && chunk.isEntry) collect(chunk.fileName, eager)
  }

  function assets(...entries: string[]) {
    const files = new Set<string>()
    for (const entry of entries) {
      const chunk = chunks.find((item) =>
        item.type === 'chunk' && (item.facadeModuleId?.endsWith(entry) || item.moduleIds.some(id => id.endsWith(entry))),
      )
      if (chunk) collect(chunk.fileName, files)
    }
    return [...files].filter((file) => !eager.has(file))
  }

  // Use the emitted graph, including shared chunks, but leave dynamic imports lazy.
  const data = JSON.stringify({
    base,
    earlyShell,
    shell: assets('/src/main.ts'),
    reader: assets('/lib/atproto/public-agent.ts', '/pages/WikiPage.vue'),
    history: assets('/lib/atproto/public-agent.ts', '/pages/HistoryPage.vue'),
    directory: assets('/pages/BrowseWikisPage.vue'),
  }).replaceAll('<', '\\u003c')
  return `<script>
    (() => {
      const { base, earlyShell, shell, reader, history, directory } = ${data}
      function route() {
        if (!location.pathname.startsWith(base) || new URLSearchParams(location.search).has('at')) return
        const path = location.pathname.slice(base.length).replace(/\\/$/, '')
        if (path === 'wikis' || path === 'explore') return directory
        const [owner, wiki, page, extra, tail] = path.split('/')
        if (!/^(?:@|%40).+/.test(owner) || !wiki || tail !== undefined || page === '') return
        if (/^(settings|versions|recent|search|forum|suggestions)$/i.test(page)) return
        if (extra !== undefined && extra !== 'history') return
        return extra ? history : reader
      }
      const files = route()
      const reading = files === reader || files === history
      for (const file of new Set([...shell, ...(files || [])])) {
        // Bulk reads leave enough room to download the shell alongside identity.
        if (reading && !(earlyShell && files === reader) && file.includes('/app-shell-') && file.endsWith('.js')) continue
        const link = document.createElement('link')
        link.rel = file.endsWith('.css') ? 'preload' : 'modulepreload'
        if (file.includes('/app-shell-') && file.endsWith('.css')) link.rel = 'stylesheet'
        if (link.rel === 'preload') link.as = 'style'
        if (file.includes('/public-sdk-')) link.fetchPriority = 'high'
        // Give the SDK the first transfer slot. The boot module activates
        // article preloads as soon as the guest lookup has been dispatched.
        if (reading && file.includes('/reader-') && file.endsWith('.js')) {
          link.removeAttribute('rel')
          link.dataset.readerPreload = ''
        }
        link.crossOrigin = ''
        link.href = base + file
        document.head.append(link)
      }
    })()
  </script>`
}
