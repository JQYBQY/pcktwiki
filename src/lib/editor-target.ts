import type { EditorInsertAction, EditorInsertResult } from '@/lib/editor-insert'

export interface EditorTarget {
  readonly value: string
  readonly selectionStart: number
  readonly selectionEnd: number
  focus(): void
  applyInsert(action: EditorInsertAction): EditorInsertResult
  canUndo(): boolean
  canRedo(): boolean
  undo(): void
  redo(): void
}
