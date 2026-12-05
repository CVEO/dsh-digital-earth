/**
 * viewer/toast-queue.js — the surface's small keyed toast queue (audit C5).
 *
 * Toasts used to be a single slot, so the retry of a failed action (its only way
 * out) was displaced by the next routine notice. They are a keyed queue now: the
 * same key replaces its entry, different keys stack, and an entry carrying a retry
 * keeps priority over ordinary notices. Rows reuse the existing `.mv-toast` class.
 */
import React from 'react'

const h = React.createElement

const QUEUE_LIMIT = 3
const LIFETIME_MS = 6000

/** Insert one entry into the queue (pure; exported shape kept local to this module). */
function enqueue(list, entry) {
  const others = list.filter((item) => item.key !== entry.key)
  const pinned = others.filter((item) => item.retry)
  const rest = others.filter((item) => !item.retry)
  return (entry.retry ? [entry, ...pinned, ...rest] : [...pinned, ...rest, entry]).slice(0, QUEUE_LIMIT)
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
    if (!entry.retry) timers.current.set(entry.key, setTimeout(() => dismissToast(entry.key), LIFETIME_MS))
  }, [dismissToast, stopToastTimer])

  React.useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer)
    timers.current.clear()
  }, [])

  return { toasts, showToast, dismissToast, stopToastTimer }
}

/** One row per queued toast, each lifting by one slot; aria-live keeps focus put. */
export function ToastStack({ toasts, t, dismissToast, stopToastTimer }) {
  // The slot is a CSS variable, never an inline `bottom`: the compact media query
  // flips the stack to the top edge and an inline bottom would both defeat it and
  // stretch the row (top + bottom + height:auto). See ui/css.js `.mv-toast`.
  return toasts.map((entry, index) => h('div', {
    key: entry.key,
    className: 'mv-toast',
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
