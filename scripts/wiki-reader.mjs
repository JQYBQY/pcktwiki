import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

// Load the app's record readers and revision replay without starting an HTTP server.
export async function loadWikiReader() {
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: fileURLToPath(new URL('../vite.snapshot.config.ts', import.meta.url)),
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: 'error',
  })
  try {
    const module = await server.ssrLoadModule('/src/lib/lichen/wiki-reader.ts')
    return { module, close: () => server.close() }
  } catch (error) {
    await server.close()
    throw error
  }
}
