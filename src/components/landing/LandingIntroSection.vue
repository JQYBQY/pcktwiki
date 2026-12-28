<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import PcktBrand from '@/components/PcktBrand.vue'
import GlobalWikiSearch from '@/components/GlobalWikiSearch.vue'
import LandingWikiStarter from '@/components/landing/LandingWikiStarter.vue'

const WikiPortalColumns = defineAsyncComponent(() => import('@/components/WikiPortalColumns.vue'))
const route = useRoute()
const open = ref(false)
watch(() => route.hash, (hash) => {
  if (hash === '#wiki-portal') open.value = true
}, { immediate: true })
</script>

<template>
  <section class="intro" aria-labelledby="intro-title">
    <div class="intro-inner">
      <header class="intro-header landing-stack landing-stack-header">
        <PcktBrand size="lg" suffix=".wiki" animated class="intro-brand" />

        <h1 id="intro-title" class="intro-headline">
          Your wiki in your Pocket
        </h1>

        <GlobalWikiSearch class="intro-search" input-id="landing-wiki-search" />

        <ul class="intro-highlights" aria-label="Key ideas">
          <li>
            <span class="intro-dot intro-dot-red" aria-hidden="true" />
            Write wiki articles
          </li>
          <li>
            <span class="intro-dot intro-dot-green" aria-hidden="true" />
            Link articles together
          </li>
          <li>
            <span class="intro-dot intro-dot-blue" aria-hidden="true" />
            Explore public wikis
          </li>
        </ul>

        <div class="intro-actions">
          <RouterLink to="/wikis" class="btn btn-landing-green-tint btn-lg">
            Browse wikis
          </RouterLink>
          <RouterLink to="/learn#guide" class="intro-scroll-link">How it works</RouterLink>
        </div>
      </header>

      <LandingWikiStarter class="intro-starter" data-kb-section />

      <div id="wiki-portal" class="intro-portal">
        <button
          type="button" class="btn btn-ghost btn-sm" :aria-expanded="open" aria-controls="featured-reads"
          @click="open = !open"
        >
          {{ open ? 'Hide featured reads' : 'Explore featured reads' }}
        </button>
        <div id="featured-reads" :hidden="!open">
          <WikiPortalColumns v-if="open" />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.intro {
  padding: clamp(1rem, 3dvh, 1.5rem) clamp(1rem, 4vw, 1.5rem) clamp(2rem, 5dvh, 3rem);
  background: var(--pckt-bg);
}

.intro-inner {
  display: grid;
  align-items: center;
  gap: clamp(1.25rem, 3dvh, 1.75rem);
  max-width: 88rem;
  margin-inline: auto;
}

.intro-starter {
  width: min(100%, 38rem);
  box-sizing: border-box;
  justify-self: center;
}

@media (min-width: 840px) {
  .intro-inner {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  }

  .intro-portal {
    grid-column: 1 / -1;
  }
}

.intro-brand {
  display: inline-flex;
  margin-bottom: clamp(0.75rem, 2dvh, 1rem);
  color: inherit;
}

.intro-headline {
  margin: 0 0 0.5rem;
  max-width: 22ch;
  font-family: var(--pckt-font-ui);
  font-size: clamp(1.375rem, 4.5vw, 1.75rem);
  font-weight: 900;
  letter-spacing: -0.03em;
  line-height: 1.12;
  text-wrap: balance;
}

.intro-search {
  margin-bottom: 1rem;
}

.intro-highlights {
  list-style: none;
  margin: 0 0 1rem;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 0.875rem;
  justify-content: center;
  font-family: var(--pckt-font-ui);
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--pckt-text);
}

.intro-highlights li {
  display: flex;
  align-items: center;
  gap: 0.4375rem;
}

.intro-dot {
  width: 0.4375rem;
  height: 0.4375rem;
  border-radius: 50%;
  flex-shrink: 0;
}

.intro-dot-red {
  background: var(--pckt-red);
}

.intro-dot-green {
  background: var(--pckt-green);
}

.intro-dot-blue {
  background: var(--pckt-blue);
}

.intro-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
}

.intro-scroll-link {
  flex-basis: 100%;
  font-family: var(--pckt-font-ui);
  font-size: 0.875rem;
  font-weight: 700;
  color: var(--pckt-text-muted);
  text-decoration: none;
}

.intro-scroll-link:hover {
  color: var(--pckt-text);
  text-decoration: underline;
}

.intro-portal {
  width: min(88rem, 100%);
  max-width: 100%;
  margin-inline: auto;
}

.intro-portal > button {
  display: block;
  margin: 0 auto 0.75rem;
}
</style>
