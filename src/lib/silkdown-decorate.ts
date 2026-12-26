import type { EditorSelection, Text } from '@codemirror/state'
import { Decoration } from '@codemirror/view'

export const HIDE = Decoration.replace({})
export const MUTED_MARK = Decoration.mark({ class: 'sd-mark' })

export function selectionTouchesRange(
  doc: Text,
  sel: EditorSelection,
  from: number,
  to: number,
): boolean {
  const cursorLine = doc.lineAt(sel.main.head).number
  const startLine = doc.lineAt(from).number
  const endLine = doc.lineAt(to).number
  return cursorLine >= startLine && cursorLine <= endLine
}
