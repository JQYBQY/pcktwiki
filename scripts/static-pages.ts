import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

const pages = [
  { path: 'learn', title: 'Learn', description: 'Learn how to build and publish a wiki.' },
  { path: 'wikis', title: 'Browse wikis', description: 'Discover public wikis on the open social web.' },
  { path: 'repos', title: 'Tangled repositories', description: 'Find and browse public Tangled Git repositories.' },
  { path: 'blogs/write', title: 'Write a blog post', description: 'Publish a blog post from your AT Protocol account.', private: true },
  { path: 'faq', title: 'Frequently asked questions', description: 'Answers about pckt.wiki and AT Protocol.' },
  { path: 'privacy', title: 'Privacy', description: 'How pckt.wiki handles wiki data, donations, and orders.' },
  { path: 'donate', title: 'Donate', description: 'Support pckt.wiki with a one-time or monthly donation.', commerce: true },
  { path: 'store', title: 'Store', description: 'Merch and digital goods from pckt.wiki.', commerce: true },
  { path: 'store/help', title: 'Order help', description: 'Shipping, tracking, and downloads for store orders.', commerce: true },
  { path: 'store/thanks', title: 'Your order', description: 'Check your store order.', commerce: true, private: true },
]

function escapeMarkup(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function staticPagesPlugin(siteUrl: URL, hasCommerce: boolean): Plugin {
  const enabledPages = pages.filter((page) => !page.commerce || hasCommerce)
  const pageUrl = (path: string) => new URL(`${path}/`, siteUrl).href
  let outDir = ''

  return {
    name: 'static-pages',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    generateBundle() {
      const sitemapUrl = new URL('sitemap.xml', siteUrl).href
      const urls = [siteUrl.href, ...enabledPages.filter((page) => !page.private).map((page) => pageUrl(page.path))]
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
          + urls.map((url) => `  <url><loc>${escapeMarkup(url)}</loc></url>`).join('\n') + '\n</urlset>\n',
      })
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\nSitemap: ${sitemapUrl}\n`,
      })
    },
    writeBundle() {
      const indexPath = join(outDir, 'index.html')
      if (!existsSync(indexPath)) return
      const shell = readFileSync(indexPath, 'utf8')
      writeFileSync(join(outDir, '404.html'), shell)
      for (const page of enabledPages) {
        const directory = join(outDir, page.path)
        mkdirSync(directory, { recursive: true })
        const url = escapeMarkup(pageUrl(page.path))
        const title = `${escapeMarkup(page.title)} | pckt.wiki`
        const description = escapeMarkup(page.description)
        const pageMeta = page.private
          ? '<meta name="robots" content="noindex, nofollow" /><meta name="referrer" content="no-referrer" />'
          : `<link rel="canonical" href="${url}" /><meta property="og:url" content="${url}" />`
        const html = shell
          .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
          .replace(/(<meta property="og:title" content=")[^"]+/, `$1${title}`)
          .replace(/(<meta (?:name|property)="(?:og:)?description" content=")[^"]+/g, `$1${description}`)
          .replace('</head>', `${pageMeta}\n  </head>`)
        writeFileSync(join(directory, 'index.html'), html)
      }
    },
  }
}
