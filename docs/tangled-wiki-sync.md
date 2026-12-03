# Syncing a wiki with a Tangled repository

A wiki can use the same Markdown in a Tangled repo, an Obsidian vault, and pckt.wiki. Keep the wiki content in a dedicated folder, with one Markdown file per page and attachments alongside it. A page's Lichen note AT-URI and a repository's Git commit SHA identify different things. Store both in the sync state so that a rename, move, or retry preserves the page's identity.

## Start with a local bridge

1. Clone the content repo from Tangled and work on a regular Git branch. Resolve the repository through its `sh.tangled.repo` record and use the Git remote for its knot. Store the repository DID, branch, and content directory in the connection.
2. Use Lichen's existing `@lichen-wiki/cli` against that directory. It pulls through Lichen's public AppView and publishes through the signed-in editor's PDS. Its `.lichen/state.json` records the sync base. Keep the session outside Git and keep the working sync state out of the content branch.
3. Review the Markdown diff before publishing a Git change to the wiki. Review and commit a sync-generated diff before pushing it to Tangled. Use a branch and a Tangled pull request when either side changed the same page.

The upstream CLI already detects same-line edits and leaves conflict copies. Use it first to verify the file layout and confirm that revisions written from either client appear in both apps. The Obsidian export supplies a browsable vault and attachments. Use the Lichen CLI's own linked folder for bidirectional sync so it can track page identity and avoid treating generated navigation pages as new wiki articles. [Lichen CLI documentation](https://tangled.org/juprodh.me/plugin-lichen-sync/blob/main/packages/cli/README.md)

## An automated bridge

- **Git to wiki.** Accept a signed Tangled push webhook on a server or Worker. Validate the signature over the original request body. Match the configured repository and branch, deduplicate the delivery ID, then queue the specific `after` commit. Fetch immutable content from the configured knot. A webhook indicates that the ref changed, while Git supplies the actual Markdown and files. [Tangled webhooks](https://docs.tangled.org/webhooks)
- **Wiki to Git.** Use Lichen's `listNotes` to compare note-head URIs and `getNote` for changed content. A scheduled run can perform the first implementation. A Jetstream subscriber can enqueue later changes when low latency matters. Write a Git commit on a sync branch and push with a credential scoped to that repo. [Lichen listNotes](https://tangled.org/juprodh.me/lichen.wiki/blob/main/lexicons/wiki.lichen.listNotes.json) · [Tangled source](https://tangled.org/tangled.org/core)
- **Shared state.** Track the last synchronized Git commit and, per note, its AT-URI, slug, path, head revision, and base content hash. Compare Git and Lichen against that common base. Auto-merge disjoint edits. Send competing edits, rename collisions, or delete-versus-edit cases for review. Publish Lichen changes against the expected parent revision and Git changes as fast-forward commits. Advance the shared base once both writes are confirmed.
- **Retries and loops.** Give each sync operation a stable ID and record its resulting commit and revision URIs. A retried webhook can confirm those results and exit. A change emitted by the bridge can update the local checkpoint without creating a second mirror edit. Keep attachments keyed by content hash and associate their original paths with the page that references them.

For a hosted bridge, the browser can authorize the wiki connection and show its status. A backend owns the long-running sync and Git key storage. A Tangled spindle is suitable for validating Markdown on pushes and pull requests. [Tangled spindles](https://docs.tangled.org/spindles)
