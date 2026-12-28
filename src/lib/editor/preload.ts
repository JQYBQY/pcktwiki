/** Warm only on edit intent. A failed import still gets an explicit retry on click. */
export function warmEditor() {
  const network = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (!navigator.onLine || network?.saveData) return
  void import('@/components/WikiEditor.vue').catch(() => undefined)
}
