import { web } from '@e2e-dev/web/engine'
import type { E2EConfig } from 'e2e'

const dist = process.env.PCKT_E2E_DIST

export default {
  tests: 'e2e/**/*.e2e.ts',
  targets: [{
    name: 'chromium',
    engine: web({ viewport: { width: 1280, height: 900 } }),
    app: {
      url: 'http://127.0.0.1:0',
      command: {
        executable: process.execPath,
        args: [
          'node_modules/vite/bin/vite.js',
          ...(dist ? ['preview', '--outDir', dist] : []),
          '--host', '127.0.0.1', '--port', '{port}', '--strictPort',
        ],
        env: { VITE_DONATIONS_API_URL: 'https://commerce.example.test' },
      },
    },
  }],
  workers: 2,
  retries: 0,
  timeout: 25_000,
  reporters: ['list'],
} satisfies E2EConfig
