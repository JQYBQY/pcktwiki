<script setup lang="ts">
import { RouterLink } from 'vue-router'
import type { RecentChangeTeaser } from '@/lib/lichen/recent-changes'
import WikiPortalBox from '@/components/WikiPortalBox.vue'
import RecentChangesList from '@/components/RecentChangesList.vue'

defineProps<{
  ownerHandle: string
  wikiSlug: string
  recentChanges: RecentChangeTeaser[]
}>()
</script>

<template>
  <WikiPortalBox title="Recent changes" accent="green">
    <RecentChangesList
      :changes="recentChanges"
      :owner-handle="ownerHandle"
      :wiki-slug="wikiSlug"
    />
    <RouterLink
      class="portal-more"
      :to="`/@${ownerHandle}/${wikiSlug}/recent`"
    >
      All recent changes →
    </RouterLink>
  </WikiPortalBox>
</template>

<style scoped>
.portal-more {
  display: inline-block;
  margin-top: 0.75rem;
  font-size: 0.8125rem;
  font-weight: 600;
}
</style>
