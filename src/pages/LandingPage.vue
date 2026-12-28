<script setup lang="ts">
import { defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { LazyMotion, domAnimation } from 'motion-v'
import { RouterLink, useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { customWikiHandle } from '@/lib/host-routing'
import { markMotionEnterPlayed } from '@/composables/useMotionEnter'
import { usePageRestoreKey } from '@/composables/usePageRestoreKey'
import ColorStrip from '@/components/ColorStrip.vue'
import LandingIntroSection from '@/components/landing/LandingIntroSection.vue'
import LandingWikiDemoSection from '@/components/landing/LandingWikiDemoSection.vue'
import LandingFooterSection from '@/components/landing/LandingFooterSection.vue'
import LandingSignInCard from '@/components/landing/LandingSignInCard.vue'
import { getWatchlist, getUnseenWatchlistCount, subscribeWatchlist } from '@/lib/watchlist'

const ReadingShelf = defineAsyncComponent(() => import('@/components/ReadingShelf.vue'))
const LandingGuestFeedSection = defineAsyncComponent(() => import('@/components/landing/LandingGuestFeedSection.vue'))
const LandingCommunitySection = defineAsyncComponent(() => import('@/components/landing/LandingCommunitySection.vue'))

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const restoreKey = usePageRestoreKey()
const hostHandle = customWikiHandle(window.location.hostname)
const HandleProfilePage = defineAsyncComponent(() => import('@/pages/HandleProfilePage.vue'))

const activityOpen = ref(false)
watch(() => route.hash, (hash) => {
  if (hash === '#guest-feed') activityOpen.value = true
}, { immediate: true })

const watching = ref(false)
const unread = ref(0)
function refreshWatchlist() {
  const wikis = getWatchlist()
  watching.value = wikis.length > 0
  unread.value = getUnseenWatchlistCount(wikis, [])
}

const community = ref<HTMLElement>()
const showCommunity = ref(false)
let observer: IntersectionObserver | undefined
let unsubscribe: (() => void) | undefined
onMounted(() => {
  if (hostHandle) return
  refreshWatchlist()
  unsubscribe = subscribeWatchlist(refreshWatchlist)
  // The animated community links refresh featured wikis and their avatars.
  if (!community.value || typeof IntersectionObserver === 'undefined') {
    showCommunity.value = true
    return
  }
  observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    showCommunity.value = true
    observer?.disconnect()
  })
  observer.observe(community.value)
})
onUnmounted(() => {
  unsubscribe?.()
  observer?.disconnect()
})

onBeforeRouteLeave(() => {
  markMotionEnterPlayed()
})

// Only follow same-origin in-app paths — a crafted `?redirect=` must never
// steer the post-sign-in navigation.
const rawRedirect = route.query.redirect
const redirect =
  typeof rawRedirect === 'string' && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
    ? rawRedirect
    : undefined
if (auth.isAuthenticated && redirect) {
  router.replace(redirect)
}
</script>

<template>
  <HandleProfilePage v-if="hostHandle" :host-handle="hostHandle" />
  <LazyMotion v-else :features="domAnimation">
    <div class="landing">
      <div class="reading">
        <nav aria-label="Your library">
          <RouterLink v-if="auth.isAuthenticated" to="/dashboard">Your wikis</RouterLink>
          <RouterLink to="/library">Library &amp; local drafts</RouterLink>
          <RouterLink v-if="watching || auth.isAuthenticated" to="/feed">
            Following<span v-if="unread"> · {{ unread }} updated</span>
          </RouterLink>
        </nav>
        <ReadingShelf compact />
      </div>
      <div data-kb-section aria-label="Introduction">
        <LandingIntroSection :key="restoreKey" />
      </div>
      <ColorStrip />
      <div class="explore" id="guest-feed" data-kb-section>
        <button
          type="button" class="btn btn-ghost" aria-controls="activity" :aria-expanded="activityOpen"
          @click="activityOpen = !activityOpen"
        >
          {{ activityOpen ? 'Hide community updates' : 'See community updates' }}
        </button>
        <LandingSignInCard v-if="!auth.isAuthenticated && !auth.loading" compact anchor-id="get-started" />
      </div>
      <div id="activity" :hidden="!activityOpen">
        <LandingGuestFeedSection v-if="activityOpen" featured compact-header />
      </div>
      <div data-kb-section aria-label="Wiki demo">
        <LandingWikiDemoSection />
      </div>
      <div id="explore-wikis" ref="community" data-kb-section aria-label="Community">
        <LandingCommunitySection v-if="showCommunity" />
      </div>
      <div data-kb-section aria-label="Footer">
        <LandingFooterSection />
      </div>
    </div>
  </LazyMotion>
</template>

<style scoped>
.landing {
  width: 100%;
}

.reading {
  max-width: 88rem;
  margin-inline: auto;
  padding: 1rem clamp(1rem, 4vw, 1.5rem) 0;
}

.reading nav, .explore {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.75rem 1.5rem;
}

.reading nav {
  font: 700 0.875rem/1.5 var(--pckt-font-ui);
}

.explore {
  padding: 1.25rem;
}

.explore .sign-in-card {
  width: min(100%, 28rem);
  min-width: 0;
}

#explore-wikis {
  min-height: 18rem;
}
</style>
