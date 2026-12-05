/**
 * ui/escape-stack.js — one Escape key, one owner.
 *
 * The panel used to attach ~16 independent `keydown` listeners. Two of them
 * firing for the same press meant one Escape closed a popover *and* the tool
 * behind it, and the order depended on how effects happened to be registered.
 *
 * Layers are registered while open (later = higher). A single window listener
 * walks the stack from the top and stops at the first layer that returns
 * anything other than `false`:
 *
 *   const onEscape = useEscapeLayer((event) => { closeMenu(); return true }, menuOpen)
 *
 * A4 (v2.2): the order is now explicit instead of incidental. Every layer
 * passes a priority and the stack is kept sorted descending, so an Escape press
 * always closes the most specific surface first:
 *
 *   modal (capture listener in use-dialog-a11y, never joins this stack)
 *     > menu (ESCAPE_PRIORITIES.menu)
 *     > floating layer, e.g. swipe split (ESCAPE_PRIORITIES.floating)
 *     > tool mode / selection card (ESCAPE_PRIORITIES.tool)
 *     > default (0)
 *
 * Same-priority layers stay LIFO: the newest one still wins. A layer whose
 * event is already `defaultPrevented` is skipped, which is how the capture-phase
 * modal (and the selection card) can consume a press before this bubble-phase
 * listener sees it, without any of them editing each other.
 */
import React from 'react'

const layers = []
let listening = false

/**
 * Named priority tiers. Kept in one place so a new surface cannot invent an
 * order that contradicts the documented modal > menu > floating > tool rule.
 */
export const ESCAPE_PRIORITIES = Object.freeze({
  menu: 30,
  floating: 20,
  tool: 10,
  default: 0,
})

function isEscape(event) {
  return event?.key === 'Escape' || event?.key === 'Esc'
}

function onKeyDown(event) {
  if (!isEscape(event)) return
  // Already consumed by a capture-phase listener (modal, selection card).
  if (event?.defaultPrevented) return
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index]
    if (!layer || typeof layer.handler !== 'function') continue
    // `false` explicitly declines (e.g. focus is outside the surface); any
    // other return value consumes the press.
    if (layer.handler(event) !== false) {
      if (typeof event?.preventDefault === 'function') event.preventDefault()
      return
    }
  }
}

function ensureListening() {
  if (listening || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
  document.addEventListener('keydown', onKeyDown)
  listening = true
}

function stopListening() {
  if (!listening || typeof document === 'undefined' || typeof document.removeEventListener !== 'function') return
  document.removeEventListener('keydown', onKeyDown)
  listening = false
}

/**
 * Register a handler; returns its disposer. Exported for tests and non-React code.
 * `priority` defaults to 0 (plain layer); higher wins, equal keeps LIFO.
 */
export function registerEscapeLayer(handler, priority = ESCAPE_PRIORITIES.default) {
  if (typeof handler !== 'function') throw new TypeError('registerEscapeLayer(handler) needs a function')
  const weight = Number.isFinite(priority) ? priority : ESCAPE_PRIORITIES.default
  const layer = { handler, priority: weight }
  // Stable insert: after existing layers of the same or lower priority, so
  // equal-priority layers keep the documented LIFO order.
  let index = layers.length
  while (index > 0 && layers[index - 1].priority > weight) index -= 1
  layers.splice(index, 0, layer)
  ensureListening()
  return () => {
    const at = layers.indexOf(layer)
    if (at >= 0) layers.splice(at, 1)
    if (layers.length === 0) stopListening()
  }
}

/** Number of active layers (tests / diagnostics only). */
export function escapeLayerCount() {
  return layers.length
}

/**
 * React layer: registered while `active`, always calling the latest handler so
 * inline closures do not re-register on every render.
 */
export function useEscapeLayer(handler, active = true, priority = ESCAPE_PRIORITIES.default) {
  const handlerRef = React.useRef(handler)
  handlerRef.current = handler
  React.useEffect(() => {
    if (!active) return undefined
    return registerEscapeLayer((event) => handlerRef.current?.(event), priority)
  }, [active, priority])
}
