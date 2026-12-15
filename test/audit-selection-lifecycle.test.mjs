import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { getSelectionTool, cancelSelection, disposeSelection, isSelectionActive } from '../src/client/scene/selection-tools.js'

function hookHarness() {
  const hooks = [], effects = []
  let cursor = 0
  const slot = (factory) => { const index = cursor++; return hooks[index] ??= factory() }
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) { const state = slot(() => ({ value: typeof initial === "function" ? initial() : initial })); return [state.value, (value) => { state.value = value }] },
    useRef(initial) { return slot(() => ({ current: initial })) },
    useCallback(callback) { return callback },
    useEffect(callback, dependencies) {
      const effect = slot(() => ({}))
      if (!effect.dependencies || dependencies.some((value, index) => !Object.is(value, effect.dependencies[index]))) {
        effects.push(() => { effect.cleanup?.(); effect.dependencies = dependencies; effect.cleanup = callback() })
      }
    },
  }
  return { React, render(component, props) { cursor = 0; const tree = component(props); effects.splice(0).forEach((effect) => effect()); return tree },
    values: () => hooks.slice(0, 4).map((hook) => hook.value), unmount() { hooks.forEach((hook) => hook.cleanup?.()) } }
}

let overlayImport = 0
async function loadOverlay(harness) {
  globalThis.__earthAuditReact = harness.React
  const source = (await readFile(new URL('../src/client/ui/selection-overlay.js', import.meta.url), 'utf8'))
    .replace("import React from 'react'", 'const React = globalThis.__earthAuditReact')
    .replace("import { ContextActions } from './tool-extensions.js'", 'const ContextActions = () => null')
    .replace("'../scene/selection-tools.js'", JSON.stringify(new URL('../src/client/scene/selection-tools.js', import.meta.url).href))
    .replace("'../scene/identify-place.js'", JSON.stringify(new URL('../src/client/scene/identify-place.js', import.meta.url).href))
    .replace("'../scene/selection.js'", JSON.stringify(new URL('../src/client/scene/selection.js', import.meta.url).href))
    // C1 (v2.2): the card's approach flight now asks motionDuration() first, so the
    // stub loader has to resolve one more real module.
    .replace("'../scene/motion.js'", JSON.stringify(new URL('../src/client/scene/motion.js', import.meta.url).href))
  const { SelectionOverlay } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64') + '#' + ++overlayImport)
  delete globalThis.__earthAuditReact
  return SelectionOverlay
}

test('指认：最后一次请求获胜，加载中取消及卸载使迟到结果失效', async () => {
  const harness = hookHarness()
  const SelectionOverlay = await loadOverlay(harness)
  const oldDocument = globalThis.document
  const listeners = new Map()
  globalThis.document = { addEventListener: (type, callback) => listeners.set(type, callback), removeEventListener: (type) => listeners.delete(type) }
  const pending = []
  const props = { active: true, apiRef: {}, controller: { identifyAt: () => new Promise((resolve) => pending.push(resolve)) }, t: (key) => key }
  try {
    harness.render(SelectionOverlay, props)
    const first = props.apiRef.current({ x: 1, y: 1 })
    const second = props.apiRef.current({ x: 2, y: 2 })
    pending[1]({ card: { id: 'B' } }); await second
    pending[0]({ card: { id: 'A' } }); await first
    assert.equal(harness.values()[0].id, 'B')
    const third = props.apiRef.current({ x: 3, y: 3 })
    listeners.get('keydown')({ key: 'Escape' })
    pending[2]({ card: { id: 'C' } }); await third
    assert.equal(harness.values()[0], null)
    assert.equal(harness.values()[1], false)
    const fourth = props.apiRef.current({ x: 4, y: 4 })
    harness.unmount()
    pending[3]({ card: { id: 'D' } }); await fourth
    assert.equal(harness.values()[0], null)
  } finally { harness.unmount(); if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument }
})

test('选择会话：取消恢复全部相机开关，dispose 移除会话并释放处理器', () => {
  const handlers = []
  const controller = { enableRotate: true, enableTranslate: false, enableTilt: true, enableLook: false, enableZoom: true }
  const saved = { ...controller }
  const Cesium = { ScreenSpaceEventType: { LEFT_DOWN: 1, MOUSE_MOVE: 2, LEFT_UP: 3, RIGHT_CLICK: 4 },
    ScreenSpaceEventHandler: class { constructor() { this.actions = new Map(); handlers.push(this) } setInputAction(callback, type) { this.actions.set(type, callback) } destroy() { this.destroyed = true } } }
  const viewer = { scene: { canvas: {}, screenSpaceCameraController: controller }, entities: { remove() {} } }
  let activations = 0
  const tool = getSelectionTool(viewer, { getCesium: () => Cesium, onActivate() { activations++; assert.equal(isSelectionActive(viewer), false) } })
  tool.start('rect')
  handlers[0].actions.get(1)({ position: { x: 10, y: 10 } })
  assert.ok(Object.values(controller).every((value) => value === false))
  cancelSelection(viewer)
  assert.deepEqual(controller, saved)
  assert.equal(handlers[0].destroyed, true)
  tool.start('rect')
  assert.equal(activations, 2)
  disposeSelection(viewer)
  assert.equal(isSelectionActive(viewer), false)
  assert.equal(handlers[1].destroyed, true)
  assert.notEqual(getSelectionTool(viewer, {}), tool)
  disposeSelection(viewer)
})

test('surface elevation remains visible after a place lookup and alongside building height', async () => {
  const harness = hookHarness()
  const Overlay = await loadOverlay(harness)
  let card, resolvePlace
  const props = { active: true, apiRef: {}, t: key => key, controller: {
    identifyAt: async () => ({ card }),
    reverseGeocodeAt: () => new Promise(resolve => { resolvePlace = resolve }),
  } }
  const oldDocument = globalThis.document
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  function readings(tree) {
    if (tree?.props?.className === 'mv-sel-reading') return [tree.children.map(child => child.children[0])]
    return tree?.children?.flatMap(readings) ?? []
  }
  try {
    const render = () => harness.render(Overlay, props)
    render()
    for (const [category, elevation] of [['poi', 0], ['road', -12], ['park', 23], ['water', 8]]) {
      card = { point: { lon: 114, lat: 30, surface_height_m: elevation }, facts: [{ key: 'surface_height', value: elevation }] }
      await props.apiRef.current({ x: 1, y: 2 }, true)
      const expected = [['selection.kpiElevation', elevation + ' m']]
      assert.deepEqual(readings(render()), expected)
      resolvePlace({ name: 'Test location', category, distanceM: 3 })
      await new Promise(resolve => setImmediate(resolve))
      const tree = render()
      assert.ok(JSON.stringify(tree).includes('identify.' + category))
      assert.deepEqual(readings(tree), expected)
    }
    card = { ...card, objectType: 'building', identity: { properties: [{ name: 'height', value: '20' }] } }
    await props.apiRef.current({ x: 2, y: 2 })
    assert.deepEqual(readings(render()), [['selection.kpiElevation', '8 m'], ['identify.height', '20 m']])
    card = { ...card, point: { lon: 114, lat: 30 }, facts: [] }
    await props.apiRef.current({ x: 3, y: 2 })
    assert.deepEqual(readings(render()), [['identify.height', '20 m']])
  } finally {
    harness.unmount()
    if (oldDocument === undefined) delete globalThis.document
    else globalThis.document = oldDocument
  }
})
