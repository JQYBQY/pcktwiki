import { watchPostEffect } from 'vue'

/** Keep a manual popover attached to its trigger as the viewport or content changes. */
export function useAnchoredPopover(
  elements: () => { anchor: HTMLElement; panel: HTMLElement } | undefined,
  align: 'center' | 'end' = 'center',
) {
  watchPostEffect((onCleanup) => {
    const target = elements()
    if (!target) return
    const { anchor, panel } = target
    if (panel.showPopover && !panel.matches(':popover-open')) panel.showPopover()

    const viewport = window.visualViewport
    const inset = 8
    const gap = 4
    let frame = 0

    function position() {
      frame = 0
      const leftEdge = (viewport?.offsetLeft ?? 0) + inset
      const topEdge = (viewport?.offsetTop ?? 0) + inset
      const width = Math.max(0, (viewport?.width ?? document.documentElement.clientWidth) - inset * 2)
      const height = Math.max(0, (viewport?.height ?? document.documentElement.clientHeight) - inset * 2)
      const bottom = topEdge + height
      const trigger = anchor.getBoundingClientRect()
      panel.style.maxWidth = `${width}px`

      const naturalHeight = panel.scrollHeight + panel.offsetHeight - panel.clientHeight
      const roomBelow = bottom - trigger.bottom - gap
      const roomAbove = trigger.top - topEdge - gap
      const above = naturalHeight > roomBelow && roomAbove > roomBelow
      const available = Math.min(height, Math.max(120, above ? roomAbove : roomBelow))
      panel.style.maxHeight = `${available}px`

      const { width: panelWidth, height: panelHeight } = panel.getBoundingClientRect()
      const x = align === 'end' ? trigger.right - panelWidth : trigger.left + (trigger.width - panelWidth) / 2
      const y = above ? trigger.top - gap - panelHeight : trigger.bottom + gap
      panel.style.left = `${Math.max(leftEdge, Math.min(x, leftEdge + width - panelWidth))}px`
      panel.style.top = `${Math.max(topEdge, Math.min(y, bottom - panelHeight))}px`
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(position)
    }

    position()
    const resize = new ResizeObserver(schedule)
    resize.observe(panel)
    resize.observe(anchor)
    const events = new AbortController()
    const options = { passive: true, signal: events.signal }
    window.addEventListener('scroll', schedule, { ...options, capture: true })
    window.addEventListener('resize', schedule, options)
    viewport?.addEventListener('scroll', schedule, options)
    viewport?.addEventListener('resize', schedule, options)
    onCleanup(() => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      events.abort()
    })
  })
}
