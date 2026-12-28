import { warmReader } from './lib/atproto/initial-read'

// Match only canonical paths for a guest's first direct wiki visit.
if (import.meta.env.PROD && navigator.onLine && !location.search && location.pathname.startsWith(import.meta.env.BASE_URL)) {
  const route = location.pathname.slice(import.meta.env.BASE_URL.length)
  const match = /^@([a-z0-9.-]+)\/([a-z0-9_~.:-]+)(?:\/([^/]+)(\/history)?)?\/?$/i.exec(route)
  if (match && !/^(settings|versions|recent|search|forum|suggestions)$/i.test(match[3] ?? '')) {
    try {
      if (!localStorage.getItem('pckt.wiki.sessionSub') && !localStorage.getItem('@@atproto/oauth-client-browser(sub)')) {
        void warmReader(match[1]!, match[2]!, !!match[4]).catch(() => {})
      }
    } catch { /* Storage is optional. */ }
  }
}

void import('./main')

for (const file of document.querySelectorAll<HTMLLinkElement>('link[data-reader-preload]')) {
  file.rel = 'modulepreload'
}
