const NON_WIKI_ROOTS = new Set([
  'api', 'assets', 'brand-assets', 'fonts', 'vendor',
  'learn', 'wikis', 'explore', 'repos', 'faq', 'donate', 'store', 'privacy',
  'search', 'library', 'feed', 'draft', 'dashboard', 'wiki', 'dock-button', 'blogs',
])

export function isCanonicalWikiPath(path) {
  return /^\/(?:@|%40)[^/]+\/[^/]+(?:\/|$)/i.test(path) || /^\/by\/[^/]+(?:\/|$)/i.test(path)
}

export function isHandleWikiPath(path) {
  if (isCanonicalWikiPath(path)) return true
  const root = path.split('/')[1]?.toLowerCase() || ''
  return /^[a-z0-9][a-z0-9-]*$/.test(root) && !NON_WIKI_ROOTS.has(root)
}
