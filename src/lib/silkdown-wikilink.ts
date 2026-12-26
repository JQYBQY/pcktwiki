import { RangeSetBuilder, type EditorState, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type PluginValue,
  type ViewUpdate,
} from '@codemirror/view'
import { CATEGORY_PREFIX } from '@/lib/lichen/content-meta'
import { HIDE, MUTED_MARK } from '@/lib/silkdown-decorate'

const WIKILINK_RE = /\[\[([^\]]+)\]\]/g

const WIKILINK_MARK = Decoration.mark({ class: 'sd-wikilink' })
const CATEGORY_MARK = Decoration.mark({ class: 'sd-category' })
const FORK_MARK = Decoration.mark({ class: 'sd-fork' })

function decorateWikilinks(state: EditorState): DecorationSet {
  const { doc, selection } = state
  const cursorLine = doc.lineAt(selection.main.head).number
  const builder = new RangeSetBuilder<Decoration>()

  for (let lineNumber = 1; lineNumber <= doc.lines; lineNumber += 1) {
    const line = doc.line(lineNumber)
    const text = line.text
    WIKILINK_RE.lastIndex = 0

    let match = WIKILINK_RE.exec(text)
    while (match) {
      const fullStart = line.from + match.index
      const fullEnd = fullStart + match[0].length
      const innerStart = fullStart + 2
      const innerEnd = fullEnd - 2
      const inner = match[1]
      const bracket = lineNumber === cursorLine ? MUTED_MARK : HIDE

      const mark = inner.startsWith(CATEGORY_PREFIX)
        ? CATEGORY_MARK
        : inner.startsWith('@')
          ? FORK_MARK
          : WIKILINK_MARK

      builder.add(fullStart, innerStart, bracket)
      builder.add(innerStart, innerEnd, mark)
      builder.add(innerEnd, fullEnd, bracket)

      match = WIKILINK_RE.exec(text)
    }
  }

  return builder.finish()
}

export function wikiLinkExtension(): Extension {
  return ViewPlugin.fromClass(
    class implements PluginValue {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = decorateWikilinks(view.state)
      }

      update(update: ViewUpdate) {
        const { state, startState } = update
        if (!update.docChanged) {
          if (!update.selectionSet) return
          // Only the main cursor's line determines which brackets are visible.
          const line = state.doc.lineAt(startState.selection.main.head)
          const head = state.selection.main.head
          if (head >= line.from && head <= line.to) return
        }
        this.decorations = decorateWikilinks(state)
      }
    },
    { decorations: (value) => value.decorations },
  )
}

export const wikiSyntaxTheme = EditorView.baseTheme({
  '.sd-wikilink': {
    color: 'var(--pckt-red)',
    fontWeight: '600',
    textDecoration: 'none',
  },
  '.sd-category': {
    color: 'var(--pckt-blue-active)',
    fontWeight: '600',
    textDecoration: 'none',
  },
  '.sd-fork': {
    color: 'var(--pckt-red)',
    fontWeight: '600',
    textDecoration: 'none',
    fontStyle: 'italic',
  },
})
