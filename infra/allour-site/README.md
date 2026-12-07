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

## Move the primary domain to pckt.wiki

1. Verify `pckt.wiki` in the GitHub account that owns Pages. Add it in the repository’s Pages settings, then replace the registrar’s parking records with GitHub Pages apex records. Point `www` at `jqybqy.github.io` and enable HTTPS when GitHub confirms the domain. [GitHub Pages custom domains](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)
2. Set the repository’s `SITE_URL` variable to `https://pckt.wiki/` or remove the override so the workflow detects the Pages domain. Keep the served custom-handle origins in `OAUTH_REDIRECT_URIS`. Build and deploy, then check `https://pckt.wiki/client-metadata.json`, `/repos/`, `/store/`, `/donate/`, and sign-in on the apex and custom hosts.
3. Keep `DONATIONS_API_URL` pointing at `https://api.allour.wiki` while the API is served there. The API already allows the `https://pckt.wiki` origin. To move the API, add `api.pckt.wiki` to the same Worker with the existing D1 binding, set the new `DONATIONS_API_URL`, and update the Stripe webhook endpoint and its signing secret together.
4. Once the apex is serving the app, set `SITE_ORIGIN=https://pckt.wiki` in the username/custom-domain proxy and update any custom-domain proxy managed separately. Route only the intended handle hosts to the proxy. Check that the public API host and `www` continue to use their own routes.

The frontend defaults to `https://pckt.wiki/` for local builds. GitHub Actions continues to use the configured deployment URL until the Pages setting and repository variable change.
