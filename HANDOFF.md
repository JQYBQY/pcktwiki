# pckt.wiki / allour.wiki — handoff

The dated notes below describe the sandbox deployment at handoff. See
[worker/README.md](worker/README.md) for the current migration, checkout,
Printful, and private download setup.

Written 2026-11-27. Everything here was verified against the live site and the
Cloudflare/Stripe accounts on that date. No secret values appear in this file.

> **Mission: keep going. Finish setting this up.**
>
> The receiver of this document is expected to **continue the setup work**, not
> just read the notes and report back. The foundations are deployed and verified;
> what remains is turning the store on, closing the go-live gaps, and doing the
> polish in §9. Treat §9 as an ordered work queue and work down it.
>
> Ask the user only for things that genuinely cannot be derived or executed
> (product prices, files, shipping policy, account access). Batch those
> questions; do not stop early to ask permission for ordinary code changes.
> The one hard rule: **no commits or pushes without confirmation.**

---

## 1. TL;DR

| Area | State |
| --- | --- |
| App source | Working tree has the §8.3 fix, FAQ/README explainers, and the store variant work (sizes, per-region shipping), uncommitted; typecheck clean, 396 tests pass |
| Frontend deploy | GitHub Pages, live at `https://allour.wiki` (commit `a36b8ed`) — does **not** include the size/region UI yet |
| Donations (Stripe) | Live in **test mode**, end-to-end verified |
| Store (Stripe) | Test product **Joy** implemented with S/M/L/XL and region shipping; left `active: false` until the frontend deploys |
| Username subdomains | Live for every label, no provisioning needed |
| Custom-domain handles | Live (`joyboy.wiki` → the app), OAuth metadata includes it |
| API worker | `pcktwiki-donations` at `https://api.allour.wiki`; current deploy has sizes + shipping regions |
| D1 | `donations` (`9e8d83d6-b415-4a55-8e6f-3f10e2433448`), 5 tables |
| Go-live blockers | Activate the product with the frontend deploy, real shipping rates, digital file host, live Stripe keys + live webhook, `pckt.wiki` DNS |
| §8.3 cold-start | Fixed in the working tree (skip directory crawl for resolved-but-empty handles; 15s crawl cap) — push pending |

**Biggest open item:** supply the real product list so the store can be turned
on. Everything else is a configuration swap.

---

## 2. What the product is

A personal-wiki app on the AT Protocol. Wikies are stored as `wiki.lichen.wiki`
records on each user's own PDS (Lichen-compatible), so the app is a client, not
a host. Sign-in is AT Protocol OAuth.

Features already built and working:

- Wikipedia-like light/dark themes, reading experience, article TOC, knowledge
  graph panel per article.
- Create/edit/publish wikis and articles; drafts gated to the signed-in owner.
- Deduped Recent changes (one row per article, noise filtered).
- Bluesky auto-posts on first publish and meaningful edits (shared hashtags).
- Featured wikis rendered from a committed snapshot, refreshed in the
  background — no blocking network fetch on first paint.
- Imports: drag-and-drop ZIM, pasted Wikipedia / Fandom / wiki.gg pages.
- Donations page (one-time + monthly) with a supporters wall.
- Store: self-fulfilled physical, print-on-demand, and digital goods.
- Per-user subdomains: `<label>.allour.wiki` and custom-domain handles.

---

## 3. Topology

```
GitHub repo x1nn1x/pcktwiki
  └─ GitHub Actions (.github/workflows/deploy.yml)
       └─ GitHub Pages ── custom domain ── https://allour.wiki
                                            ▲
Cloudflare zone allour.wiki                 │ proxy (preserves path)
  ├─ *.allour.wiki/*  ── Worker "allour-subdomains"
  ├─ api.allour.wiki/* ─ Worker "pcktwiki-donations" ── D1 "donations"
  └─ joyboy.wiki (+ www) ── app (custom-domain handle)
```

- The SPA is hosted on **GitHub Pages** behind Cloudflare.
- Username subdomains are a wildcard DNS record plus a proxy Worker; the app
  itself does the host → `/by/<label>` rewrite.
- The API is a separate Worker on the same zone.
- Cloudflare account used by Wrangler OAuth: `6176cb72c1393976df2bdb90d5225085`.
- `joyboy.wiki` is **not** visible through the `.env.cloudflare` token (that
  token is zone-scoped to `allour.wiki`), so it is managed in another
  Cloudflare account or with different credentials. It works; do not assume
  the `allour-subdomains` deployment in this account is what serves it.

---

## 4. Local development

```sh
npm ci
npm run dev          # http://127.0.0.1:5173
npm test             # 387 tests, 34 files
npx vue-tsc -b       # typecheck
```

Notes:

- `npm run build` can **hang locally** because the featured/guest snapshot
  fetch keeps sockets alive. CI works around it with
  `SKIP_GUEST_FEED_SNAPSHOT=1` and the committed snapshot. Locally you can use
  `npx vite build` or set the same variable.
- `npm run build:featured` regenerates
  `public/featured-wikis-snapshot.json`.
- Without `VITE_DONATIONS_API_URL`, the Donate and Store pages are hidden.

Env vars are documented in `.env.example`:

| Variable | Purpose |
| --- | --- |
| `VITE_SITE_URL` | Canonical origin; drives base path, OAuth client id, manifest |
| `VITE_OAUTH_REDIRECT_URIS` | Extra origins allowed to finish OAuth sign-in |
| `VITE_DONATIONS_API_URL` | API base; unset hides Donate/Store |
| `SITE_NAME` | Name on the PDS consent screen |

---

## 5. Deploy runbook

### Frontend

Push to `main`. The workflow reads repo variables and deploys Pages.

Repo variables currently set:

| Variable | Value |
| --- | --- |
| `SITE_URL` | `https://allour.wiki` |
| `DONATIONS_API_URL` | `https://api.allour.wiki` |
| `OAUTH_REDIRECT_URIS` | `https://joyboy.wiki/` |

### API worker

```sh
cd worker
npx tsc --noEmit
npx wrangler deploy
```

Wrangler is authenticated via OAuth (not an API token). Secrets live only in
the Worker; set them with `npx wrangler secret put NAME`.

```sh
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_PUBLISHABLE_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

### D1 schema

```sh
cd worker
npm run db:schema
```

Tables: `supporters`, `donations`, `store_orders`, `store_order_items`,
`store_downloads` (+ indexes).

### Subdomain proxy Worker

Source: `infra/allour-subdomains/worker.js`, docs in
`infra/allour-subdomains/README.md`.

**Resolved 2026-11-27:** the active deployment is from **2026-11-26** and
functionally matches the repo file — `www.joyboy.wiki` and random
`*.allour.wiki` labels both proxy correctly, so the `CUSTOM` map is live and
no redeploy is needed. The 2026-11-22 entry in the deployment list is
superseded (100% of traffic is on the newer version).

```sh
cd infra/allour-subdomains
npx wrangler deploy worker.js \
  --name allour-subdomains \
  --compatibility-date 2026-01-01 \
  --route '*.allour.wiki/*'
```

> A Workers route without a wildcard host matches only that host, so a custom
> domain needs one route per hostname (`joyboy.wiki/*` **and**
> `www.joyboy.wiki/*`).

---

## 6. Stripe / payments

### Accounts

| Purpose | Account | Notes |
| --- | --- | --- |
| Current sandbox | `acct_1NWP22LoWTWuTwOX` | Test keys are the Worker secrets |
| Live account ("Ko-fi") | `acct_1P0sRdE8VCVO93h2` | Cannot be used yet — Projects KYC |

The Stripe CLI is authorized to the sandbox. `stripe agent setup -y` installed
11 Stripe skills into `.agents/skills` (gitignored; OpenCode has no Stripe
plugin).

Test webhook endpoint: `we_1UhMfrLoWTWuTwOXZzQR0Rky`, 5 events
(`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`invoice.paid`, `customer.subscription.deleted`,
`customer.subscription.updated`). Its signing secret is the
`STRIPE_WEBHOOK_SECRET` Worker secret. (Rotated 2026-11-29 while adding the
size test; the old `we_1Uf7…` endpoint was deleted. The secret is only shown
once at creation — if it is ever lost, create a new endpoint and rotate the
Worker secret.)

**Stripe Projects is a dead end here.** Its flow requires a sandbox KYC
"Activate Projects" identity form. It provisions third-party services, which
this stack does not need (Cloudflare + D1 already cover it). Do not fill in KYC
on the user's behalf.

### Donations

- `POST /api/donations/checkout` creates an **Embedded** Checkout Session.
  Embedded mode requires `return_url`; it was missing and every attempt 500'd
  until commit `bb5eb72`.
- `/api/config` serves the publishable key, tiers, amount limits, products.
- Webhook records payments into D1; `invoice.paid` only records
  `subscription_cycle` renewals so the first invoice is not double-counted.

### Store

Products are priced **server-side** in `worker/src/catalog.ts` and sent to
Stripe as inline `price_data` — no Products/Prices need to exist in Stripe.
A tampered cart cannot change a price because the browser sends only ids and
quantities.

`kind` decides fulfilment:

| `kind` | Fulfilment |
| --- | --- |
| `physical` | You pack and post; Checkout collects a shipping address |
| `pod` | Print-on-demand partner ships; Checkout collects a shipping address |
| `digital` | Download token issued after payment |

Only rows not marked `active: false` are listed/orderable. **All four
placeholder rows are currently inactive**, so `/store` shows "Nothing is on
sale right now".

Flow:

1. `POST /api/store/checkout` with `{ items: [{ id, quantity }] }` → hosted
   Checkout `{ url }`.
2. Stripe returns to `/store/thanks?session_id=…`.
3. Webhook writes order, line items, and one download token per digital item.
4. `GET /api/store/order?session_id=…` → items + personal download links.
5. `GET /api/store/download?token=…` → 302 to the file, increments usage.
   Tokens stop working after `DOWNLOAD_LIMIT = 25` uses (`worker/src/db.ts`).

Shipping countries are restricted in `SHIPPING_COUNTRIES` in
`worker/src/catalog.ts` (US, CA, GB, IE, DE, FR, NL, BE, ES, IT, SE, DK, NO, FI,
AU, NZ, JP).

Verified end-to-end on 2026-11-23 with a signed `checkout.session.completed`:
order + line item + token in D1, `/api/store/order` returned the item, the
download 302'd, `/store/thanks` rendered "Thank you". Test rows were deleted
afterwards.

---

## 7. Subdomains and custom domains

### How it works

1. `*.allour.wiki` wildcard DNS → Cloudflare.
2. `allour-subdomains` Worker reverse-proxies to `https://allour.wiki`,
   preserving path, and sets `X-Allour-Subdomain`.
3. The app rewrites the router path (`src/lib/host-routing.ts`):
   - `<label>.allour.wiki/` → `/by/<label>`
   - deep link → `/by/<label>/<rest>`
   - app routes (`/store`, `/learn`, `/faq`, …) are left alone
4. `/by/:sub` (`src/pages/HandleProfilePage.vue`) resolves:
   - no dot → `<label>.bsky.social` first, then the public directory
   - has a dot → the label **is** the handle (`joyboy.wiki`)
5. Then redirects to `/@<handle>/...`.

No per-user provisioning. `anything.allour.wiki` always responds; content only
appears if that handle has published something.

### Caveats

- Reserved labels: `www`, `app`, `api`, `assets`, `static`, `cdn`.
- Labels cannot contain dots (one DNS level).
- Custom-domain handles must be listed in the proxy Worker's `CUSTOM` map, and
  each host needs its own Workers route + DNS record.
- Handle renames break old labels.
- A real `<label>.bsky.social` wins over a custom-domain `<label>.tld` when the
  directory has both.
- `joyboy.wiki` currently shows **0 public wikis**: the DID
  (`did:plc:zzcra4hvtvkqocejtciatvvl`) has no `wiki.lichen.wiki` records yet.
  Its DID document declares `joyboywiki.bsky.social`, so treat `joyboy.wiki` as
  an alias that resolves but is not the account's canonical handle.
- OAuth on a custom origin finishes there because
  `https://joyboy.wiki/` is in `client-metadata.json`, built from the
  `OAUTH_REDIRECT_URIS` repo variable.

---

## 8. Known issues / gotchas

1. **CORS for custom domains was broken until 2026-11-27.** `ALLOWED_ORIGINS`
   in `worker/wrangler.jsonc` gained `https://joyboy.wiki` in commit `c3a4c27`,
   but the Worker was not redeployed, so `/api/config` rejected that origin and
   the Donate page said "Could not load donations: Failed to fetch". Fixed by
   redeploying the Worker (no code change). **Remember: config changes in
   `wrangler.jsonc` require a deploy.**
2. **`/api/config` requires an allowed `Origin`.** Curl without one returns
   `{}` — not a bug.
3. ~~Profile page cold-start can take ~2 minutes~~ **Fixed 2026-11-27** in the
   working tree: `/by/<handle>` skips the directory crawl when the handle
   resolved (`shouldFallbackToDirectory` in
   `src/lib/lichen/subdomain-handle.ts`), and the crawl is capped at 15s
   (`withTimeout`). Covered by `subdomain-handle.test.ts` (9 tests). Push
   pending.
4. **Deep links return HTTP 404 from GitHub Pages** but still serve the SPA
   shell, so the app boots. Cloudflare edge-caches these for ~10 minutes.
5. **Stale service workers** on previously visited origins serve old bundles
   (this masked the `/store` fix during testing). Clear registrations + caches
   or hard-reload.
6. **`pckt.wiki` has no DNS** (curl fails; zone not visible to the token). The
   app's `SITE_URL` and Checkout return URLs therefore point at
   `https://allour.wiki`. Point `pckt.wiki` at GitHub Pages before advertising
   it.
7. **Store catalogue is empty** by design until real products are supplied.
8. ~~The `allour-subdomains` Worker deployment is older than the repo file~~
   **Resolved 2026-11-27** — the 2026-11-26 deployment matches the repo
   (`www.joyboy.wiki` and wildcard labels verified live; see §5).
9. Worker routes: `api.allour.wiki/*` is more specific than
   `*.allour.wiki/*`, so the API route wins. Keep it that way.

---

## 9. Remaining work — the work queue

Work top to bottom. **[agent]** = do it now without waiting; **[user]** = needs
input or access only the user can give. Finish every **[agent]** item first,
then ask for all missing inputs in one batch. Do not treat this section as
optional reading — it is the task list.

### 9.1 Store catalogue **[partly done]**

The test product is implemented in `worker/src/catalog.ts`:

- `joy` — "Joy", physical, **$25.00 placeholder**, sizes S/M/L/XL.
- `sizes?: string[]` is a general product field; the storefront renders a size
  selector and the Worker rejects a missing or unknown size.
- Cart lines are per product + size (`joy~M`), in Stripe metadata, order rows,
  and the admin view.
- **Left `active: false` on purpose**: the live Pages bundle is still `a36b8ed`
  and has no size UI, so an active row would fail checkout. Flip it to `true`
  in the same change that deploys the frontend.

To finish this item, get from the user:

```
name        real product name (Joy is a placeholder)
price       25.00 USD is a placeholder
kind        physical | pod | digital
sizes?      S–XL for Joy
image URL   https://…        (optional)
```

Also confirm whether the supporter tiers ($5 / $10 / $25 monthly) stay as they
are.

Then:

1. Set the real price/copy and `active: true` in `worker/src/catalog.ts`.
2. Commit + push the frontend (needs user approval), then
   `cd worker && npx wrangler deploy`.
3. Run one test-mode purchase per `kind`; check D1 rows and fulfilment email.
4. Verify `/store` lists the products and `/store/thanks` issues downloads.

### 9.2 Shipping — per region **[implemented, rates are placeholders]**

Hosted Checkout cannot price by destination country by itself: `shipping_options`
apply to every allowed country. The implemented design asks the buyer to choose
a region **before** checkout, then the Worker:

- restricts `shipping_address_collection.allowed_countries` to that region, so
  the cheaper rate cannot be paired with an out-of-region address, and
- attaches one flat `shipping_options` rate for the region.

Regions live in `worker/src/catalog.ts` (`SHIPPING_REGIONS`) and are served to
the storefront through `/api/config`. Current placeholder rates:

| Region | Countries | Rate |
| --- | --- | --- |
| United States | US | $6 |
| Canada | CA | $9 |
| UK & Ireland | GB, IE | $10 |
| Europe | DE, FR, NL, BE, ES, IT, SE, DK, NO, FI | $12 |
| Australia & New Zealand | AU, NZ | $16 |
| Japan | JP | $14 |

Replace the amounts with the real postage table, redeploy, then re-run the
physical test purchase and confirm the total includes shipping. The
`/api/store/checkout` response and a retrieved session were verified: $25 +
$6 = $31, allowed country `US`, line item `Joy — M`.

### 9.3 Digital files — hosting choice **[user → agent]**

`https://pckt.wiki/downloads/…` does not resolve, and **R2 is not enabled on the
Cloudflare account** (`wrangler r2 bucket list` → error 10042, "enable R2
through the dashboard"). Options, in order of fit for paid goods:

| Host | Pros | Cons |
| --- | --- | --- |
| **R2 + Worker** | Private bucket; `/api/store/download` can stream bytes and enforce the token; no public URL to share; zero egress fees; range requests; large files | Requires enabling R2 in the dashboard (billing); needs a binding + upload step; more moving parts |
| **Bluesky / PDS blob** | Lives with the account identity; content-addressed; CDN URL; no new infra | Public URL (anyone with the link bypasses the paywall); ~5 MB blob limit; MIME limits; tied to one PDS; upload needs that account's credentials |
| **Repo static asset** | Works today; no setup; fine for a test | Public; bloats the repo; not for real paid files |

Recommendation: use a repo static asset for the **test** digital item, and R2
for real paid downloads once enabled. Bluesky is a good mirror for free
previews, not for gated files. The attached star-heart image still needs to be
supplied as a file (path or drag into the repo) — it is not on disk.

### 9.4 Go live **[user + agent]**

1. **[user]** Complete live-account requirements (KYC) and hand over live keys
   — or run the `wrangler secret put` commands themselves.
2. **[agent]** Replace `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` with live
   keys.
3. **[agent]** Create a **live-mode** webhook endpoint on
   `https://api.allour.wiki/api/webhook` with the same 5 events; set
   `STRIPE_WEBHOOK_SECRET` from it.
4. **[agent]** Re-run the smoke tests; confirm no test-mode badge.
5. **[user]** One real low-value purchase to prove live money and fulfilment.

No app rebuild is needed — `DONATIONS_API_URL` is unchanged.

### 9.5 Commerce pages **[agent drafts, user approves]**

Real merch sales need a refund/returns policy, shipping times, terms, and a
support email. Draft them as pages (or footer links) with clear placeholders,
then have the user approve the wording. Do not launch the store without them.

### 9.6 Domains and hosting **[user + agent]**

- **[user]** Decide whether `pckt.wiki` is still a launch target; if yes, add
  the zone/DNS (it is not visible to the current token).
- **[agent]** Once DNS exists: point it at GitHub Pages, confirm
  `SITE_URL`/Checkout return URLs, and add the apex to the proxy Worker.
- **[user]** If `joyboy.wiki` (or other custom domains) should be managed here,
  provide credentials for the account that owns the zone.

### 9.7 Already done (keep them working)

- ~~"Your own address" FAQ section + README explainer~~ — **done 2026-11-27**
  (uncommitted): `FaqPage.vue`, `README.md`.
- ~~Profile-page directory crawl~~ — **done 2026-11-27** (uncommitted): see
  §8.3 and `src/lib/lichen/subdomain-handle.test.ts`.
- ~~Proxy Worker deployment out of sync~~ — **resolved 2026-11-27**: the
  active deployment matches the repo; no redeploy needed.

### 9.8 Nice-to-have **[agent]**

- Refresh the featured snapshot (`npm run build:featured`) and confirm the
  strip still paints instantly.
- Review Recent-changes dedupe thresholds against real traffic.
- Any remaining Lighthouse/perf work on the featured strip.

### Definition of done for "everything is set up"

1. `/store` lists real products with correct prices and shipping.
2. Test-mode purchase of each `kind` produces an order, an email, and (for
   digital) a working download.
3. Live keys and a live webhook are installed; one real purchase succeeds.
4. Commerce pages are live.
5. `pckt.wiki` and the custom-domain hosts behave as documented, or are
   explicitly dropped from the launch.
6. The uncommitted work in §9.7 is committed and deployed.

---

## 10. Smoke tests

```sh
# Site up, API CORS for the three origins
for o in https://allour.wiki https://joyboy.wiki https://oseanstudio.allour.wiki; do
  curl -s -o /dev/null -D - -H "Origin: $o" https://api.allour.wiki/api/config \
    | grep -i access-control-allow-origin
done

# Config with an origin (products empty while the catalogue is inactive)
curl -s -H "Origin: https://allour.wiki" https://api.allour.wiki/api/config \
  | python3 -c "import json,sys;d=json.load(sys.stdin);print(bool(d.get('publishableKey','').startswith('pk_test_')), d.get('products'))"

# Subdomain rewrite (expect a 200 shell; the rewrite happens client-side)
curl -s -o /dev/null -w '%{http_code}\n' https://joyboy.allour.wiki/

# Custom domain + OAuth metadata
curl -s https://joyboy.wiki/client-metadata.json \
  | python3 -c "import json,sys;print(json.load(sys.stdin)['redirect_uris'])"

# D1 contents
cd worker
npx wrangler d1 execute donations --remote --command \
  "SELECT session_id, amount, currency FROM store_orders ORDER BY created_at DESC LIMIT 5;"
```

Browser checks: `/store` says "Nothing is on sale right now"; `/donate` mounts
Embedded Checkout with a test-mode badge; `oseanstudio.allour.wiki/store`
shows the store (not a wiki page); `joyboy.allour.wiki/` rewrites to
`/by/joyboy`.

---

## 11. Code map

| Path | What |
| --- | --- |
| `src/lib/host-routing.ts` | Host → `/by/<label>` rewrite, reserved labels/routes, custom-domain detection |
| `src/lib/lichen/subdomain-handle.ts` | Label → handle (`.bsky.social` first, then directory) |
| `src/pages/HandleProfilePage.vue` | `/by/:sub` — a person's wikis |
| `src/router/index.ts` | `/by/:sub` routes and boot-time rewrite |
| `src/pages/StorePage.vue` / `StoreThanksPage.vue` | Storefront and post-payment page |
| `src/lib/store.ts` | Store API client/types |
| `worker/src/index.ts` | API routes, CORS, webhook |
| `worker/src/catalog.ts` | Products, prices, kinds, shipping countries |
| `worker/src/stripe.ts` | Donation + store Checkout creation |
| `worker/src/db.ts` | Orders, download tokens, donation ledger |
| `worker/wrangler.jsonc` | D1, routes, `ALLOWED_ORIGINS`, `SITE_URL` |
| `worker/db/migrations/` | D1 schema and migrations |
| `infra/allour-subdomains/worker.js` | Subdomain/custom-domain reverse proxy |
| `.github/workflows/deploy.yml` | Pages build + deploy, repo variables |
| `public/featured-wikis-snapshot.json` | Featured wikis snapshot (7 entries) |

Tests are pure-logic Vitest suites under `src/**/*.test.ts` (see
`vitest.config.ts`); of note are `src/lib/host-routing.test.ts` and the
`src/lib/lichen/` suites. There are no Worker tests yet — the Worker is
verified by typecheck plus the smoke tests in §10.

---

## 12. For the next agent

**This is a continuation task, not a review.** The expected output is more of
the setup finished, verified live, not a summary of this document. Start with
§9: do the **[agent]** items, then ask the user for the blocked inputs in one
message. Keep the app shippable at every step.

### First actions

1. Run `npm test` and `npx vue-tsc -b` to confirm the tree is green.
2. Inspect the uncommitted work (`git status`, `git diff`): the §8.3 fix, the
   FAQ section, the README section, and this file. Ask the user to commit and
   deploy them — the fixes are not live until pushed.
3. Work §9.1 → §9.2 → §9.5 (agent-doable or draftable), then batch the
   questions for products, files, shipping, and live-account access.
4. Re-run the §10 smoke tests after every deploy.

### Rules

- **Never commit or push without asking the user.** This was an explicit rule
  in the session that produced this work. This handoff file is uncommitted on
  purpose.
- Do not print secret values. Keys are in Cloudflare Worker secrets, paste
  from the clipboard, and are never committed.
- Do not fill in KYC / identity forms for the Stripe Projects sandbox.
- Test-mode verification trick used before: create a temporary webhook
  endpoint via the Stripe API, sign a synthetic `checkout.session.completed`
  with its secret, POST it to `/api/webhook`, assert D1 rows, then delete the
  endpoint and the test rows.
- Prices are authoritative only in `worker/src/catalog.ts`. Never accept a
  price from the client.
- After changing `worker/wrangler.jsonc` vars, **redeploy the Worker** — that
  exact omission caused the custom-domain CORS failure.

### Working tree at handoff (2026-11-30, uncommitted)

| Path | Change |
| --- | --- |
| `src/lib/lichen/subdomain-handle.ts` (+ test) | Cold-start fix: skip directory crawl for resolved-but-empty handles, 15s cap |
| `src/pages/HandleProfilePage.vue` | Uses the new resolver |
| `src/pages/FaqPage.vue` | "Your own address" section |
| `README.md` | "Username subdomains" section |
| `src/lib/store.ts` | `sizes`, `ShippingRegion`, region-aware checkout |
| `src/pages/StorePage.vue` | Size selector, region selector, shipping in the total |
| `worker/src/catalog.ts` | `joy` test product (inactive), `sizes`, `SHIPPING_REGIONS` |
| `worker/src/stripe.ts` | Size in line items, region-restricted address + rate |
| `worker/src/index.ts` | Validates size/region, exposes regions, size-aware orders |
| `HANDOFF.md` | This document |

396/396 tests pass and typecheck is clean (app + worker). The frontend changes
are **not deployed** — the live site still runs `a36b8ed`. The Worker *is*
deployed with size/region support, but the `joy` row is `active: false`, so
production still shows an empty store (consistent state).

### Session log 2026-11-29/30

- Added the `joy` test product with S/M/L/XL and a general `sizes` field.
- Added per-region shipping (`SHIPPING_REGIONS`) with region-locked addresses;
  placeholder rates are in §9.2.
- Verified via API: `Joy — M`, $25 + $6 = $31, allowed country `US`; missing or
  invalid size/region returns 400 with a clear message.
- Verified the storefront locally (`npm run dev`): size selector, region
  selector, total $37 for EU ($25 + $12).
- Rotated the sandbox webhook to `we_1UhMfrLoWTWuTwOXZzQR0Rky` and set the
  Worker secret; signed `checkout.session.completed` with `cart: joy~M:1`
  recorded `product_id: joy~M`, `name: Joy — M`, then the test rows were
  deleted.
- R2 is **not enabled** on the account; hosting comparison added to §9.3.

### Session log 2026-11-27

- §8.3 cold-start fix implemented and unit-tested (396/396 pass, typecheck
  clean) — uncommitted, awaiting push confirmation.
- FAQ + README subdomain explainers added — uncommitted.
- Verified live: CORS for all three origins, test-mode `/api/config` with empty
  products, subdomain shell 200, `joyboy.wiki` OAuth metadata, D1 reachable.
- §8.8 resolved: the 2026-11-26 `allour-subdomains` deployment matches the
  repo; no redeploy needed.

### Recent commits

```
a36b8ed Route www for custom-domain handles
c3a4c27 Support custom-domain handles (joyboy.wiki)
6f99c41 Ignore locally installed agent skills
a305f6f Keep /store on username subdomains
bb5eb72 Give embedded donation Checkout a return URL; serve API on api.allour.wiki
da23043 Return store buyers to allour.wiki, not the unresolved pckt.wiki
ec8124c Add a Stripe store for merch and digital goods
```
