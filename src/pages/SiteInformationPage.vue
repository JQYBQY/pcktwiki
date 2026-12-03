<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useShareMeta } from '@/composables/useShareMeta'

const route = useRoute()
const privacy = computed(() => route.name === 'privacy')
const title = computed(() => privacy.value ? 'Privacy' : 'Shipping and order help')
const description = computed(() => privacy.value
  ? 'How pckt.wiki handles wiki data, donations, and orders.'
  : 'Shipping, tracking, downloads, and help with your store order.')
useShareMeta({ title, description })

const configuredEmail = (import.meta.env.VITE_SUPPORT_EMAIL ?? '').trim()
const supportEmail = /^[\w.+%-]+@[\w.-]+\.[a-z]+$/i.test(configuredEmail) ? configuredEmail : ''
const policyLinks = [
  { label: 'Store terms', url: import.meta.env.VITE_STORE_TERMS_URL },
  { label: 'Returns and refunds policy', url: import.meta.env.VITE_STORE_RETURNS_URL },
].filter(({ url }) => typeof url === 'string' && URL.parse(url)?.protocol === 'https:')
</script>

<template>
  <article class="info-page">
    <RouterLink :to="privacy ? '/' : '/store'" class="muted">{{ privacy ? '← Home' : '← Store' }}</RouterLink>
    <h1>{{ title }}</h1>

    <template v-if="privacy">
      <h2>Wiki data</h2>
      <p>
        Published wiki pages, revisions, and membership records are stored in your AT Protocol
        repository. Unlisted wikis are hidden from listings and nonmembers in this app.
        Their published records remain readable on the AT Protocol network.
      </p>
      <p>
        Your browser stores preferences, local drafts, and copies of pages for offline reading.
        Your account provider handles sign-in.
      </p>

      <h2>Payments and orders</h2>
      <p>
        Stripe processes payments. The site keeps order details and the contact and shipping
        information needed to handle an order. For print-on-demand items, we share the item
        and delivery details with Printful so it can produce and ship them.
      </p>
      <p>
        If you opt into supporter credits, the name, handle, or link you supply may appear
        on the public supporters page.
      </p>
      <RouterLink to="/store/help">Order help</RouterLink>
    </template>

    <template v-else>
      <h2>Shipping and tracking</h2>
      <p>
        Choose a destination before checkout to see the shipping charge. Items printed on
        demand are made after payment and can arrive separately from items we ship ourselves.
        Printful tracking appears on your order page when available.
      </p>
      <h2>Downloads</h2>
      <p>
        Digital items appear on the order page once payment clears. Bookmark that page
        and keep its address private.
      </p>
      <h2>Returns and refunds</h2>
      <ul v-if="policyLinks.length">
        <li v-for="policy in policyLinks" :key="policy.label">
          <a :href="policy.url">{{ policy.label }}</a>
        </li>
      </ul>
      <p v-if="supportEmail">Contact support before returning an item. Include the email address you used at checkout.</p>
      <p v-else>Keep your payment receipt and check it for the seller’s support details.</p>
      <RouterLink to="/privacy">Privacy</RouterLink>
    </template>

    <p v-if="supportEmail"><a :href="`mailto:${supportEmail}`">Email support</a></p>
  </article>
</template>

<style scoped>
.info-page {
  width: min(100% - 2rem, 43rem);
  margin: 2.5rem auto 4rem;
  line-height: 1.65;
}

.info-page h1,
.info-page h2 {
  font-family: var(--pckt-font-serif);
  line-height: 1.2;
}

.info-page h1 {
  margin: .65rem 0 1.5rem;
  font-size: clamp(2rem, 6vw, 3rem);
}

.info-page h2 {
  margin: 1.65rem 0 .45rem;
}

.info-page p {
  margin: 0 0 .85rem;
}
</style>
