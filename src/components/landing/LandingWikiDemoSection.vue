<script setup lang="ts">
import { defineAsyncComponent, onMounted, onUnmounted, ref } from 'vue'

const section = ref<HTMLElement | null>(null)
const readyToLoad = ref(false)
const demoLoaded = ref(false)
let observer: IntersectionObserver | null = null

const LandingWikiDemo = defineAsyncComponent(async () => {
  const { default: demo } = await import('@/components/landing/LandingWikiDemo.vue')
  demoLoaded.value = true
  return demo
})

onMounted(() => {
  if (!section.value || typeof IntersectionObserver === 'undefined') {
    readyToLoad.value = true
    return
  }
  observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    readyToLoad.value = true
    observer?.disconnect()
  })
  observer.observe(section.value)
})

onUnmounted(() => observer?.disconnect())
</script>

<template>
  <section ref="section" id="wiki-demo" class="landing-wiki-demo" aria-label="Interactive wiki demo">
    <div class="landing-wiki-demo-inner" :class="{ 'demo-pending': !demoLoaded }">
      <LandingWikiDemo v-if="readyToLoad" />
    </div>
  </section>
</template>

<style scoped>
.landing-wiki-demo {
  padding: 2rem clamp(1rem, 3vw, 2.5rem);
  background: var(--pckt-bg);
  border-bottom: 1px solid var(--pckt-border);
}

.landing-wiki-demo-inner {
  max-width: 88rem;
  margin: 0 auto;
}

.demo-pending {
  min-height: 26rem;
}

@media (max-width: 767px) {
  .demo-pending {
    min-height: 39rem;
  }
}
</style>
