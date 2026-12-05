/**
 * scene/cursor.js — C9: per-tool pointer feedback on the globe canvas.
 *
 * The audit found the canvas cursor never changed, so an operator who armed
 * "量测距离" still saw the plain arrow and only noticed the mode from the tool
 * card. Mapping tool mode → CSS cursor is trivial, but it must be *one* table
 * (otherwise the six call sites drift) and it must restore cleanly when the tool
 * returns to identify — the Cesium canvas owns its own cursor value, so the
 * restore is "clear the inline style", not "set the arrow".
 *
 * Pure and DOM-lite: no React, no Cesium, unit-testable with a fake element.
 */

/** Tool mode → CSS `cursor` value. Empty string means "restore the default". */
const CURSOR_BY_TOOL = Object.freeze({
  identify: '',
  distance: 'crosshair',
  area: 'crosshair',
  height: 'crosshair',
  profile: 'crosshair',
  select: 'pointer',
  drag: 'grabbing',
  pan: 'grab',
  load: 'progress',
})

/** Cursor for a tool mode; unknown or missing modes fall back to the arrow. */
function cursorForTool(tool) {
  const value = CURSOR_BY_TOOL[tool]
  return typeof value === 'string' ? value : ''
}

/**
 * Apply the cursor for `tool` to the globe container. Cesium writes its own cursor
 * on the `<canvas>`, which covers the container, so the canvas is styled when it
 * exists and the container doubles as the pre-mount fallback. Returns the applied
 * value ('' when restored); a missing element is a no-op (`null`).
 */
export function applyToolCursor(element, tool) {
  if (!element || !element.style) return null
  const value = cursorForTool(tool)
  const canvas = element.querySelector?.('canvas')
  const targets = canvas?.style ? [canvas, element] : [element]
  for (const target of targets) target.style.cursor = value
  return value
}
