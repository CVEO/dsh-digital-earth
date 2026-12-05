/**
 * v22 — regression cover for the UI audit remediation owned by the panel/window
 * workstream (audit 2026-12-06, §二 P0-7, §三 A1–A15 / B5 / C2 / F3 / F4 / F6).
 *
 * The kernel and the window-persistence helpers are executed with the shared React
 * stub so the round-trips are real; the remaining items are structural assertions on
 * the authored source, because the panels render only inside the host viewer.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { readRepoFile } from './helpers/source.mjs'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const workspace = await import('../src/client/ui/tool-workspace.js')
const kernel = await import('../src/client/ui/panel-state.js')
const catalog = await import('../src/client/ui/tool-catalog.js')
const resizable = await import('../src/client/ui/resizable.js')

/** Minimal localStorage stand-in: the helpers accept any `{getItem,setItem}` object. */
function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    dump: () => Object.fromEntries(map),
  }
}

// ---------------------------------------------------------------- A1: one truth --

test('A1: the open tool windows persist under their own versioned slot', () => {
  const storage = memoryStorage()
  workspace.writeToolWindows([{ id: 'profile', minimized: true }], storage)
  assert.equal(workspace.TOOL_WINDOWS_KEY, 'mv.toolwin.v2')
  assert.deepEqual(Object.keys(storage.dump()), [workspace.TOOL_WINDOWS_KEY])
  assert.deepEqual(workspace.readToolWindows(storage), [{ id: 'profile', minimized: true, expanded: false }])
  assert.match(storage.dump()['mv.toolwin.v2'], /"version":2/)
})

test('A1: unreadable or foreign payloads are ignored instead of trusted', () => {
  assert.equal(workspace.readToolWindows(memoryStorage({ 'mv.toolwin.v2': 'not json' })), null)
  assert.equal(workspace.readToolWindows(memoryStorage({ 'mv.toolwin.v2': '{"version":1,"windows":[{"id":"profile"}]}' })), null)
  assert.deepEqual(workspace.readToolWindows(memoryStorage({ 'mv.toolwin.v2': '{"version":2,"windows":{}}' })), [])
})

test('A1: unknown tool ids, duplicates and stray fields are normalised away', () => {
  const storage = memoryStorage({
    'mv.toolwin.v2': JSON.stringify({
      version: 2,
      windows: [{ id: 'profile', minimized: true, junk: 1 }, { id: 'profile' }, { id: 'no-such-tool' }, null, { id: 'effects', expanded: true }],
    }),
  })
  assert.deepEqual(workspace.readToolWindows(storage), [
    { id: 'profile', minimized: true, expanded: false },
    { id: 'effects', minimized: false, expanded: true },
  ])
})

test('A2: one click selects exactly one window — clicking the active entry closes it', () => {
  assert.deepEqual(catalog.selectToolWindow({ openTool: null, minimized: false }, 'profile'), { openTool: 'profile', minimized: false })
  assert.deepEqual(catalog.selectToolWindow({ openTool: 'profile', minimized: true }, 'profile'), { openTool: 'profile', minimized: false })
  assert.deepEqual(catalog.selectToolWindow({ openTool: 'profile', minimized: false }, 'profile'), { openTool: null, minimized: false })
  assert.equal(catalog.nextOpenTool('profile', 'effects'), 'effects')
  assert.deepEqual(workspace.closeWorkspaceTool(workspace.openWorkspaceTool([], 'profile'), 'profile'), [])
  // The dock owns one window: `applyToolClick` (driven by selectToolWindow) collapses
  // a multi-entry list back to the single active tool.
  assert.deepEqual(workspace.toggleMinimizeWorkspaceTool([{ id: 'profile', minimized: false }], 'profile'), [
    { id: 'profile', minimized: true },
  ])
})

test('A3: a tool click always yields a concrete window request', () => {
  assert.deepEqual(catalog.selectToolWindow({ openTool: null }, 'profile'), { openTool: 'profile', minimized: false })
  assert.deepEqual(catalog.selectToolWindow({ openTool: 'profile', minimized: true }, 'profile'), { openTool: 'profile', minimized: false })
  assert.deepEqual(workspace.openWorkspaceTool([], 'profile').map((window) => window.id), [catalog.nextOpenTool(null, 'profile')])
})

// ------------------------------------------------------------ A5/A13/A14 kernel --

test('A13: only a version-2 panel payload is trusted', () => {
  const defaults = kernel.readPanelState(memoryStorage({ 'mv.ui.v2': '{"version":1,"activeTab":"tools"}' }))
  assert.notEqual(defaults.activeTab, 'tools')
  assert.equal(defaults.openTool, null)
  assert.notEqual(kernel.readPanelState(memoryStorage({ 'mv.ui.v2': '{"activeTab":"tools"}' })).activeTab, 'tools')
  const v2 = kernel.readPanelState(memoryStorage({ 'mv.ui.v2': '{"version":2,"activeTab":"tools"}' }))
  assert.equal(v2.activeTab, 'tools')
  // The legacy right-dock key is still migrated, once, from the old layout.
  const legacy = kernel.readPanelState(memoryStorage({ 'mv.rightDock.v1': JSON.stringify({ activeId: 'toolwin:profile', width: 340 }) }))
  assert.equal(legacy.activeTab, 'tools')
  assert.equal(legacy.openTool, 'profile')
})

test('A12: the result destination disappears only when the caller says it is empty', () => {
  assert.ok(kernel.visiblePanelTabs().includes('result'))
  assert.ok(kernel.visiblePanelTabs({ hasResult: true }).includes('result'))
  assert.ok(!kernel.visiblePanelTabs({ hasResult: false }).includes('result'))
  assert.ok(kernel.visiblePanelTabs({ hasObject: true }).includes('object'))
})

test('A14: an arrival that cannot show its tab still registers as unread', () => {
  const state = kernel.createPanelState({ activeTab: 'layers' })
  const notified = kernel.panelReducer(state, { type: 'notify', tabId: 'result' })
  assert.equal(notified.unread.result, true)
  assert.equal(kernel.panelReducer(notified, { type: 'activate', tabId: 'result' }).unread.result, false)
})

// ------------------------------------------------------------------ A15/F4/F6 --

test('A15: the floating focus order is reset when the last floating window unmounts', () => {
  const floating = readRepoFile('src/client/ui/floating.js')
  assert.match(floating, /liveFloatingWindows/)
  assert.match(floating, /if \(liveFloatingWindows === 0\) resetFloatingFocusOrder\(\)/)
  assert.match(floating, /dragCleanupRef\.current\?\.\(\)/)
})

test('F4: one resize-handle contract replaces the duplicated inline wiring', () => {
  const props = resizable.resizeHandleProps({ size: { height: 300, width: 320 }, minHeight: 150, maxHeight: 560, minWidth: 240, maxWidth: 680 }, 'height', '高度')
  for (const key of ['axis', 'edge', 'label', 'value', 'onPointerDown', 'onKeyDown', 'min', 'max']) {
    assert.ok(key in props, `resizeHandleProps must supply ${key}`)
  }
  for (const file of ['src/client/ui/layers-panel.js', 'src/client/ui/panel-rail.js', 'src/client/ui/tool-window.js', 'src/client/ui/tools-panel.js']) {
    assert.match(readRepoFile(file), /resizeHandleProps/, `${file} must use the shared handle props`)
  }
})

test('F6: panel widths have a single writer and the rail no longer shadows the kernel', () => {
  const rail = readRepoFile('src/client/ui/panel-rail.js')
  assert.match(rail, /usePanelResize\(\{[\s\S]{0,300}storageKey: null/)
  assert.doesNotMatch(rail, /savePanelSize\(/)
})

// ------------------------------------------------------------ B5 / C2 / C6 / P0-7 --

test('B5: layer properties are reachable from the row menu, not only by double-click', () => {
  const entities = readRepoFile('src/client/ui/layers-entities.js')
  assert.match(entities, /layers\.properties/)
  assert.match(entities, /onOpenLayerProperties/)
  assert.match(entities, /onNameDoubleClick/)
})

test('C2: switching basemap/terrain shows an inline pending state', () => {
  const surface = readRepoFile('src/client/ui/layers-surface.js')
  assert.match(surface, /'aria-busy'/)
  assert.match(surface, /is-pending/)
  assert.match(surface, /pickImagery\(/)
  assert.match(surface, /pickTerrain\(/)
})

test('C6: the dock body stays mounted; collapsing is a state change, not an unmount', () => {
  const rail = readRepoFile('src/client/ui/panel-rail.js')
  assert.match(rail, /hidden: collapsed \|\| panel\.id !== activeTab/)
  assert.doesNotMatch(rail, /return collapsed \? null/)
})

test('A12/A14: the result tab renders an empty state and arrivals dispatch a notice', () => {
  const stack = readRepoFile('src/client/ui/right-stack.js')
  assert.match(stack, /ResultEmpty/)
  assert.match(stack, /hasResult/)
  assert.match(stack, /type: 'notify'/)
  assert.match(stack, /type: 'collapse'/)
  assert.doesNotMatch(stack, /useFloatingWindow|autoFloat|floatingIds|detached/)
})

test('A10: a docked tool window exposes no height handle', () => {
  const toolWindow = readRepoFile('src/client/ui/tool-window.js')
  assert.match(toolWindow, /embedded \|\| minimized \|\| expanded/)
  assert.match(toolWindow, /const dockedResize = embedded \? undefined/)
})

test('A5: the result destination carries the unread dot and no phantom object entry', () => {
  const quick = readRepoFile('src/client/ui/toolbar-quick.js')
  assert.match(quick, /resultUnread/)
  assert.match(quick, /mv-btn-dot/)
  assert.doesNotMatch(quick, /entry\('object'/)
})
