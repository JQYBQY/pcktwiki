import { assetUrl } from '@/lib/base-url'
import { PCKT_WORDMARK_COLORS } from '@/lib/pckt-brand-color'
import { sparkLogomarkSvg } from '@/lib/pckt-spark-logomark'

export function setFaviconSparkColor(sparkColor: string): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]')
  if (!link) return

  const href = sparkColor === PCKT_WORDMARK_COLORS[0]
    ? assetUrl('spark-favicon.svg')
    : `data:image/svg+xml,${encodeURIComponent(sparkLogomarkSvg(sparkColor))}`
  if (link.getAttribute('href') !== href) link.href = href
}
