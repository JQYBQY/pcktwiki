import type { IndexHtmlTransformContext } from 'vite'

/** Start route downloads while the app boots. Never execute the route or apply its styles here. */
export function routePreloads(bundle: IndexHtmlTransformContext['bundle'], base: string) {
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
        item.type === 'chunk' && item.facadeModuleId?.endsWith(entry),
      )
      if (chunk) collect(chunk.fileName, files)
    }
    return [...files].filter((file) => !eager.has(file))
  }

  // Use the emitted graph, including shared chunks, but leave dynamic imports lazy.
  const data = JSON.stringify({
    base,
    reader: assets('/lib/atproto/public-agent.ts', '/pages/WikiPage.vue'),
    directory: assets('/pages/BrowseWikisPage.vue'),
  }).replaceAll('<', '\\u003c')
  return `<script>
    (() => {
      const { base, reader, directory } = ${data}
      if (!location.pathname.startsWith(base) || new URLSearchParams(location.search).has('at')) return
      const path = location.pathname.slice(base.length).replace(/\\/$/, '')
      let files
      if (path === 'wikis' || path === 'explore') files = directory
      else {
        const [owner, wiki, page, extra] = path.split('/')
        if (!/^(?:@|%40).+/.test(owner) || !wiki || extra !== undefined || page === '') return
        if (/^(settings|versions|recent|search|forum|suggestions)$/i.test(page)) return
        files = reader
      }
      for (const file of files) {
        const link = document.createElement('link')
        link.rel = file.endsWith('.css') ? 'preload' : 'modulepreload'
        if (link.rel === 'preload') link.as = 'style'
        link.crossOrigin = ''
        link.href = base + file
        document.head.append(link)
      }
    })()
  </script>`
}
