/**
 * viewer/toast-queue.js — the surface's small keyed toast queue (audit C5).
 *
 * Toasts used to be a single slot, so the retry of a failed action (its only way
 * out) was displaced by the next routine notice. They are a keyed queue now: the
 * same key replaces its entry, different keys stack, and an entry carrying a retry
 * keeps priority over ordinary notices. Rows reuse the existing `.mv-toast` class.
 *
 * C3: an entry can also be `sticky` — no lifetime timer, dismissed only by its
 * owner. The in-flight provider status ("正在加载地形…") is such an entry, so it
 * lives in the same one overlay lane as every toast instead of owning a second
 * absolute box: only the lane knows the safe-area / compact / collapsed-chrome
 * offsets, so two boxes can no longer overlap by 13 px at the bottom edge.
 */
import React from 'react'

const h = React.createElement

const QUEUE_LIMIT = 3
const LIFETIME_MS = 6000

/** Insert one entry into the queue (pure; exported shape kept local to this module). */
function enqueue(list, entry) {
  const others = list.filter((item) => item.key !== entry.key)
  const sticky = others.filter((item) => item.sticky && !item.retry)
  const pinned = others.filter((item) => item.retry)
  const rest = others.filter((item) => !item.retry && !item.sticky)
  // Slot 0 is the row closest to the bottom edge: a sticky status row keeps that
  // spot so ordinary notices stack above it instead of covering it.
  if (entry.sticky && !entry.retry) return [entry, ...pinned, ...sticky.slice(1), ...rest].slice(0, QUEUE_LIMIT)
  return [...(entry.retry ? [entry] : []), ...pinned.filter((item) => item !== entry), ...sticky, ...(entry.retry ? rest : [...rest, entry])].slice(0, QUEUE_LIMIT)
}

export function useToastQueue() {
  const [toasts, setToasts] = React.useState([])
  const timers = React.useRef(new Map())
  const seq = React.useRef(0)

  const stopToastTimer = React.useCallback((key) => {
    const timer = timers.current.get(key)
    if (!timer) return
    clearTimeout(timer)
    timers.current.delete(key)
  }, [])

  const dismissToast = React.useCallback((key) => {
    stopToastTimer(key)
    setToasts((list) => list.filter((item) => item.key !== key))
  }, [stopToastTimer])

  const showToast = React.useCallback((text, options = {}) => {
    const entry = { text, ...options, key: options.key ?? `toast-${(seq.current += 1)}` }
    stopToastTimer(entry.key)
    setToasts((list) => enqueue(list, entry))
    if (!entry.retry && !entry.sticky) timers.current.set(entry.key, setTimeout(() => dismissToast(entry.key), LIFETIME_MS))
  }, [dismissToast, stopToastTimer])

  React.useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer)
    timers.current.clear()
  }, [])

  return { toasts, showToast, dismissToast, stopToastTimer }
}

/**
 * Keep one sticky status row in the same lane as ordinary toasts (C3).
 *
 * `text` is the newest in-flight reason, `active` is the provider busy flag. While
 * active the row is refreshed in place (same key, no timer); when the flag clears
 * the row leaves with it. Living in the queue is what removes the second absolute
 * bottom offset that used to overlap the toast stack by 13 px.
 */
export function usePinnedStatus({ text, active, showToast, dismissToast }) {
  React.useEffect(() => {
    if (!active) {
      dismissToast('pinned-status')
      return
    }
    showToast(text, { key: 'pinned-status', sticky: true })
  }, [text, active, showToast, dismissToast])
}

/** One row per queued toast, each lifting by one slot; aria-live keeps focus put. */
export function ToastStack({ toasts, t, dismissToast, stopToastTimer }) {
  // The slot is a CSS variable, never an inline `bottom`: the compact media query
  // flips the stack to the top edge and an inline bottom would both defeat it and
  // stretch the row (top + bottom + height:auto). See ui/css.js `.mv-toast`.
  // `data-pinned` marks the sticky provider-status row (C3) so it can carry its
  // own border without owning a second positioning scheme.
  return toasts.map((entry, index) => h('div', {
    key: entry.key,
    className: 'mv-toast',
    'data-pinned': entry.sticky ? 'true' : undefined,
    role: 'status',
    'aria-live': 'polite',
    style: { '--mv-toast-index': index },
  }, entry.text,
    entry.detail && h('details', { onToggle: (e) => { if (e.currentTarget.open) stopToastTimer(entry.key) } },
      h('summary', null, t('draft.details')), h('span', null, entry.detail)),
    entry.action && h('button', { type: 'button', onClick: () => { dismissToast(entry.key); entry.action.run?.() } }, entry.action.label),
    entry.retry && h('button', { type: 'button', onClick: () => { dismissToast(entry.key); void entry.retry() } }, t('btn.retry')),
    (entry.retry || entry.detail || entry.action) && h('button', { type: 'button', onClick: () => dismissToast(entry.key), 'aria-label': t('btn.close') }, '✕')))
}
