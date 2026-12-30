<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { cursorShake, type CursorSample } from '@/lib/osean-cursor'

// The storefront has a separate palette for the cursor and its trail.
const cursorColors = [
  '#ff1828', '#7ed400', '#56bfff', '#f98afb', '#ffb929',
  '#9876f5', '#2cceb0', '#ff885c', '#529bff',
]

const cursorFrames = new Map<string, string>()
function cursorImage(color: string, scale: number, external: boolean) {
  const rounded = Math.round(scale * 40) / 40
  const key = `${color}:${rounded}:${external}`
  const saved = cursorFrames.get(key)
  if (saved) return saved
  const size = Math.max(32, 2 * Math.ceil((22 * rounded + 4) / 2))
  const center = size / 2
  const shape = external
    ? `<g fill="none" stroke="${color}"><circle r="9" stroke-width="2"/><rect x="-4.5" y="-3.5" width="9" height="7" rx="1" stroke-width="1.5"/><path d="M-4 -1H4" stroke-width="1.5"/></g>`
    : `<circle r="7.5" fill="${color}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><g transform="translate(${center} ${center}) scale(${rounded})">${shape}</g></svg>`
  const cursor = `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${center} ${center}`
  if (cursorFrames.size >= 120) {
    const oldest = cursorFrames.keys().next().value
    if (oldest) cursorFrames.delete(oldest)
  }
  cursorFrames.set(key, cursor)
  return cursor
}

const echoLayer = ref<HTMLElement | null>(null)
let cleanup: (() => void) | undefined

onMounted(() => {
  const root = document.documentElement
  const finePointer = window.matchMedia('(any-hover: hover) and (any-pointer: fine) and (forced-colors: none)')
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const controller = new AbortController()
  const options = { signal: controller.signal, passive: true }
  const echoes = [...(echoLayer.value?.querySelectorAll('span') ?? [])]
  const interactive = 'a, button, label, summary, input, select, [role="button"], [role="tab"], [role="menuitem"]'
  const native = [
    'input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])',
    ':disabled', '[aria-disabled="true"]', '[aria-busy="true"]', '[draggable="true"]',
    '[data-cursor="native"]', 'iframe', 'object', 'embed',
  ].join(', ')
  let previous: { x: number; y: number } | undefined
  let colorIndex = 0
  let nextEcho = 0
  let lastColor = -Infinity
  let lastEcho = -Infinity
  let renderedCursor: string | undefined
  const samples: CursorSample[] = []
  let external = false
  let pressed = false
  let pressScale = 1
  let locateScale = 1
  let pressFrame = 0
  let locateFrame = 0
  let targetFrame = 0
  let locateTimer: ReturnType<typeof setTimeout> | undefined

  function paint() {
    const cursor = cursorImage(cursorColors[colorIndex]!, pressScale * locateScale, external)
    if (renderedCursor === cursor) return
    root.style.setProperty('--osean-cursor', cursor)
    renderedCursor = cursor
  }

  const easeOut = (progress: number) => 1 - (1 - progress) ** 3

  function animatePress(next: boolean) {
    if (pressed === next) return
    pressed = next
    cancelAnimationFrame(pressFrame)
    if (reducedMotion.matches) {
      pressScale = next ? 0.72 : 1
      paint()
      return
    }
    const from = pressScale
    const started = performance.now()
    const duration = next ? 110 : 360
    function step(now: number) {
      const progress = Math.min(1, (now - started) / duration)
      if (next) pressScale = from + (0.72 - from) * easeOut(progress)
      else if (progress < 0.55) pressScale = from + (1.12 - from) * easeOut(progress / 0.55)
      else pressScale = 1.12 - 0.12 * easeOut((progress - 0.55) / 0.45)
      paint()
      pressFrame = progress < 1 ? requestAnimationFrame(step) : 0
    }
    pressFrame = requestAnimationFrame(step)
  }

  function animateLocate(next: number, duration: number) {
    cancelAnimationFrame(locateFrame)
    const from = locateScale
    const started = performance.now()
    function step(now: number) {
      const progress = Math.min(1, (now - started) / duration)
      locateScale = from + (next - from) * easeOut(progress)
      paint()
      locateFrame = progress < 1 ? requestAnimationFrame(step) : 0
    }
    locateFrame = requestAnimationFrame(step)
  }

  function trackShake(x: number, y: number, time: number, buttons: number) {
    if (buttons || reducedMotion.matches) { samples.length = 0; return }
    const last = samples.at(-1)
    if (last && time - last.time > 140) samples.length = 0
    else if (last && Math.hypot(x - last.x, y - last.y) < 10) return
    samples.push({ x, y, time })
    while (samples.length > 48 || samples[0].time < time - 420) samples.shift()
    if (!cursorShake(samples)) return
    if (!locateTimer) animateLocate(3, 120)
    clearTimeout(locateTimer)
    locateTimer = setTimeout(() => {
      locateTimer = undefined
      animateLocate(1, 180)
    }, 320)
  }

  function setTarget(target: Element | null) {
    const link = target?.closest<HTMLAnchorElement>('a[href]')
    external = !!link && (link.dataset.cursor === 'open' ||
      (/^https?:$/.test(link.protocol) && link.origin !== location.origin))
    paint()
  }

  function clearCursor() {
    previous = undefined
    renderedCursor = undefined
    external = pressed = false
    pressScale = locateScale = 1
    samples.length = 0
    clearTimeout(locateTimer)
    locateTimer = undefined
    cancelAnimationFrame(pressFrame)
    cancelAnimationFrame(locateFrame)
    cancelAnimationFrame(targetFrame)
    targetFrame = 0
    root.classList.remove('osean-cursor-active')
    root.style.removeProperty('--osean-cursor')
    for (const echo of echoes) echo.getAnimations().forEach((animation) => animation.cancel())
  }

  function moveCursor(event: PointerEvent) {
    const target = event.target instanceof Element ? event.target : null
    if (event.pointerType !== 'mouse' || !finePointer.matches || document.hidden || document.pointerLockElement || target?.closest(native)) {
      if (previous) clearCursor()
      return
    }

    const now = performance.now()
    const moved = !previous || event.clientX !== previous.x || event.clientY !== previous.y
    const color = cursorColors[colorIndex]!
    if (previous && moved && !reducedMotion.matches && now - lastEcho >= 22) {
      const echo = echoes[nextEcho++ % echoes.length]!
      echo.getAnimations().forEach((animation) => animation.cancel())
      echo.style.left = `${previous.x}px`
      echo.style.top = `${previous.y}px`
      echo.style.backgroundColor = color
      echo.animate([
        { opacity: 0.38, scale: 0.95 },
        { opacity: 0, scale: 0.25 },
      ], { duration: 420, easing: 'ease-out' })
      lastEcho = now
    }

    if (moved) trackShake(event.clientX, event.clientY, now, event.buttons)
    if (moved && !reducedMotion.matches && !target?.closest(interactive) && now - lastColor >= 100) {
      colorIndex = (colorIndex + 1 + Math.floor(Math.random() * (cursorColors.length - 1))) % cursorColors.length
      lastColor = now
    }

    setTarget(target)
    animatePress(Boolean(event.buttons & 1))
    if (!previous) root.classList.add('osean-cursor-active')
    previous = { x: event.clientX, y: event.clientY }
  }

  root.addEventListener('pointermove', moveCursor, options)
  root.addEventListener('pointerover', moveCursor, options)
  root.addEventListener('pointerdown', moveCursor, options)
  window.addEventListener('pointerup', () => animatePress(false), options)
  window.addEventListener('scroll', () => {
    if (!previous || targetFrame) return
    targetFrame = requestAnimationFrame(() => {
      targetFrame = 0
      if (!previous) return
      const target = document.elementFromPoint(previous.x, previous.y)
      if (!target || target.closest(native)) clearCursor()
      else setTarget(target)
    })
  }, { ...options, capture: true })
  window.addEventListener('resize', clearCursor, options)
  window.addEventListener('pagehide', clearCursor, options)
  document.addEventListener('pointerlockchange', clearCursor, options)
  root.addEventListener('pointerleave', clearCursor, options)
  root.addEventListener('pointercancel', clearCursor, options)
  root.addEventListener('dragstart', clearCursor, options)
  window.addEventListener('blur', clearCursor, options)
  window.addEventListener('keydown', clearCursor, options)
  document.addEventListener('visibilitychange', clearCursor, options)
  finePointer.addEventListener('change', clearCursor, options)
  reducedMotion.addEventListener('change', clearCursor, options)

  cleanup = () => {
    controller.abort()
    clearCursor()
  }
})

onUnmounted(() => cleanup?.())
</script>

<template>
  <div class="osean-floating-circles" aria-hidden="true">
    <span v-for="circle in 8" :key="circle" />
  </div>
  <Teleport to="body">
    <div ref="echoLayer" class="osean-cursor-echoes" aria-hidden="true">
      <span v-for="echo in 12" :key="echo" />
    </div>
  </Teleport>
</template>

<style scoped>
.osean-floating-circles,
.osean-cursor-echoes {
  position: fixed;
  inset: 0;
  overflow: clip;
  pointer-events: none;
}

.osean-floating-circles {
  z-index: -1;
  opacity: var(--osean-circle-opacity);
  /* Keep the strongest color in the margins around the reading column. */
  mask-image: linear-gradient(90deg, #000 6%, #0005 26%, #0005 74%, #000 94%);
}

.osean-floating-circles > span {
  position: absolute;
  left: var(--circle-x);
  top: var(--circle-y);
  width: var(--circle-size);
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--circle-color);
  animation: osean-floating-circle var(--circle-duration, 24s) var(--circle-delay) linear infinite;
}

.osean-floating-circles > span:nth-child(6n + 1) { --circle-color: #00dfab; }
.osean-floating-circles > span:nth-child(6n + 2) { --circle-color: #6236ff; }
.osean-floating-circles > span:nth-child(6n + 3) { --circle-color: #ff571a; }
.osean-floating-circles > span:nth-child(6n + 4) { --circle-color: #ffdd00; }
.osean-floating-circles > span:nth-child(6n + 5) { --circle-color: #f773db; }
.osean-floating-circles > span:nth-child(6n + 6) { --circle-color: #37baff; }

.osean-floating-circles > span:nth-child(1) { --circle-x: 4%; --circle-y: 28%; --circle-size: 20px; --circle-delay: -3s; }
.osean-floating-circles > span:nth-child(2) { --circle-x: 19%; --circle-y: 76%; --circle-size: 9px; --circle-delay: -12s; --circle-duration: 23s; }
.osean-floating-circles > span:nth-child(3) { --circle-x: 34%; --circle-y: 49%; --circle-size: 5px; --circle-delay: -8s; --circle-duration: 26s; }
.osean-floating-circles > span:nth-child(4) { --circle-x: 48%; --circle-y: 20%; --circle-size: 13px; --circle-delay: -16s; --circle-duration: 27s; }
.osean-floating-circles > span:nth-child(5) { --circle-x: 62%; --circle-y: 87%; --circle-size: 16px; --circle-delay: -5s; --circle-duration: 25s; }
.osean-floating-circles > span:nth-child(6) { --circle-x: 76%; --circle-y: 38%; --circle-size: 7px; --circle-delay: -10s; --circle-duration: 20s; }
.osean-floating-circles > span:nth-child(7) { --circle-x: 89%; --circle-y: 68%; --circle-size: 12px; --circle-delay: -9s; --circle-duration: 29s; }
.osean-floating-circles > span:nth-child(8) { --circle-x: 95%; --circle-y: 21%; --circle-size: 8px; --circle-delay: -15s; --circle-duration: 22s; }

@keyframes osean-floating-circle {
  from { transform: translate3d(-8px, 40px, 0); opacity: 0; }
  8%, 88% { opacity: 1; }
  to { transform: translate3d(8px, -160px, 0); opacity: 0; }
}

.osean-cursor-echoes {
  z-index: 9999;
  contain: strict;
}

.osean-cursor-echoes > span {
  position: absolute;
  width: 15px;
  aspect-ratio: 1;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .osean-floating-circles > span { animation: none; }
  .osean-cursor-echoes { display: none; }
}

@media (any-hover: none) {
  .osean-cursor-echoes { display: none; }
}

@media (forced-colors: active) {
  .osean-floating-circles,
  .osean-cursor-echoes { display: none; }
}
</style>
