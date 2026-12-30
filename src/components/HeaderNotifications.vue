<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useAnchoredPopover } from '@/composables/useAnchoredPopover'
import { useMenuDismissGroup } from '@/composables/useMenuDismissGroup'
import { useOverlayDismiss } from '@/composables/useOverlayDismiss'
import { useUnifiedNotifications } from '@/composables/useUnifiedNotifications'
import { formatNotificationTime } from '@/lib/notifications'
import type { UnifiedNotification } from '@/lib/notifications-unified'

const panelId = useId()
const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const { rows, loading, unreadCount: totalUnreadCount, load, markAllRead, openRow } =
  useUnifiedNotifications(useRouter())

function close() {
  open.value = false
}

const { closeOtherMenus } = useMenuDismissGroup(open, close)
useOverlayDismiss(rootRef, open, close)
useAnchoredPopover(() => {
  if (trigger.value && panel.value) return { anchor: trigger.value, panel: panel.value }
}, 'end')

function toggle() {
  if (!open.value) closeOtherMenus()
  open.value = !open.value
}

function openNotification(row: UnifiedNotification) {
  close()
  openRow(row)
}

function rowMeta(row: UnifiedNotification) {
  return [row.meta, row.createdAt ? formatNotificationTime(row.createdAt) : ''].filter(Boolean).join(' · ')
}

watch(open, (isOpen) => {
  if (isOpen) void load()
})
</script>

<template>
  <div ref="rootRef" class="notif" :class="{ open }">
    <button
      ref="trigger"
      type="button"
      class="notif-trigger"
      :aria-expanded="open"
      :aria-controls="open ? panelId : undefined"
      :aria-label="totalUnreadCount ? `${totalUnreadCount} unread notifications` : 'Notifications'"
      @click="toggle"
    >
      <svg class="notif-icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path
          d="M10 2a5.25 5.25 0 00-5.25 5.25c0 2.35-.61 4.07-1.27 5.18A1.25 1.25 0 004.56 14.5h3.19a2.25 2.25 0 004.5 0h3.19a1.25 1.25 0 001.08-2.07c-.66-1.11-1.27-2.83-1.27-5.18A5.25 5.25 0 0010 2z"
        />
      </svg>
      <span v-if="totalUnreadCount" class="notif-badge" aria-hidden="true">{{ totalUnreadCount }}</span>
    </button>

    <section v-if="open" :id="panelId" ref="panel" class="notif-panel" aria-label="Wiki notifications" popover="manual">
      <header class="notif-header">
        <h2>Wiki notifications</h2>
        <button v-if="totalUnreadCount" type="button" class="btn btn-sm btn-ghost" @click="markAllRead">
          Mark all read
        </button>
      </header>
      <p v-if="!rows.length" class="notif-empty" role="status">
        {{ loading ? 'Loading notifications…' : 'No wiki notifications yet.' }}
      </p>
      <ul v-else class="notif-list">
        <li v-for="row in rows.slice(0, 30)" :key="row.id">
          <button type="button" class="notif-row" :class="{ 'notif-row-read': row.read }" @click="openNotification(row)">
            <strong>{{ row.headline }}</strong>
            <span v-if="row.detail">{{ row.detail }}</span>
            <span v-if="rowMeta(row)" class="muted">{{ rowMeta(row) }}</span>
          </button>
        </li>
      </ul>
      <footer class="notif-footer">
        <RouterLink to="/library" @click="close">Wiki library</RouterLink>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.notif {
  position: relative;
}

.notif-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 2px solid var(--pckt-border);
  border-radius: 50%;
  background: var(--pckt-bg-elevated);
  color: var(--pckt-text-muted);
  cursor: pointer;
  box-shadow: var(--pckt-shadow-xs);
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease,
    box-shadow 0.15s ease;
}

.notif-trigger:hover,
.notif.open .notif-trigger {
  border-color: color-mix(in srgb, var(--pckt-green) 40%, var(--pckt-border));
  background: color-mix(in srgb, var(--pckt-green) 6%, var(--pckt-bg-elevated));
  color: var(--pckt-text);
  box-shadow: var(--pckt-shadow);
}

.notif-icon {
  width: 16px;
  height: 16px;
}

.notif-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--pckt-green);
  color: #fff;
  font-family: var(--pckt-font-ui);
  font-size: 0.625rem;
  font-weight: 800;
  line-height: 16px;
  text-align: center;
}


.notif-panel {
  position: fixed;
  inset: auto;
  margin: 0;
  width: min(25rem, calc(100vw - 16px));
  box-sizing: border-box;
  overflow: auto;
  overscroll-behavior: contain;
  color: var(--pckt-text);
  background: var(--pckt-bg-elevated);
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-lg, 14px);
  box-shadow: var(--pckt-shadow-lg);
}

.notif-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
  padding: 0.75rem;
  border-bottom: 1px solid var(--pckt-border);
}

.notif-header h2 {
  margin: 0;
  font-size: 1rem;
}

.notif-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.notif-row {
  display: grid;
  gap: 0.15rem;
  box-sizing: border-box;
  width: 100%;
  padding: 0.7rem 0.75rem;
  border: 0;
  border-bottom: 1px solid var(--pckt-border);
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  font-size: 0.875rem;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.notif-row:hover {
  background: var(--pckt-bg-muted);
}

.notif-row-read {
  opacity: 0.7;
}

.notif-empty,
.notif-footer {
  margin: 0;
  padding: 0.75rem;
  font-size: 0.875rem;
}
</style>
