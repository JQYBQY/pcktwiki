import svg from '/brand-assets/joyboy-wordmark.svg?raw'

const storageKey = 'pckt.joyboy.wordmark-colors'
const fill = /fill="(#[0-9a-f]{6})"/gi
const palette = Array.from(svg.matchAll(fill), (match) => match[1]!)
let wordmark: string | undefined

export function joyboyWordmarkSource(): string {
  if (wordmark) return wordmark

  const colors = [...palette]
  for (let i = colors.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const color = colors[i]!
    colors[i] = colors[j]!
    colors[j] = color
  }

  try {
    // Keep neighboring reloads distinct while leaving the palette intact.
    if (colors.join(',') === sessionStorage.getItem(storageKey)) {
      colors.push(colors.shift()!)
    }
    sessionStorage.setItem(storageKey, colors.join(','))
  } catch {
    // Storage can be blocked. The wordmark still gets a fresh shuffle.
  }

  let index = 0
  const randomized = svg.replace(fill, () => `fill="${colors[index++]}"`)
  wordmark = `data:image/svg+xml,${encodeURIComponent(randomized)}`
  return wordmark
}
