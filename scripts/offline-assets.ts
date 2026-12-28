import type { Plugin } from 'vite'

// Follow static imports (and their CSS) instead of guessing which hashed
// dependencies the offline reader, drafts and authenticated editor require.
export function offlineAssets(files: Set<string>): Plugin {
  return {
    name: 'offline-assets',
    enforce: 'post',
    generateBundle(_, bundle) {
      files.clear()
      function add(name: string) {
        if (files.has(name)) return
        files.add(name)
        const chunk = bundle[name]
        if (chunk?.type !== 'chunk') return
        for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css)
        for (const dependency of chunk.imports) add(dependency)
      }
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        if (chunk.isEntry || chunk.fileName.startsWith('assets/app-shell-') ||
          /^assets\/(?:modulepreload-polyfill|rolldown-runtime)-/.test(chunk.fileName) ||
          chunk.moduleIds.some(id =>
            /\/src\/(?:main\.ts|lib\/(?:markdown|article-text)\.ts|lib\/atproto\/public-agent\.ts|pages\/(?:Wiki|History|Edit|CreateWiki|DraftWiki|Library|Landing|Settings|Maintenance|Search|Category|Graph|Map|Timeline|RecentChanges)Page\.vue|components\/(?:CommandPalette|OfflineBanner|ReadingShelf|WikiEditor|WikiMarkdownEditor|HeaderProfileMenu|WikiEditFontSelect|WikiHeaderImageEditor|WikiThemeRegionOverlay)\.vue)$/.test(id) ||
            /\/@atproto\/(?:api|oauth-client-browser)\/dist\/index\.js$/.test(id))) add(chunk.fileName)
      }
    },
  }
}
