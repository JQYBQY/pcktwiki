/** Apex domains that serve username subdomains. */
export const SUBDOMAIN_ROOTS = ['allour.wiki', 'pckt.wiki']

/** Preview origins that are never a custom-domain handle. */
const NON_HANDLE_SUFFIXES = [
  '.github.io',
  '.pages.dev',
  '.workers.dev',
  '.vercel.app',
  '.netlify.app',
  '.onrender.com',
  '.fly.dev',
  '.local',
]

// Also injected into the HTML so tab titles and router behavior agree before Vue starts.
export const NON_CUSTOM_WIKI_HOST = new RegExp([
  String.raw`^[^.]*$|:|^(?:\d{1,3}\.){3}\d{1,3}$`,
  ...SUBDOMAIN_ROOTS.map((root) => `(?:^|\\.)${root.replaceAll('.', '\\.')}$`),
  ...NON_HANDLE_SUFFIXES.map((suffix) => `${suffix.replaceAll('.', '\\.')}$`),
].join('|'))
