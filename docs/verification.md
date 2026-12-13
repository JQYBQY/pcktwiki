# Feature boundaries and verification

| Area | Main entry points | Contract to review |
| --- | --- | --- |
| Accounts and protocol | `packages/atproto`, `src/lib/atproto`, `src/stores/auth.ts` | Resolve a handle and confirm the DID claims it. Read repo records from their PDS. Keep authenticated writes and OAuth separate from public retry logic. |
| Wiki reading and history | `src/router`, `src/composables/useWikiRoute.ts`, `src/stores/lichen.ts`, `src/lib/lichen` | Preserve wiki and note URLs, revision ordering, redirects, access, and offline data. |
| Editors and import/export | `src/components/WikiEditor.vue`, `src/lib/editor`, `src/lib/export`, `src/lib/import`, `packages/wiki` | Keep visual and Markdown editing, draft persistence, and existing Markdown, Obsidian, ZIM, and backup formats. |
| Discovery | `src/lib/constellation`, `packages/wiki/src/discovery.ts`, `src/pages/BrowseWikisPage.vue` | Keep scope-aware caching, opaque cursors, and source selectors. |
| Blogging | `packages/publishing`, `src/lib/standardsite`, `src/pages/BlogReadPage.vue` | Keep Standard.site record shapes, publication links, and ownership. |
| Tangled | `src/lib/tangled.ts`, `scripts/tangled-sync` | Keep the repo DID, branch, and signed push identity stable across retries. |
| Commerce | `worker`, `src/pages/StorePage.vue`, `src/pages/DonatePage.vue` | Keep price and fulfillment decisions in the Worker and use the right Stripe mode. |

## See what a change touched

```sh
npm run review:changes -- --capture .e2e/before.json
# Edit the code, then declare the feature areas intended to change.
npm run review:changes -- --snapshot .e2e/before.json --actor Codex --expect wiki,identity
```

Open `.e2e/code-changes.html`. Protected features and changes outside the declared scope stand out, with their changed files and the behavior to verify. Area IDs and file patterns live in `scripts/review-areas.mjs`. A snapshot contains filenames and hashes. Attribution comes from the explicit `--actor` label. Git and file hashes cannot determine whether a person or an AI made an edit. Use `--base origin/main` for a branch-wide report. Pull request builds add the same review to the Actions summary.

## Run the checks

```sh
npm test
npm run test:tangled
npm run test:e2e
npm run typecheck --prefix worker
npm run build
```

The e2e.com suite uses Chromium and synthetic PDS, Lichen, Tangled, and store responses. It exercises the real Vue routes and HTTP handling without requiring an AI model, writing to a live repo, or creating payments. It checks that a simulated `429` delays the next request by `Retry-After`. Unit coverage also verifies shared cooldowns, cancellation, duplicate reads, and procedures. Use Node 24.8+ or a supported Node 22 release. The runner prepares Chromium on its first run. [e2e quickstart](https://e2e.com/docs/quickstart)

The public request budget applies per origin in the running app. Different service origins stay independent. Identical Constellation reads share one pending request, and successful results are briefly cached. A rate-limit response can still occur if a service is already busy or multiple tabs share an upstream quota. [AT Protocol XRPC](https://atproto.com/specs/xrpc) · [Constellation API](https://constellation.microcosm.blue/)

## Measure changes

`npm run verify:performance` measures a large wiki rewind, counts upstream reads under a burst of duplicate requests, and reports production source and JavaScript entry size. To compare against a previous workspace, save its `src/lib/lichen/wiki-versions.ts` and `src/lib/constellation/client.ts` in a directory under the project and run a production build to a separate output directory. Capture its source counts with `review:changes --capture`. Pass those paths to `verify:performance --baseline-modules`, `--baseline-build`, and `--baseline-snapshot`. After building the current code, pass `.e2e/performance.json` to `review:changes --metrics` to include the comparison in the visual report.

The project MCP config registers Cameron Rye’s public-data AT Protocol tools with a read-only allowlist and the Kapa AT Protocol documentation endpoint. The docs service uses Google or GitHub OAuth. [AT Protocol MCP package](https://cameronrye.github.io/atproto-mcp/) · [Kapa authentication](https://docs.kapa.ai/integrations/mcp/overview#authentication)

## Public directory releases

GitHub Pages publishes `wiki-directory-snapshot.json` on releases and attempts
a refresh every six hours. The generator checks wiki visibility against public
PDS records and uses the Lichen index for activity metadata. It preserves the
previous snapshot when the crawl fails or more than ten percent of repositories
are unavailable. A scheduled run with neither snapshot keeps the current release.

```sh
npm run build:directory -- dist https://allour.wiki
npm run test:e2e -- network.e2e.ts
```

The browser tests cover snapshot loading without a relay crawl, manual refresh,
and the live fallback when the snapshot is unavailable. For hosting changes,
check a direct wiki on both domains as well as an unknown asset and
`/client-metadata.json`.
