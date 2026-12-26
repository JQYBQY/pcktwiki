# Donations and store worker

A small Cloudflare Worker + D1 database that gives pckt.wiki a live donations
page — one-time and monthly support via Stripe, live totals, and an automatic
supporters credits wall — and a storefront for merch and digital goods.

The design copies two proven setups:

- **support.mesh2motion.org** — the payment flow. The browser fetches a
  publishable key and Checkout Session client secrets from this worker and
  mounts Stripe's Embedded Checkout inline. No secret key ever ships to the
  client.
- **fund.blender.org** — the credits model. Every completed payment is
  recorded by a Stripe webhook, and the donate page shows live totals, a
  "latest activity" feed, and tiered supporter credits (companies and
  individuals) for donors who opted in at checkout.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/config` | Stripe publishable key, tiers, available products and shipping regions |
| POST | `/api/donations/checkout` | Create an Embedded Checkout Session → `{ clientSecret }` |
| GET | `/api/donations/summary` | Total raised, supporter count, monthly total, recent activity |
| GET | `/api/donations/credits` | Corporate / individual / past / one-time supporter lists |
| POST | `/api/store/checkout` | Create a hosted Checkout Session for a cart → `{ url }` |
| GET | `/api/store/order?session_id=…` | Paid order items, download links and Printful tracking |
| GET | `/api/store/download?token=…` | Stream a file from the private downloads bucket |
| POST | `/api/webhook` | Stripe webhook target (signature-verified) |

`/api/donations/summary` and `/api/donations/credits` are public reads.
`/api/config` and `/api/donations/checkout` only answer requests whose
`Origin` is listed in `ALLOWED_ORIGINS`. Store reads (`/api/store/order`,
`/api/store/download`) stay public because the buyer arrives from Stripe
without an account; their secrets are the session id and the random download
token.

## Store

Products live in `src/catalog.ts`, not in Stripe. Each row carries an id, a
price in cents, and a `kind`:

| `kind` | Fulfilment |
| --- | --- |
| `physical` | You pack and post it. Checkout collects a shipping address. |
| `pod` | Printful produces and ships it. Checkout collects a shipping address and the buyer picks a synced variant. |
| `digital` | No shipping. The buyer gets a download token after payment. |

Only rows without `active: false` are listed and orderable. Checkout sends
inline `price_data`, so no Products or Prices need to exist in the Stripe
dashboard before the first sale — and a tampered cart cannot change a price,
because the browser only sends ids and quantities.

Checkout saves the prices, options and fulfilment details before creating the
Stripe session. Catalog changes apply to new checkouts. A mixed cart uses
one regional shipping rate and can ship in separate packages.

### Printful tees and hoodies

1. Create the products in Printful and sync the design for each size and color.
   Assign the store's **sync variant ID** to each choice in
   `src/catalog.ts`. A variant has this shape:
   `{ id: 'black-m', label: 'Black / M', syncVariantId: 123456 }`.
   Confirm the final retail prices, availability, destinations, and shipping
   cost before activating the catalog entries.
2. Set `PRINTFUL_API_TOKEN` as a Worker secret with order read/write
   access. For an account-level token, set `PRINTFUL_STORE_ID` to the intended
   store. Configure Printful billing before confirming orders.
3. When Stripe reports a paid live order, the Worker queues its Printful
   items. A scheduled check runs every 15 minutes and creates one draft per
   paid order. Review and confirm the draft in Printful. Set
   `PRINTFUL_AUTO_CONFIRM=true` to opt into automatic confirmation and the
   associated Printful production charges.
4. The Worker checks active orders for tracking every 30 minutes when there
   is no backlog. Buyers can see tracking on their order page. Sandbox
   payments stay in the local order ledger. Automated tests cover the
   provider interaction using mocked Printful responses.

Inspect jobs in D1:

```sql
SELECT external_id, printful_id, status, attempts, last_error
FROM store_printful_orders
WHERE status IN ('queued', 'draft', 'needs_attention', 'failed');
```

If Printful reports a failure, check the order in Printful before retrying.
After correcting a failed or paused order, reset `attempts = 0` and
`next_attempt_at = 0` for its `external_id` to resume syncing. Before issuing
a refund, check and cancel Printful fulfilment where possible. Stripe refunds
and Printful cancellations are operated separately.

### Private downloads

Create an R2 bucket with public access disabled, bind it as `DOWNLOADS` in
Wrangler, and set each digital product's `downloadKey` to its R2 object key.
Checkout checks the file exists. The order page gives the buyer a link that
streams the file through the Worker and allows up to 25 redemptions.
If a buyer loses the link, verify their Stripe receipt and checkout email
and resend their private `/store/thanks?session_id=…` URL.

The storefront is `/store`; Stripe returns to `/store/thanks`. Both hide
unless `VITE_DONATIONS_API_URL` is set, same as the donate page.

## Setup

Requires a [Stripe](https://dashboard.stripe.com/register) account and
[Node](https://nodejs.org). All commands run from this `worker/` directory.

### 1. Install and create the database

```sh
npm install
npx wrangler login
npx wrangler d1 create donations
```

Copy the `database_id` from the output into `wrangler.jsonc`, then create the
tables:

```sh
npm run db:schema
```

Apply migrations before deploying the new Worker. They adopt existing
installations and classify their historical donations as sandbox rows,
matching this project's deployed Stripe mode. Operators with historical
live donations must classify those records for their own account.

Before deploying, check the target schema from this directory. This read-only query lists missing tables and columns. An empty result checks names only. Also confirm migration history, column types, historical payment mode and the intended binding. Use query mode for this check because remote file mode runs a D1 import.

```sh
npx wrangler d1 execute donations --remote --command "$(cat db/check-schema.sql)" --json
```

### 2. Add your Stripe keys as secrets

From the Stripe dashboard API keys page take the **secret key**
(`sk_live_…` / `sk_test_…`) and the **publishable key** (`pk_live_…`):

```sh
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_PUBLISHABLE_KEY
```

### 3. Deploy and register the webhook

```sh
npx wrangler deploy
```

Note the deployed URL (e.g. `https://pcktwiki-donations.<your-subdomain>.workers.dev`).

In the Stripe dashboard → **Developers → Webhooks → Add endpoint**:

- Endpoint URL: `https://<your-worker-url>/api/webhook`
- Events:
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `invoice.paid`
  - `customer.subscription.deleted`
  - `customer.subscription.updated`

Copy the signing secret (`whsec_…`) into the worker:

```sh
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

### 4. Point the site at the worker

In `wrangler.jsonc`, put your site's origin (and `http://127.0.0.1:5173` for
local dev) in `ALLOWED_ORIGINS`, and the public origin buyers return to after
checkout in `SITE_URL`, then redeploy. In the site repo, set:

```sh
VITE_DONATIONS_API_URL=https://<your-worker-url>
```

and rebuild/redeploy the site. The **Donate** and **Store** links appear
automatically. Configure `VITE_SUPPORT_EMAIL`, `VITE_STORE_TERMS_URL`, and
`VITE_STORE_RETURNS_URL` for the support contact and approved policies. For
GitHub Pages set the corresponding `STORE_SUPPORT_EMAIL`, `STORE_TERMS_URL`,
and `STORE_RETURNS_URL` repository variables. Enable
`STORE_AUTOMATIC_TAX=true` after configuring Stripe Tax.

## Testing

Stripe test mode lets you run the whole flow without real money. Use test keys
in steps 2–3, then run `npx wrangler dev` locally (apply the schema with
`npm run db:schema:local` first) and pay with the test card `4242 4242 4242
4242`, any future expiry and CVC. For local webhook delivery:

```sh
stripe listen --forward-to localhost:8787/api/webhook
```

The ledger filters donation metrics and credits by Stripe mode. When
switching to live keys, configure the live webhook with its own signing
secret and confirm the customer email settings. Use a manual receipt
in the sandbox and verify automatic delivery once live.

## How the pieces fit together

1. Visitor picks an amount (one-time or monthly tier) and fills in an optional
   display name, company, and link, plus a "list me on the supporters page"
   checkbox. Signed-in visitors get their AT Protocol handle prefilled.
2. `POST /api/donations/checkout` validates the amount (currently $1–$10,000)
   and opens a Checkout Session — `mode: payment` for one-time,
   `mode: subscription` with a monthly price for supporters — with the credit
   info stashed in session metadata.
3. The site mounts Stripe Embedded Checkout with the returned client secret.
   Card details go straight from the browser to Stripe; the wiki never sees
   them.
4. When the payment completes, Stripe calls `/api/webhook`. The worker
   verifies the signature, records the payment in D1 (idempotent by Stripe
   event id), and upserts the supporter: name/company/link/tier, plus the
   active subscription for monthly donors.
5. Renewals arrive as `invoice.paid` (`billing_reason: subscription_cycle`)
   and extend the supporter's total. Cancellations (`customer.subscription.*`)
   mark the supporter inactive — they move to "Past supporters" and stop
   counting toward the monthly total, like the Blender fund does.
6. The donate page reads `/api/donations/summary` and
   `/api/donations/credits` and renders the live numbers and the credits
   wall.

## Customizing

Prepare the [store terms, shipping, and returns copy](../docs/store-policies-draft.md) before enabling real products. The existing order help page displays the configured support email and approved policy links.

- **Tiers**: edit `TIERS` in `src/config.ts` (labels, amounts). The site
  picks the tier list up from `/api/config` — no frontend change needed.
- **Currency**: set `CURRENCY` in `wrangler.jsonc` (ISO code, lowercase).
- **Amount limits**: `MIN_AMOUNT` / `MAX_AMOUNT` in `src/config.ts`.
- **Corporate logos**: corporate sponsors are listed under the company name
  with a link; the Blender-style logo wall is a natural next step (add a logo
  URL column to `supporters` and render it in
  `SupportersCredits.vue`).
- **Receipts**: enable successful-payment and refund emails for live payments
  in Stripe. Configure subscription invoice emails in Stripe Billing.

## Privacy notes

- Donor names/credits are strictly opt-in via the checkout checkbox.
- The "latest activity" feed shows unlisted donors as "Someone".
- The `donor_handle` metadata is client-supplied; anyone could claim a handle
  they don't own. If that ever matters, have the worker verify the handle via
  a signed challenge from the site before storing it.

## Security posture

- **Webhook auth**: every event is verified with `constructEventAsync` and the
  signing secret; bodies over 400 KB are rejected, and the `donations.event_id`
  UNIQUE constraint makes processing exactly-once — retries after partial
  failures replay a transactional D1 batch instead of double-counting.
- **Input validation**: amounts must be whole numbers within `MIN_AMOUNT`–
  `MAX_AMOUNT`, intervals are whitelisted, and donor strings/URLs are
  length-capped and scheme-checked before storage.
- **Abuse limits**: `/api/config` and `/api/donations/checkout` are rate
  limited per IP (20/min) via the Workers rate-limit binding, and only answer
  origins listed in `ALLOWED_ORIGINS`.
- **SQL**: every query uses bound parameters; there is no string-built SQL
  from request data.
