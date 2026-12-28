import { publicReadSchemas } from './scripts/public-read-schemas.ts'
import { fileURLToPath, URL } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  // Mirrors the constant vite.config.ts injects, so modules that read the
  // deployment URL import cleanly under the test runner.
  define: {
    __PUBLIC_READ__: JSON.stringify(publicReadSchemas),
    __HANDLE_QUERY__: JSON.stringify({ method: publicReadSchemas.methods.resolveHandle, labelers: publicReadSchemas.labelers }),
    __SITE_URL__: JSON.stringify('https://pckt.wiki/'),
    __OAUTH_REDIRECT_URIS__: JSON.stringify(['https://pckt.wiki/']),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    // Pure logic only — no DOM needed for the modules under test.
    environment: 'node',
    include: ['src/**/*.test.ts', 'worker/test/**/*.test.ts', 'infra/**/*.test.js'],
    exclude: [...configDefaults.exclude, '**/._*'],
  },
})
