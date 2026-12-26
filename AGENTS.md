# pckt.wiki changes

The Pocket packages own protocol, wiki format, and publishing contracts. The Vue app composes those packages into routes and features. The Cloudflare Worker owns commerce, and the Tangled bridge runs independently of the browser. [Feature and verification map](docs/verification.md)

On a remote checkout pass the expected `--host`, physical `--root` and exact `--origin` to the capture command. Use a fresh path per task. Captures refuse to overwrite earlier evidence.

For an AI-assisted change, capture the starting workspace with `npm run review:changes -- --capture .e2e/before.json`. After editing, generate a report with `npm run review:changes -- --snapshot .e2e/before.json --actor Codex --expect wiki,identity`. Use the areas relevant to the task and link the report when you hand it over. The snapshot keeps edits already in the workspace out of that comparison. Run `npm run verify:core` for the local build, unit tests, Tangled and Worker checks. Run browser tests separately.
