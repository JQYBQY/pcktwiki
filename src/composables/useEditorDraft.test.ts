import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useEditorDraft } from './useEditorDraft'

const drafts = new Map<string, string>()

beforeEach(() => {
  drafts.clear()
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => drafts.get(key) ?? null,
    setItem: (key: string, value: string) => drafts.set(key, value),
    removeItem: (key: string) => drafts.delete(key),
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function openEditor() {
  const scope = effectScope()
  const key = ref('atlas/home')
  const title = ref('Home')
  const content = ref('Welcome')
  const draft = scope.run(() => useEditorDraft(key, title, content))!
  draft.sync(content.value)
  return { ...draft, key, title, content, close: () => scope.stop() }
}

it('keeps a title-only draft through an untouched visit, then restores and publishes it', async () => {
  const first = openEditor()
  first.title.value = 'New title'
  first.close()
  const second = openEditor()
  expect(second.recovered.value?.title).toBe('New title')
  second.close()
  const editor = openEditor()
  editor.restore()
  expect(editor.title.value).toBe('New title')
  await nextTick()
  editor.markSaved('New title', 'Welcome')
  vi.runAllTimers()
  editor.close()
  expect(drafts.size).toBe(0)
})

it('keeps edits made during a save and lets the reader dismiss them on reopening', async () => {
  const editor = openEditor()
  editor.content.value = 'Submitted'
  await nextTick()
  editor.content.value = 'Still editing'
  editor.markSaved('Home', 'Submitted')
  editor.close()
  editor.markSaved('Home', 'Still editing')
  const next = openEditor()
  expect(next.recovered.value?.content).toBe('Still editing')
  next.dismiss()
  next.close()
  expect(drafts.size).toBe(0)
})

it('does not revive a superseded autosave after a successful publish', async () => {
  const first = openEditor()
  first.content.value = 'Earlier'
  first.close()
  const editor = openEditor()
  expect(editor.recovered.value?.content).toBe('Earlier')
  editor.content.value = 'New autosaved'
  await nextTick()
  vi.advanceTimersByTime(701)
  editor.content.value = 'New saved'
  editor.markSaved('Home', 'New saved')
  editor.close()
  expect(drafts.size).toBe(0)
})

it('never writes a pending autosave under a different page key', async () => {
  const editor = openEditor()
  editor.content.value = 'First page'
  await nextTick()
  editor.key.value = 'atlas/other'
  editor.close()
  vi.runAllTimers()
  expect(drafts.has('pckt.wiki.draft:atlas/other')).toBe(false)
})

it('distinguishes a pending write, a full device, local recovery and acknowledged edits', async () => {
  const editor = openEditor()
  const full = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('Full') })
  editor.content.value = 'Draft'
  await nextTick()
  expect(editor.draftState.value).toBe('saving')
  vi.advanceTimersByTime(701)
  expect(editor.draftState.value).toBe('failed')
  expect(drafts.size).toBe(0)
  full.mockRestore()
  editor.content.value = 'Second draft'
  await nextTick()
  vi.advanceTimersByTime(701)
  expect(editor.draftState.value).toBe('local')
  editor.markSaved('Home', 'Second draft')
  expect(editor.draftState.value).toBe('idle')
  editor.close()
  expect(drafts.size).toBe(0)
})
