/**
 * ui/use-dialog-a11y.js — the ONE modal/dialog accessibility implementation.
 *
 * P0-8 (v2.2): before this file owned the whole modal contract, each dialog
 * grew its own `keydown` handler. focus trap, initial focus, Escape and focus
 * restore were re-implemented per dialog and drifted apart — the profile chart
 * carried a hand-written trap whose Tab wrap only fired on the exact first/last
 * button, so a dialog with an `img` or a disabled button let focus walk out.
 *
 * Ownership:
 *   - initial focus     : `[autofocus]`, then first focusable, then the dialog
 *   - Escape            : capture-phase, `preventDefault()` + `stopPropagation()`
 *                         so the bubble escape-stack and tool listeners never
 *                         see it (an open modal always wins) — test-pinned
 *   - Tab / Shift+Tab   : wrap inside the dialog, and pull focus back in when it
 *                         has already escaped (focusin guard)
 *   - focus restore     : the element that opened the dialog, else the modal
 *                         trigger in the panel, else the panel's ⋯ menu
 *
 * Everything is null-safe: SSR (`typeof document === 'undefined'`), a dialog
 * whose ref has not attached yet, and unmount-before-effect all bail out
 * instead of throwing.
 */
import React from 'react'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Ancestors that make a focusable element unreachable for keyboard users. */
const HIDDEN_ANCESTOR = '[hidden], [inert], [aria-hidden="true"]'

const modalStack = []

/** How many dialogs are open right now (stacked dialogs close one at a time). */
let modalOpenCount = 0

/** Mirror `modalOpenCount > 0` onto the panel root as `data-mv-modal-open`.
 * a11y-css.js uses that attribute for the two things a panel must do while a
 * dialog is up: neutralise the blurred chrome behind it (B2) and give the modal
 * its own elevation outside the chrome's stacking context. */
function markModalOpen() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return
  const root = document.querySelector('.mv-root')
  if (!root || typeof root.setAttribute !== 'function') return
  if (modalOpenCount > 0) root.setAttribute('data-mv-modal-open', '')
  else root.removeAttribute?.('data-mv-modal-open')
}

/** True when the element participates in the tab order (cheap feature-detect). */
function isReachable(element) {
  if (!element) return false
  if (typeof element.closest === 'function' && element.closest(HIDDEN_ANCESTOR)) return false
  if (element.disabled) return false
  // jsdom/test stubs have no layout engine: only treat an explicit empty rect
  // list as hidden when getClientRects actually exists.
  if (typeof element.getClientRects === 'function') {
    const rects = element.getClientRects()
    if (rects && rects.length === 0) return false
  }
  return true
}

/** Focusable descendants of a dialog, in DOM order, skipping hidden ones. */
export function dialogFocusables(dialog) {
  if (!dialog || typeof dialog.querySelectorAll !== 'function') return []
  return [...dialog.querySelectorAll(FOCUSABLE)].filter(isReachable)
}

const topModal = () => modalStack[modalStack.length - 1] ?? null

/**
 * Where focus goes when the element that opened the dialog is gone (row menu
 * rebuilt, list re-rendered, card unmounted): the modal trigger, then the ⋯
 * menu of the panel that contains the dialog, then the panel itself.
 */
function fallbackRestoreTarget(dialog) {
  const root = typeof dialog?.closest === 'function' ? dialog.closest('.mv-root') : null
  if (!root || typeof root.querySelector !== 'function') return null
  return (
    root.querySelector('[data-mv-modal-trigger]') ??
    root.querySelector('[data-mv-menu="more"]') ??
    root.querySelector(FOCUSABLE.split(',')[0])
  )
}

/**
 * Install the modal accessibility contract for one open dialog.
 * Returns the ref object the dialog element must be attached to (kept for
 * backwards compatibility with every existing call site).
 */
export function useDialogA11y({ open = true, onEscape, restoreFocus = true } = {}) {
  const dialogRef = React.useRef(null)
  const escapeRef = React.useRef(onEscape)
  escapeRef.current = onEscape
  const restoreRef = React.useRef(true)
  restoreRef.current = restoreFocus

  React.useEffect(() => {
    if (!open) return undefined
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
    const previous = typeof document.activeElement !== 'undefined' ? document.activeElement : null
    const token = {}
    modalStack.push({ token, dialog: dialogRef.current })
    // B2: while a dialog is open the panel chrome must stop compositing — a
    // backdrop-filter or blur layer re-rasters the whole panel on every dialog
    // frame and, on weak GPUs, leaves the dialog without its shadow. The shared
    // hook owns the flag so every modal surface gets it, and the counter keeps it
    // set while stacked dialogs close one at a time. CSS lives in a11y-css.js.
    modalOpenCount += 1
    markModalOpen()
    const dialog = () => {
      const node = dialogRef.current
      return node && typeof node.querySelectorAll === 'function' ? node : null
    }

    const focusInitial = () => {
      const node = dialog()
      if (!node) return
      if (typeof node.focus === 'function' && node.tabIndex < 0 && !node.hasAttribute?.('tabindex')) {
        node.setAttribute?.('tabindex', '-1')
      }
      const autofocus = typeof node.querySelector === 'function' ? node.querySelector('[autofocus]') : null
      if (autofocus && typeof autofocus.focus === 'function') {
        autofocus.focus()
        return
      }
      const items = dialogFocusables(node)
      if (items.length > 0 && typeof items[0].focus === 'function') items[0].focus()
      else if (typeof node.focus === 'function') node.focus()
    }

    const onKeyDown = (event) => {
      const node = dialog()
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        // Still works when the ref has not attached (unmount timing): the
        // press must never reach the tool layers behind the dialog.
        if (typeof escapeRef.current === 'function') escapeRef.current(event)
        return
      }
      if (event.key !== 'Tab') return
      // No dialog element yet: cannot compute a wrap, so let the host handle it
      // instead of swallowing Tab.
      if (!node) return
      const items = dialogFocusables(node)
      if (items.length === 0) {
        event.preventDefault()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      const inside = node.contains?.(active) ?? false
      if (!inside) {
        // Focus already escaped (pointer click outside, programmatic move):
        // pull it back to the matching edge.
        event.preventDefault()
        const target = event.shiftKey ? last : first
        target.focus?.()
        return
      }
      if (event.shiftKey && (active === first || active === node)) {
        event.preventDefault()
        last.focus?.()
      } else if (!event.shiftKey && (active === last || active === node)) {
        event.preventDefault()
        first.focus?.()
      }
    }

    // Second half of the trap: a click or script can still move focus out while
    // the dialog is open. Only the topmost dialog pulls focus back, so stacked
    // dialogs do not fight each other.
    const onFocusIn = (event) => {
      const node = dialog()
      if (!node) return
      if (topModal()?.token !== token) return
      const target = event.target
      if (!target || target === node) return
      if (node.contains?.(target)) return
      const items = dialogFocusables(node)
      const next = items[0] ?? node
      next.focus?.()
    }

    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener?.('focusin', onFocusIn, true)
    focusInitial()

    // Give React one frame to attach the ref when the effect runs before the
    // DOM node exists (layout-order edge cases).
    let frame = 0
    if (!dialogRef.current && typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(() => {
        focusInitial()
        const frame2 = requestAnimationFrame(() => {
          const node = modalStack.find((entry) => entry.token === token)
          if (node) node.dialog = dialogRef.current
        })
        frame = frame2
      })
    }

    return () => {
      if (frame) cancelAnimationFrame?.(frame)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener?.('focusin', onFocusIn, true)
      const at = modalStack.findIndex((entry) => entry.token === token)
      if (at >= 0) modalStack.splice(at, 1)
      modalOpenCount = Math.max(0, modalOpenCount - 1)
      markModalOpen()

      if (!restoreRef.current) return
      const node = dialogRef.current
      const target =
        previous && previous !== document.body && previous.isConnected !== false && previous !== node && previous !== dialogRef.current
          ? previous
          : fallbackRestoreTarget(node)
      if (!target) return
      if (typeof target.focus === 'function') {
        target.focus()
      } else if (typeof target.querySelector === 'function') {
        const items = dialogFocusables(target)
        items[0]?.focus?.()
      }
    }
    // Re-running on `open` only: `onEscape`/`restoreFocus` are read through
    // refs so inline closures do not re-install the listener every render.
  }, [open])

  return dialogRef
}
