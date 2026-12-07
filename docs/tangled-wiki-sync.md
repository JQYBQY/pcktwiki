# Sync a pckt.wiki wiki with Tangled

Open **Tangled repos** in the navigation to search public repositories or open a Tangled URL, owner/repo pair, repository DID, or manifest AT-URI. The browser reads repository manifests from Tangled and lists files, branches, and commits directly from each repo’s knot. The repo page shows the DID used to configure sync. [Tangled source](https://tangled.org/tangled.org/core)

## Connect a public Lichen wiki

Keep the wiki Markdown in a dedicated folder on an existing sync branch. Each `.md` file represents one page. Start with an empty directory to export an existing wiki to Git, or with matching copies on both sides. Only this directory is managed. Files outside it, as well as other branches, stay available for normal Git work.

Use Node.js 22 or later and Git with SHA-256 repository support. The bridge detects the repository’s Git object format. Save a connection JSON file outside the content repository. Copy the real repo DID from `/repos` and the wiki’s `wiki.lichen.wiki` AT-URI from pckt.wiki or Lichen. [Tangled Git identifiers](https://tangled.org/docs/reference/identifiers/)

```json
{
  "repoDid": "did:plc:YOUR_TANGLED_REPOSITORY_DID",
  "wiki": "at://did:plc:YOUR_WIKI_OWNER_DID/wiki.lichen.wiki/YOUR_WIKI_KEY",
  "branch": "wiki-sync",
  "directory": "pages",
  "stateDir": "./my-wiki-sync-state",
  "pollSeconds": 60,
  "port": 8789
}
```

```sh
npm run tangled:sync -- plan /path/to/connection.json
npm run tangled:sync -- sync /path/to/connection.json
npm run tangled:sync -- status /path/to/connection.json
```

`plan` fetches a branch snapshot and compares it with the public wiki without logging in or publishing. `sync` applies a plan. `status` reads the last checkpoint and any pending operation, including while the server runs. The state directory is relative to the connection file. Keep it outside Git on a persistent local volume. It contains a bare Git cache, the shared Markdown base, and the in-progress operation.

The bridge uses Tangled’s SSH endpoint to push. Load an SSH key for an account with write access to the repo and verify the server’s host key on the bridge machine. If you use a different checkout URL for the same repo, set `pushRemote` to the SSH clone URL displayed by Tangled. To publish wiki changes, set `POCKET_SYNC_PDS`, `POCKET_SYNC_HANDLE`, and `POCKET_SYNC_APP_PASSWORD` in the process environment for a wiki editor account. The bridge checks that the account can write through Lichen before publishing.

The synchronized Git folder works as an Obsidian vault. Changes to its Markdown and relative inline image references can be committed and pushed normally. If you use the upstream Lichen CLI instead, give it a separate checkout and sync state. The Git folder should contain content Markdown only. Keep generated indexes, published HTML, and `.obsidian` metadata outside the managed content. [Lichen CLI documentation](https://tangled.org/juprodh.me/plugin-lichen-sync/blob/main/packages/cli/README.md)

## Run the bridge continuously

Set `POCKET_SYNC_WEBHOOK_SECRET` in the bridge process and run `npm run tangled:sync -- serve /path/to/connection.json`. The listener binds to `127.0.0.1` on the configured port. Forward `POST /tangled/push` from an HTTPS endpoint on the bridge host. Select a Tangled spindle and create a push hook for that URL in the repository’s hook settings with the same secret. Keep the process and state directory together on one host. Set the optional `webhookRepo` value to the `repository.full_name` in a signed delivery if you want the hook to keep matching that record key after a rename. [Tangled webhook documentation](https://tangled.org/docs/spindles/webhooks/)

The listener verifies the original request body, repository, branch, delivery ID, and commit SHA. It queues signed events on disk before responding. Git supplies the immutable content, and the bridge checks that the delivered commit is still in the branch’s history. The poll interval also checks for wiki changes using the Lichen note-head index. [Lichen listNotes](https://tangled.org/juprodh.me/lichen.wiki/blob/main/lexicons/wiki.lichen.listNotes.json)

The bridge keeps each note’s AT-URI, slug, path, head revision, and base content hash. Git-detected renames preserve the note’s identity. Wiki deletions become Git deletions, and Git deletions create Lichen deletion revisions. Disjoint Markdown edits are merged automatically. Overlapping edits, duplicate slugs, and delete-versus-edit races stop before publishing. Resolve those cases by editing the two sources to agree on the affected page, then rerun the plan. Use a Tangled pull request to review changes from the sync branch before merging into the main content branch.

The pending journal records reserved revision URIs and the proposed commit. A retry confirms writes that already succeeded and only advances the common base after both sides are confirmed. Git pushes use fast-forward updates. If a concurrent change prevents a pending operation from finishing, stop the bridge and back up its state. Review the indexed wiki heads and the saved commit before reconciling the two sources. A rewritten branch also requires review.

Relative Markdown image links support JPEG, PNG, GIF, and WebP up to 2 MB each. The bridge uploads them to the editor’s PDS and preserves their paths in the state. Lichen images without an existing mapping are exported to `attachments/` using their content hash. External URLs and wiki links are carried through in Markdown. The bridge targets public `wiki.lichen.wiki` records and public Tangled repositories.

Run `npm run test:tangled` to check conflict detection, webhook validation, Git rename handling, and recovery from an interrupted push.
