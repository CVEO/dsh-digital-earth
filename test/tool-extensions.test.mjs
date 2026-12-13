import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { toolExtensions, toolGroups, toolEntry, toolText, TOOL_IDS } from '../src/client/ui/tool-catalog.js'
import { consoleHeader } from '../src/client/ui/console-header.js'

register('./helpers/react-stub-loader.mjs', import.meta.url)
const { registerTool, registerContextAction, ContextActions } = await import('../src/client/ui/tool-extensions.js')
const { ToolBody } = await import('../src/client/ui/tool-windows.js')
const { openWorkspaceTool, writeToolWindows, readToolWindows } = await import('../src/client/ui/tool-workspace.js')

test('dynamic tools share the native index, window, label, persistence and unload lifecycle', t => {
  const entries = () => toolGroups().find(g => g.titleKey === 'tools.group.draw').entries.map(row => row.id)
  const original = entries()
  const events = []
  const stop = toolExtensions.subscribe(() => events.push(entries()))
  t.after(stop)
  const id = 'example.tool'
  const component = () => null
  const tr = key => 'translated ' + key
  const config = { id, label: t => t('sample'), hint: 'Preview', icon: 'scan', component }
  const dispose = registerTool(config)
  t.after(dispose)
  assert.throws(() => registerTool(config), /duplicate/)
  assert.throws(() => registerTool({ ...config, id: 'select' }), /duplicate/)
  assert.throws(() => registerTool({ ...config, id: 'bad', group: 'missing' }), /invalid/)
  assert.deepEqual(entries(), [...original, id])
  assert.equal(TOOL_IDS.includes(id), false)
  assert.equal(toolText(toolEntry(id), 'hint', tr), 'Preview')
  const windows = openWorkspaceTool([], id)
  const storage = { setItem(key, value) { this[key] = value }, getItem(key) { return this[key] } }
  writeToolWindows(windows, storage)
  assert.deepEqual(readToolWindows(storage), windows)
  assert.equal(consoleHeader({ t: tr, activeTab: 'tools', windows }).panelDetail, 'translated sample')
  const props = { surfaceId: 'S', sessionId: 'A', docked: true, t: tr, active: true, openRequest: { id }, showToast() {} }
  const node = ToolBody({ entryId: id, ...props, getViewer() {}, getCesium() {}, getMeta() {} })
  assert.equal(node.type, component)
  assert.deepEqual(node.props, props)
  dispose()
  assert.equal(toolEntry(id), null)
  assert.equal(ToolBody({ entryId: id }), null)
  assert.deepEqual(readToolWindows(storage), [])
  const replacement = registerTool(config)
  dispose()
  assert.ok(toolEntry(id))
  replacement()
  assert.deepEqual(events, [[...original, id], original, [...original, id], original])
})

test('selection actions receive a scoped point or selection and disappear on unload', t => {
  const component = () => null
  const remove = registerContextAction({ id: 'area', location: 'selection', component })
  const close = registerContextAction({ id: 'point', location: 'identify', component })
  t.after(remove)
  t.after(close)
  assert.throws(() => registerContextAction({ id: 'other', location: 'unknown', component }), /invalid/)
  const calls = []
  const [area] = ContextActions({ location: 'selection', sessionId: 'A', selection: { kind: 'area' }, openTool: id => calls.push(id) })
  assert.equal(area.props.key, 'area')
  area.props.openTool('sample')
  assert.deepEqual(calls, ['sample'])
  const [point] = ContextActions({ location: 'identify', point: { lon: 10, lat: 5 } })
  assert.equal(point.props.key, 'point')
  assert.equal(point.props.selection, undefined)
  remove()
  assert.deepEqual(ContextActions({ location: 'selection' }), [])
  assert.equal(ContextActions({ location: 'identify' }).length, 1)
  close()
  assert.deepEqual(ContextActions({ location: 'identify' }), [])
})

test('settings sections are namespaced, unique and removed on unload', async t => {
  const { registerSettingsSection, useSettingsTab } = await import('../src/client/ui/tool-extensions.js')
  const entry = { id:'example.settings', label:'Example', component:()=>null }
  const release = registerSettingsSection(entry)
  t.after(release)
  assert.throws(() => registerSettingsSection(entry), /duplicate/)
  assert.throws(() => registerSettingsSection({ ...entry, id:'invalid id' }), /invalid/)
  const tab = 'extension-' + entry.id
  assert.equal(useSettingsTab(tab).section.component, entry.component)
  release()
  assert.equal(useSettingsTab(tab).section, undefined)
})
