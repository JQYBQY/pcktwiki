# Cloudflare hosting for allour.wiki

This Worker serves the existing frontend build. Canonical wiki deep links
receive the app shell with HTTP 200. Static files and the built commerce
pages are served from the assets directory. Missing assets retain HTTP 404.
The Vue app resolves handles, visibility and article content after it loads.

Build with the production Pages variables, including
`VITE_SITE_URL=https://allour.wiki/` and
`VITE_DONATIONS_API_URL=https://api.allour.wiki`. To test locally from the
repository root, run:

```sh
node worker/node_modules/wrangler/bin/wrangler.js dev --config infra/allour-site/wrangler.toml
```

Check a canonical wiki URL, `/by/oseanstudio`, `/client-metadata.json`,
`/store/thanks/?session_id=cs_test_example`, and a missing asset. The
canonical wiki URL and shipped files should return 200. A missing asset
should return 404.

The config creates a separate Workers preview when deployed. For a
production cutover, attach `allour.wiki` as a Cloudflare Worker Custom Domain
after validating the preview. Coordinate the existing GitHub Pages apex
DNS record during that cutover. Keep the payments Worker on
`api.allour.wiki` and the username routing Worker on the wildcard route.
Cloudflare routes can fetch the frontend Worker when its apex is set up as
a Custom Domain.
