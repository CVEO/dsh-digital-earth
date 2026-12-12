/**
 * ui/tool-workspace.js — the open tool windows of the right rail.
 *
 * Panel System 2.0 shows one tool window at a time in the dock: the dock renders
 * the last entry of this list, and the console header switches back to the tool
 * index. This module is the ONE source of truth for "which tool windows are
 * open": it reads the window list once on mount, persists every change, and
 * hands the pre-2.2 single-slot field (`panel-state.openTool`) over to that list
 * instead of keeping a second copy in the kernel.
 */
import React from 'react'

import { focusFloatingWindow } from './floating.js'
import { selectToolWindow, toolEntry, toolExtensions } from './tool-catalog.js'
import { readPanelState, writePanelState } from './panel-state.js'

/** Storage slot for the open window list (panel-only preference, never host data). */
export const TOOL_WINDOWS_KEY = 'mv.toolwin.v2'
const TOOL_WINDOWS_VERSION = 2

function normalizeWindows(list) {
  const out = []
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    const id = typeof item === 'string' ? item : item?.id
    if (!id || seen.has(id) || !toolEntry(id)) continue
    seen.add(id)
    out.push({
      id,
      minimized: item?.minimized === true,
      expanded: item?.expanded === true,
    })
  }
  return out
}

/**
 * Read the persisted window list.
 * @returns {Array|null} `null` when this device has no record yet (so the caller
 *   can run the one-time legacy migration); an array (possibly empty) otherwise.
 */
export function readToolWindows(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(TOOL_WINDOWS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    // Anything this module did not write has a shape we cannot verify: discard it
    // and let the legacy migration run instead of trusting a partial payload.
    if (!parsed || typeof parsed !== 'object' || Number(parsed.version) !== TOOL_WINDOWS_VERSION) return null
    return normalizeWindows(parsed.windows)
  } catch {
    return null
  }
}

export function writeToolWindows(windows, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(
      TOOL_WINDOWS_KEY,
      JSON.stringify({ version: TOOL_WINDOWS_VERSION, windows: normalizeWindows(windows) }),
    )
  } catch {
    /* private mode / quota: the windows still work for this mount */
  }
}

/**
 * One-time hand-off from the old single-slot field. The pre-2.2 layout kept the
 * active tool in `panel-state.openTool` (which itself was migrated from the
 * v1.6.2 right-dock key), so that value is read exactly once, converted into a
 * window, and the slot is cleared: from then on `mv.toolwin.v2` is the only
 * persisted truth and the kernel field never disagrees with it. Not a second
 * source of truth — a legacy read.
 */
function migrateLegacyOpenTool(storage) {
  const state = readPanelState(storage)
  const toolId = state?.openTool
  if (!toolId || !toolEntry(toolId)) return []
  writePanelState({ ...state, openTool: null }, storage)
  return [{ id: toolId, minimized: false, expanded: false }]
}

export function openWorkspaceTool(windows, id, { toggleIfOpen = false } = {}) {
  const list = Array.isArray(windows) ? windows : []
  if (!toolEntry(id)) return list
  const existing = list.find((item) => item.id === id)
  if (!existing) return [...list, { id, minimized: false, expanded: false }]
  if (existing.minimized) {
    return list.map((item) => (item.id === id ? { ...item, minimized: false } : item))
  }
  if (toggleIfOpen) return list.filter((item) => item.id !== id)
  return [...list.filter((item) => item.id !== id), existing]
}

export function closeWorkspaceTool(windows, id) {
  const list = Array.isArray(windows) ? windows : []
  return list.filter((item) => item.id !== id)
}

export function toggleMinimizeWorkspaceTool(windows, id) {
  const list = Array.isArray(windows) ? windows : []
  return list.map((item) => (item.id === id ? { ...item, minimized: !item.minimized } : item))
}

export function toggleExpandWorkspaceTool(windows, id) {
  const list = Array.isArray(windows) ? windows : []
  return list.map((item) =>
    item.id === id ? { ...item, expanded: !item.expanded, minimized: false } : item,
  )
}

/**
 * The single selection semantic of Panel System 2.0: the dock shows ONE tool
 * window. Clicking the active entry closes it, clicking another replaces it —
 * that decision is `nextOpenTool`, wrapped by `selectToolWindow` so the state
 * shape and the pure decision can never drift apart.
 */
function applyToolClick(windows, id) {
  if (!toolEntry(id)) return windows
  const onlyActive = windows.length === 1 && windows[0].id === id
  const next = selectToolWindow({ openTool: onlyActive ? id : null, minimized: false }, id)
  if (next.openTool === null) return closeWorkspaceTool(windows, id)
  return [{ id: next.openTool, minimized: false, expanded: false }]
}

export function useToolWorkspace(openRequest, storage = globalThis.localStorage) {
  const [windows, setWindows] = React.useState(() => {
    const saved = readToolWindows(storage)
    return saved === null ? migrateLegacyOpenTool(storage) : saved
  })
  const lastSeqRef = React.useRef(0)
  const extensions = React.useSyncExternalStore(toolExtensions.subscribe, toolExtensions.snapshot, toolExtensions.snapshot)
  React.useEffect(() => {
    if (windows.some(item => !toolEntry(item.id))) setWindows(prev => normalizeWindows(prev))
  }, [extensions, windows])

  // Persist every change, restore on the next mount: reopening the page used to
  // forget which tool was open (A1).
  React.useEffect(() => {
    writeToolWindows(windows, storage)
  }, [windows, storage])

  React.useEffect(() => {
    const seq = openRequest?.seq ?? 0
    if (!openRequest?.id || seq <= lastSeqRef.current) return
    lastSeqRef.current = seq
    setWindows((prev) => openWorkspaceTool(prev, openRequest.id, { toggleIfOpen: false }))
    focusFloatingWindow(`toolwin.${openRequest.id}`)
  }, [openRequest?.id, openRequest?.seq])

  const selectTool = React.useCallback((id) => {
    setWindows((prev) => applyToolClick(prev, id))
    focusFloatingWindow(`toolwin.${id}`)
  }, [])

  const openTool = React.useCallback((id) => {
    setWindows((prev) => openWorkspaceTool(prev, id, { toggleIfOpen: false }))
    focusFloatingWindow(`toolwin.${id}`)
  }, [])

  const closeTool = React.useCallback((id) => {
    setWindows((prev) => closeWorkspaceTool(prev, id))
  }, [])

  const toggleMinimize = React.useCallback((id) => {
    setWindows((prev) => toggleMinimizeWorkspaceTool(prev, id))
  }, [])

  const toggleExpand = React.useCallback((id) => {
    setWindows((prev) => toggleExpandWorkspaceTool(prev, id))
    focusFloatingWindow(`toolwin.${id}`)
  }, [])

  return {
    windows,
    isOpen: (id) => windows.some((item) => item.id === id),
    selectTool,
    openTool,
    closeTool,
    toggleMinimize,
    toggleExpand,
  }
}
