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

Use a new filename if the snapshot exists. To guard remote work, append `--host "$expected_host" --root "$physical_root" --origin "$expected_origin"` to the capture command. Supply trusted values from the task. Never copy them from the target being checked. The origin comparison is exact, including a trailing `.git`. Keep credentials out of command arguments.

Run `npm run verify:workflow` after changing the review tooling. A disposable checkout exercises wrong targets, repeated captures, paths pointing to the same file, independent snapshots, existing edits, binary changes and unexpected areas. Older snapshots omit binary assets, so capture a fresh one before editing assets.

Open `.e2e/code-changes.html`. Protected features and changes outside the declared scope stand out, with their changed files and the behavior to verify. Area IDs and file patterns live in `scripts/review-areas.mjs`. A snapshot contains filenames and hashes. Attribution comes from the explicit `--actor` label. Git and file hashes cannot determine whether a person or an AI made an edit. Use `--base origin/main` for a branch-wide report. Pull request builds add the same review to the Actions summary.

## Focus a change

For broad local changes, `npm run verify:core` shares package preparation and runs the build, unit tests, Worker type check and Tangled tests. Wait for it to finish before `npm run test:e2e`. Use the individual commands below on memory-constrained machines or while diagnosing a failure.

Use the installed workspace dependencies. A fresh checkout needs both `npm ci` and `npm ci --prefix worker`. The app's pretest, prebuild and browser hooks already build the Pocket packages. With dependencies installed, unit tests, Tangled tests and Worker type checks can run concurrently. Serialize steps that rebuild the same package outputs. Avoid starting a second dev server for e2e. The runner starts its own on a free loopback port.

```sh
npm test -- src/lib/atproto/recent-revisions.test.ts src/stores/lichen-window.test.ts
npm test -- src/composables/useGlobalWikiSearch.test.ts src/lib/lichen/search-directory.test.ts
npm test -- src/composables/useEditorDraft.test.ts
npm test -- src/stores/lichen-offline.test.ts src/lib/offline/storage.test.ts src/lib/atproto/wiki-loader.test.ts src/lib/lichen/wiki-reader.test.ts
npm test -- src/lib/lichen/global-search.test.ts src/lib/export/wiki-portable.test.ts
npm run test:e2e -- wiki-editing.e2e.ts
```

For revision fixtures, use decreasing TIDs by default and opaque cursors. Cover the next page, stale navigation and an unavailable AppView. Never use a real account for editor tests. The owner fixture switches the viewer after mount. Wait for the editor and fonts before targeting the responsive navbar. Preserve a failing run's `.e2e/report.json` and traces before rerunning.

On deep history routes verify both a cold load and a cached refresh. A scan may resume only within the same load. Test a non-round note count beyond the 13-page window, an abandoned route and a contributor head. For offline edits, test a full storage quota, owner switching and a lost PUT response against a synthetic PDS. Confirm that the retry reads back the exact original revision and never discards a conflict.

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

Use a root-domain build and the same Node version for both sides. Run the first block before edits in a fresh comparison directory. Keep it inside the checkout so Vite can load the saved modules.

```sh
base=.e2e/baseline
mkdir -p "$base"
npm run review:changes -- --capture "$base/before.json"
cp src/lib/lichen/wiki-versions.ts src/lib/constellation/client.ts "$base/"
npm run build -- --outDir "$base/dist"
```

After edits, substitute the relevant area IDs.

```sh
npm run build
npm run verify:performance -- --baseline-modules "$base" --baseline-build "$base/dist" --baseline-snapshot "$base/before.json"
npm run review:changes -- --snapshot "$base/before.json" --actor Codex --expect wiki,discovery --metrics .e2e/performance.json
```

The comparison checks both patch-only histories and histories with snapshots. It counts upstream backlink reads and measures the combined gzip size of the entry script and its static module preloads. Lazy route chunks and service-worker installation are excluded. The saved modules use current shared imports. If those imports changed, run the benchmark in each checkout separately. Use `npx vue-tsc -b --force` for a fresh diagnostic pass when changing the build graph.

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

### Reader and domain checks

After building, run `npm run verify:performance -- --reader` on XOX to include the browser budgets. This uses three fresh Chromium contexts, simulated latency, 6× CPU slowdown and 1,500 synthetic articles. It checks the median startup, navigation, JS heap, compressed JS and service requests. Keep the machine otherwise idle. Compare the same browser version and fixtures. These are regression limits, not a prediction for visitors.

The primary site is https://allour.wiki/. [Redirect Pages](https://github.com/JQYBQY/pcktwiki-redirect) owns pckt.wiki and www. Test both over HTTPS with a deep path, query and section. The static fallback uses JavaScript and deep paths can initially return HTTP 404. Keep OAuth metadata on the primary site.

A successful directory build creates public wiki cards after handle verification. Article cards are limited to the curated catalog. A fallback directory does not regenerate article excerpts. Check the built HTML before JavaScript, then test the article in a sandboxed iframe with scripts allowed. Rebuild the directory after visibility changes to refresh static previews.

## Optional public bulk reader

The default static build uses paginated PDS and AppView reads. A site operator can
run the optional read-only bulk service for selected high-traffic public wikis.
It listens on loopback and accepts exact configured handle and wiki pairs.
Provide the owner DID and HTTPS PDS origin. Add contributor DIDs and PDS origins
for collaborative wikis. An unknown contributor uses the normal browser reader.

```json
[
  {
    "handle": "atlas.example",
    "did": "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
    "slug": "atlas",
    "repos": {
      "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa": "https://pds.atlas.example"
    }
  }
]
```

```sh
npm run build:libs
node scripts/wiki-bulk-server.mjs /absolute/path/to/targets.json 4329
VITE_WIKI_BULK=1 npm run build
```

Configure a same-origin reverse proxy to deliver the site's
`wiki-bulk/v1/` subpath to this service with the site base removed. Preserve
`Cache-Control: no-store`. The service has no write methods and never receives
the browser's session credentials. Registration pins PDS origins and accepts PLC
DIDs. A changed or unconfirmed DID document, repository commit, or Lichen update
stamp withdraws the current bulk response. The service refreshes selected wikis in
the background with a bounded request budget. Snapshots expire after 30 seconds.
Lichen's update stamp reports AppView state and shares its ingest latency.

The browser checks the owner identity and falls back to live pagination if the
bulk response is cold, stale, malformed or unavailable. Bulk snapshots contain
current public articles only. Guest history routes and authenticated readers
always use the normal reader. Measure warm-index navigation and cold fallback
separately. Include browser requests, per-visit upstream freshness reads and
index construction requests in any cost comparison.
