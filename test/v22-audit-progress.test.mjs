/**
 * v22 — audit 2026-12-06 P0-5 + C4/C7: long-task progress feedback and motion
 * throttling.
 *
 * P0-5: an Agent extraction could run for minutes with no feedback at all, and
 * the only stop mechanism was the caller's 240 s watchdog. The command bridge
 * now mounts ui/task-progress.js inside the panel root, forwards the
 * segmentation progress, rate-limits repaints and aborts the *same* AbortSignal
 * the pipeline watches when the user presses stop.
 *
 * C4/C7: the sun sweep and the raster autoplay kept driving the scene in a
 * hidden document. Both now gate on visibility and on a real clock advance; the
 * pure helpers below carry that logic so it is testable without a DOM or rAF.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

import {
  TASK_PROGRESS_THROTTLE_MS,
  createTaskProgressModel,
  mountTaskProgress,
  progressPatch,
  taskProgressView,
} from '../src/client/ui/task-progress.js'
import { TASK_PROGRESS_CSS } from '../src/client/ui/task-progress-css.js'
import { createCommandBridge } from '../src/client/scene/command-bridge.js'

// The three UI modules below import React for hooks; the repo deliberately has no
// react dependency (the Host injects it), so map the bare specifier to the stub
// and import dynamically — the loader has to be registered before resolution.
register('./helpers/react-stub-loader.mjs', import.meta.url)
const { SUN_MIN_ADVANCE_MINUTES, SUN_SCENE_STEP_MS, SUN_UI_SYNC_MS, advanceSunClock, shouldApplySunStep } = await import(
  '../src/client/ui/sun-timeline.js'
)
const { nextRasterFrameIndex, rasterPlaybackRunning } = await import('../src/client/ui/raster-timeline.js')
const { PARSE_CLOCK_TICK_MS, PARSE_STAGE_FRACTIONS } = await import('../src/client/ui/parse-workbench.js')

const t = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key)
const tick = () => new Promise((resolve) => setImmediate(resolve))

// ---------------------------------------------------------------------------
// test doubles: fake clock, fake DOM, patched timers
// ---------------------------------------------------------------------------

function fakeClock(start = 1000) {
  let time = start
  let seq = 0
  let timers = []
  return {
    now: () => time,
    setTimer(fn, ms) {
      const id = ++seq
      timers.push({ id, at: time + Math.max(0, Number(ms) || 0), fn })
      return id
    },
    clearTimer(id) {
      timers = timers.filter((timer) => timer.id !== id)
    },
    advance(ms) {
      time += ms
      const due = timers.filter((timer) => timer.at <= time)
      for (const timer of due) {
        timers = timers.filter((candidate) => candidate.id !== timer.id)
        timer.fn()
      }
    },
    pending: () => timers.length,
  }
}

function makeEl(tagName) {
  const listeners = new Map()
  const el = {
    tagName: String(tagName).toUpperCase(),
    className: '',
    textContent: '',
    disabled: false,
    children: [],
    parentNode: null,
    attrs: {},
    style: {
      props: {},
      setProperty(name, value) {
        this.props[name] = value
      },
      getPropertyValue(name) {
        return Object.prototype.hasOwnProperty.call(this.props, name) ? this.props[name] : ''
      },
    },
    setAttribute(name, value) {
      el.attrs[name] = String(value)
    },
    removeAttribute(name) {
      delete el.attrs[name]
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(el.attrs, name) ? el.attrs[name] : null
    },
    appendChild(child) {
      el.children.push(child)
      child.parentNode = el
      return child
    },
    removeChild(child) {
      const index = el.children.indexOf(child)
      if (index >= 0) el.children.splice(index, 1)
      child.parentNode = null
      return child
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el)
    },
    addEventListener(type, fn) {
      const set = listeners.get(type) ?? new Set()
      set.add(fn)
      listeners.set(type, set)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    click() {
      for (const fn of [...(listeners.get('click') ?? [])]) fn({ preventDefault() {} })
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
    querySelector: () => null,
  }
  return el
}

function makeDoc({ withRoot = true } = {}) {
  const body = makeEl('body')
  const root = withRoot ? makeEl('div') : null
  if (root) {
    root.className = 'mv-root'
    body.appendChild(root)
  }
  return {
    body,
    root,
    createElement: (tagName) => makeEl(tagName),
    querySelector: (selector) => (root && selector === '.mv-root' ? root : null),
  }
}

function findByClass(node, className) {
  if (!node) return null
  if (String(node.className || '').split(/\s+/).includes(className)) return node
  for (const child of node.children ?? []) {
    const hit = findByClass(child, className)
    if (hit) return hit
  }
  return null
}

async function withDom(options, fn) {
  const doc = makeDoc(options)
  const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, 'document')
  const previous = globalThis.document
  globalThis.document = doc
  try {
    return await fn(doc)
  } finally {
    if (hadDocument) globalThis.document = previous
    else delete globalThis.document
  }
}

/** Replace setTimeout/clearTimeout so the staged deadlines can fire instantly. */
function patchTimers() {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }
  let scheduled = []
  globalThis.setTimeout = (fn, ms) => {
    scheduled.push({ fn, ms: Number(ms) || 0 })
    return scheduled.length
  }
  globalThis.clearTimeout = (id) => {
    const index = Number(id) - 1
    if (index >= 0 && scheduled[index]) scheduled[index] = null
  }
  return {
    fire(ms) {
      const due = scheduled.map((timer, index) => ({ timer, index })).filter(({ timer }) => timer && timer.ms === ms)
      for (const { timer, index } of due) {
        scheduled[index] = null
        timer.fn()
      }
      return due.length
    },
    restore() {
      globalThis.setTimeout = real.setTimeout
      globalThis.clearTimeout = real.clearTimeout
      scheduled = []
    },
  }
}

function extractBridge(overrides = {}) {
  return createCommandBridge({
    getCesium: () => ({ Math: { toDegrees: (r) => (r * 180) / Math.PI, toRadians: (d) => (d * Math.PI) / 180 } }),
    getViewer: () => ({ camera: {}, canvas: { clientWidth: 800, clientHeight: 600, width: 800, height: 600 } }),
    getSources: () => ({ imagery: [], terrain: [], settings: {} }),
    getLayers: () => [{ id: 'l1', name: 'Tiles', visible: true, url: 'https://host/tiles/tileset.json' }],
    getMeta: () => ({ tilesBase: 'https://host/tiles/', reportUrl: 'https://host/r', captureUrl: 'https://host/c', token: 'tok' }),
    getAgentOverlays: () => ({ draw: [], capture: null, drawnFeatures: 0, measuredCount: 0 }),
    getSession: () => 'session-1',
    findLayer: () => ({ id: 'l1', name: 'Tiles', visible: true }),
    normalizeAccessRequest: () => ({ directory: '' }),
    askPathAccess: async () => ({ allowed: false }),
    t,
    message: (error) => error?.message ?? String(error),
    drawAgentOverlay: () => ({ drawn: 1, by_type: {}, bbox: null }),
    clearAgentOverlays: () => {},
    ...overrides,
  })
}

/** A segmentation run that only ever finishes by being aborted (like a real one). */
function abortDrivenExtract(seen) {
  return (options) =>
    new Promise((resolve) => {
      seen.options = options
      seen.signal = options.signal
      seen.progress = options.onProgress
      options.signal.addEventListener('abort', () => {
        seen.aborted = true
        resolve({ count: 0, truncated: false, bbox: null, classes: [], report: {}, geojson: { type: 'FeatureCollection', features: [] } })
      })
    })
}

// ---------------------------------------------------------------------------
// P0-5: coalescing model
// ---------------------------------------------------------------------------

test('P0-5 进度模型：120ms 合并，前导立即绘制 + 一次尾部绘制', () => {
  assert.ok(TASK_PROGRESS_THROTTLE_MS >= 120, `throttle ${TASK_PROGRESS_THROTTLE_MS} must be >= 120ms`)
  assert.ok(1000 / TASK_PROGRESS_THROTTLE_MS <= 8.4, 'at most ~8 repaints per second')
  const clock = fakeClock()
  const model = createTaskProgressModel({
    throttleMs: TASK_PROGRESS_THROTTLE_MS,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })
  const paints = []
  model.subscribe((state) => paints.push(state))
  model.patch({ done: 1, total: 10 })
  assert.equal(paints.length, 1, 'leading edge paints immediately')
  model.patch({ done: 2 })
  model.patch({ done: 3 })
  model.patch({ done: 4 })
  assert.equal(paints.length, 1, 'burst inside the window is coalesced')
  assert.equal(clock.pending(), 1, 'exactly one trailing timer')
  clock.advance(TASK_PROGRESS_THROTTLE_MS)
  assert.equal(paints.length, 2)
  assert.equal(paints[1].done, 4, 'trailing paint carries the newest counters')
  model.dispose()
})

test('P0-5 进度模型：计数不回退，total 增长（窗口细分）不重置进度', () => {
  const clock = fakeClock()
  const model = createTaskProgressModel({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer })
  model.patch({ done: 6, total: 8, found: 3 })
  model.patch({ done: 2, total: 12, found: 1 })
  const state = model.getState()
  assert.equal(state.done, 6, 'done never regresses')
  assert.equal(state.total, 12, 'total may grow when a window subdivides')
  assert.equal(state.found, 3, 'found never regresses')
  model.dispose()
})

test('P0-5 进度模型：finish 立即刷新，不等节流窗口；dispose 后不再绘制', () => {
  const clock = fakeClock(1000)
  const model = createTaskProgressModel({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer })
  const paints = []
  model.subscribe((state) => paints.push(state))
  model.patch({ done: 8, total: 8 })
  model.patch({ done: 9, total: 9 })
  clock.advance(3000)
  model.finish({ found: 5 })
  assert.equal(paints.at(-1).finishedAt, 4000)
  assert.equal(paints.at(-1).stage, 'done')
  assert.equal(paints.at(-1).found, 5)
  const before = paints.length
  model.finish({ found: 6 })
  assert.equal(paints.length, before + 1, 'a second finish still repaints (idempotent data, not a hang)')
  model.dispose()
  model.patch({ done: 12 })
  assert.equal(paints.length, before + 1, 'disposed model is inert')
})

test('P0-5 进度模型：cancel 立即刷新并标记取消', () => {
  const clock = fakeClock()
  const model = createTaskProgressModel({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer })
  const paints = []
  model.subscribe((state) => paints.push(state))
  model.patch({ done: 1, total: 4 })
  model.cancel()
  const last = paints.at(-1)
  assert.equal(last.cancelled, true)
  assert.equal(last.cancelRequested, true)
  assert.equal(clock.pending(), 0, 'cancel flushes the trailing paint instead of leaving a timer')
  model.dispose()
})

// ---------------------------------------------------------------------------
// P0-5: view / aria projection
// ---------------------------------------------------------------------------

test('P0-5 视图：运行中百分比封顶 99，未完成不谎报 100', () => {
  const view = taskProgressView(t, { stage: 'segmenting', done: 10, total: 10, startedAt: 1000 }, 7000)
  assert.equal(view.percent, 99)
  assert.equal(view.ariaValueNow, 99)
  assert.equal(view.ariaValueMin, 0)
  assert.equal(view.ariaValueMax, 100)
  assert.equal(view.running, true)
  assert.equal(view.indeterminate, false)
  assert.equal(view.stageText, 'parse.phaseSegmenting:{"done":10,"total":10}')
  assert.equal(view.metaText, 'parse.progressElapsed:{"s":6}')
})

test('P0-5 视图：total 未知时为 indeterminate（不带 aria-valuenow）', () => {
  const view = taskProgressView(t, { stage: 'working', total: 0, startedAt: 0 }, 0)
  assert.equal(view.percent, null)
  assert.equal(view.indeterminate, true)
  assert.equal(view.ariaValueNow, null)
  assert.equal(view.stageText, 'parse.phaseWorking')
  assert.equal(view.metaText, '')
})

test('P0-5 视图：取消与完成进入终态，停止按钮文案与提示来自 i18n', () => {
  const cancelled = taskProgressView(t, { stage: 'segmenting', done: 4, total: 4, startedAt: 1000, cancelled: true }, 5000)
  assert.equal(cancelled.cancelled, true)
  assert.equal(cancelled.running, false)
  assert.equal(cancelled.percent, 100)
  assert.equal(cancelled.stageText, 'parse.cancelled')
  assert.equal(cancelled.cancelLabel, 'parse.stop')
  assert.equal(cancelled.cancelHint, 'parse.stopHint')
  const done = taskProgressView(t, { stage: 'done', found: 7, startedAt: 1000, finishedAt: 4000 }, 4000)
  assert.equal(done.running, false)
  assert.equal(done.stageText, 'parse.reportComplete:{"n":7}')
  assert.equal(done.metaText, 'parse.progressFound:{"n":7} · parse.progressElapsed:{"s":3}')
})

test('P0-5 事件映射：segmentInstances 的 window 事件只产出段内字段', () => {
  assert.deepEqual(progressPatch({ phase: 'window', done: 2, total: 4, found: 1, windowId: 'w3' }), {
    done: 2,
    total: 4,
    found: 1,
    stage: 'segmenting',
  })
  assert.deepEqual(progressPatch({}), {}, 'anonymous event patches nothing')
  assert.deepEqual(progressPatch(null), {})
  assert.deepEqual(progressPatch({ done: 'x', total: Number.NaN }), {}, 'non-finite counters are dropped')
})

// ---------------------------------------------------------------------------
// P0-5: the DOM overlay
// ---------------------------------------------------------------------------

test('P0-5 浮层：挂在 .mv-root 内，带 progressbar/aria-live/停止按钮', async () => {
  await withDom({}, async (doc) => {
    const clock = fakeClock()
    const handle = mountTaskProgress({
      t,
      titleKey: 'tool.action.extract',
      tickerMs: 0,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    })
    assert.ok(handle)
    assert.equal(doc.root.children[0], handle.element, 'mounted inside the panel root, not the document body')
    const root = handle.element
    assert.equal(root.className, 'mv-task-progress')
    assert.equal(root.getAttribute('role'), 'group')
    assert.equal(root.getAttribute('aria-busy'), 'true')
    assert.equal(findByClass(root, 'mv-task-progress-title').textContent, 'tool.action.extract')
    const stage = findByClass(root, 'mv-task-progress-stage')
    assert.equal(stage.getAttribute('aria-live'), 'polite')
    assert.equal(stage.getAttribute('aria-atomic'), 'true')
    assert.equal(stage.textContent, 'parse.phaseCapturing')
    const track = findByClass(root, 'mv-task-progress-track')
    assert.equal(track.getAttribute('role'), 'progressbar')
    assert.equal(track.getAttribute('aria-valuemin'), '0')
    assert.equal(track.getAttribute('aria-valuemax'), '100')
    assert.equal(track.getAttribute('aria-valuenow'), null, 'indeterminate before the first window')
    const bar = findByClass(root, 'mv-task-progress-bar')
    assert.equal(bar.className, 'mv-task-progress-bar is-indet')
    const cancel = findByClass(root, 'mv-task-progress-cancel')
    assert.equal(cancel.getAttribute('type'), 'button')
    assert.equal(cancel.textContent, 'parse.stop')
    assert.equal(cancel.getAttribute('aria-label'), 'parse.stopHint')
    assert.equal(cancel.getAttribute('title'), 'parse.stopHint')
    assert.equal(cancel.disabled, false)
    handle.dispose()
  })
})

test('P0-5 浮层：update 经节流写入 aria-valuenow/宽度，finish 后按钮禁用', async () => {
  await withDom({}, async (doc) => {
    const clock = fakeClock()
    const handle = mountTaskProgress({
      t,
      titleKey: 'tool.action.extract',
      tickerMs: 0,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    })
    // The bridge forwards `progressPatch(event)` here, so drive the same shape.
    handle.update(progressPatch({ phase: 'window', done: 1, total: 4, found: 1 }))
    handle.update(progressPatch({ phase: 'window', done: 2, total: 4, found: 1 }))
    clock.advance(TASK_PROGRESS_THROTTLE_MS)
    const root = handle.element
    const track = findByClass(root, 'mv-task-progress-track')
    const bar = findByClass(root, 'mv-task-progress-bar')
    assert.equal(track.getAttribute('aria-valuenow'), '50')
    assert.equal(bar.style.getPropertyValue('width'), '50%')
    assert.equal(bar.className, 'mv-task-progress-bar')
    assert.equal(findByClass(root, 'mv-task-progress-stage').textContent, 'parse.phaseSegmenting:{"done":2,"total":4}')
    assert.equal(findByClass(root, 'mv-task-progress-meta').textContent, 'parse.progressFound:{"n":1}')
    handle.finish({ found: 2 })
    assert.equal(root.getAttribute('aria-busy'), 'false')
    assert.equal(findByClass(root, 'mv-task-progress-cancel').disabled, true)
    // The window total is an estimate that can over-shoot, so a finished bar
    // freezes at the reached fraction instead of snapping to a false 100%.
    assert.equal(track.getAttribute('aria-valuenow'), '50')
    const cancelNode = findByClass(root, 'mv-task-progress-cancel')
    handle.dispose()
    assert.equal(doc.root.children.includes(root), false, 'dispose removes the node')
    assert.equal(cancelNode.listenerCount('click'), 0, 'dispose detaches the handler')
  })
})

test('P0-5 浮层：停止按钮只触发一次 onCancel，并立刻进入取消态', async () => {
  await withDom({}, async (doc) => {
    let cancels = 0
    const clock = fakeClock()
    const handle = mountTaskProgress({
      t,
      titleKey: 'tool.action.extract',
      tickerMs: 0,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onCancel: () => {
        cancels += 1
      },
    })
    const cancel = findByClass(handle.element, 'mv-task-progress-cancel')
    cancel.click()
    cancel.click()
    assert.equal(cancels, 1, 'double click aborts once')
    assert.equal(handle.element.getAttribute('aria-busy'), 'false')
    assert.equal(findByClass(handle.element, 'mv-task-progress-stage').textContent, 'parse.cancelled')
    handle.cancel()
    assert.equal(cancels, 1, 'programmatic cancel after the click is a no-op')
    handle.dispose()
    void doc
  })
})

test('P0-5 浮层：没有 DOM 时返回 null（Node/SSR 宿主可 fire-and-forget）', () => {
  assert.equal(
    Object.prototype.hasOwnProperty.call(globalThis, 'document') ? null : mountTaskProgress({ t }),
    null,
  )
})

test('P0-5 浮层：缺少 .mv-root 时回退挂到 body', async () => {
  await withDom({ withRoot: false }, async (doc) => {
    const handle = mountTaskProgress({ t, titleKey: 'tool.action.extract', tickerMs: 0 })
    assert.ok(handle)
    assert.equal(doc.body.children[0], handle.element)
    handle.dispose()
  })
})

// ---------------------------------------------------------------------------
// P0-5: bridge wiring — progress forwarding, real cancel, staged deadlines
// ---------------------------------------------------------------------------

test('P0-5 命令桥：提取进度转发到浮层（阶段文案 + aria）', async () => {
  await withDom({}, async (doc) => {
    const seen = {}
    let resolveExtract = null
    const bridge = extractBridge({
      runAgentExtraction: (options) =>
        new Promise((resolve) => {
          seen.progress = options.onProgress
          seen.signal = options.signal
          resolveExtract = resolve
        }),
    })
    const running = bridge.runCommand('extract', {})
    await tick()
    seen.progress({ phase: 'window', done: 2, total: 4, found: 1 })
    await new Promise((resolve) => setTimeout(resolve, TASK_PROGRESS_THROTTLE_MS + 120))
    const root = findByClass(doc.root, 'mv-task-progress')
    assert.ok(root, 'overlay mounted by the bridge')
    assert.equal(findByClass(root, 'mv-task-progress-stage').textContent, 'parse.phaseSegmenting:{"done":2,"total":4}')
    assert.equal(findByClass(root, 'mv-task-progress-track').getAttribute('aria-valuenow'), '50')
    assert.equal(findByClass(root, 'mv-task-progress-meta').textContent, 'parse.progressFound:{"n":1}')
    resolveExtract({ count: 2 })
    const result = await running
    assert.equal(result.count, 2)
    assert.equal(findByClass(doc.root, 'mv-task-progress'), null, 'a finished run leaves no overlay behind')
    assert.equal(seen.signal.aborted, false, 'a normal finish does not abort the pipeline')
  })
})

test('P0-5 命令桥：停止按钮经同一个 AbortSignal 真正中断，结果标记 cancelled', async () => {
  await withDom({}, async (doc) => {
    const seen = {}
    const bridge = extractBridge({ runAgentExtraction: abortDrivenExtract(seen) })
    const running = bridge.runCommand('extract', {})
    await tick()
    const cancel = findByClass(doc.root, 'mv-task-progress')
    assert.ok(cancel)
    assert.equal(seen.signal.aborted, false)
    findByClass(doc.root, 'mv-task-progress-cancel').click()
    const result = await running
    assert.equal(seen.aborted, true, 'the pipeline saw the abort')
    assert.equal(seen.signal.aborted, true)
    assert.equal(result.cancelled, true)
    assert.equal(result.stopped, true)
    assert.equal(result.message, 'parse.cancelled')
    assert.equal(findByClass(doc.root, 'mv-task-progress'), null)
  })
})

test('P0-5 命令桥：同一面板不并发两次提取，第二次给出 [busy] 与下一步', async () => {
  await withDom({}, async () => {
    const seen = {}
    const bridge = extractBridge({ runAgentExtraction: abortDrivenExtract(seen) })
    const first = bridge.runCommand('extract', {})
    await tick()
    await assert.rejects(() => bridge.runCommand('extract', {}), /\[busy\] parse\.err\.busy .*next: /)
    findByClass(globalThis.document.root, 'mv-task-progress-cancel').click()
    await first
    const again = bridge.runCommand('extract', {})
    await tick()
    assert.ok(seen.signal.aborted === false, 'the lock is released once the aborted run settles')
    findByClass(globalThis.document.root, 'mv-task-progress-cancel').click()
    await again
  })
})

test('P0-5 命令桥：90s 无进展按停滞超时终止（早于总上限）', async () => {
  await withDom({}, async () => {
    const timers = patchTimers()
    try {
      const seen = {}
      const bridge = extractBridge({ runAgentExtraction: abortDrivenExtract(seen) })
      const running = bridge.runCommand('extract', {})
      await tick()
      assert.equal(timers.fire(90000), 1, 'the idle deadline is armed')
      await assert.rejects(() => running, /\[timeout\] parse\.err\.timeout .*next: /)
      assert.equal(seen.aborted, true, 'a stalled run is aborted, not merely abandoned')
      assert.equal(findByClass(globalThis.document.root, 'mv-task-progress'), null)
    } finally {
      timers.restore()
    }
  })
})

test('P0-5 命令桥：200s 总上限低于调用方 240s 看门狗，超时文案可操作', async () => {
  await withDom({}, async () => {
    const timers = patchTimers()
    try {
      const seen = {}
      const bridge = extractBridge({ runAgentExtraction: abortDrivenExtract(seen) })
      const running = bridge.runCommand('extract', {})
      await tick()
      assert.equal(timers.fire(200000), 1, 'the ceiling deadline is armed')
      await assert.rejects(() => running, /\[timeout\] agent\.commandTimeout:\{"seconds":200\}/)
      assert.ok(200 < 240, 'inner ceiling stays below the ViewerSurface extract budget')
      assert.equal(seen.aborted, true)
    } finally {
      timers.restore()
    }
  })
})

test('P0-5 命令桥：无 DOM 环境照常返回结果（不因浮层缺失而失败）', async () => {
  const bridge = extractBridge({ runAgentExtraction: async () => ({ count: 3, truncated: false }) })
  const result = await bridge.runCommand('extract', {})
  assert.equal(result.count, 3)
})

// ---------------------------------------------------------------------------
// P0-5: stylesheet contract (tokens, touch target, motion safety)
// ---------------------------------------------------------------------------

test('P0-5 样式：只用 --mv-* token，44px 触摸目标，非 fixed，含降级媒体查询', () => {
  assert.match(TASK_PROGRESS_CSS, /\.mv-task-progress\{/)
  assert.match(TASK_PROGRESS_CSS, /min-block-size:var\(--mv-h-touch\)/)
  assert.match(TASK_PROGRESS_CSS, /min-inline-size:var\(--mv-h-touch\)/)
  assert.doesNotMatch(TASK_PROGRESS_CSS, /position:\s*fixed/, 'a11y tests reject fixed overlays')
  assert.doesNotMatch(TASK_PROGRESS_CSS, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'colours must come from tokens')
  assert.match(TASK_PROGRESS_CSS, /box-shadow:var\(--mv-shadow-lift\)/, 'single shadow token (gate rejects layering)')
  assert.match(TASK_PROGRESS_CSS, /@keyframes mv-task-progress-slide/)
  assert.match(TASK_PROGRESS_CSS, /@media \(prefers-reduced-motion:reduce\)/)
  assert.match(TASK_PROGRESS_CSS, /@media \(forced-colors:active\)/)
  assert.match(TASK_PROGRESS_CSS, /@media \(max-width:420px\)/)
})

// ---------------------------------------------------------------------------
// C4: sun sweep throttling + hidden pause
// ---------------------------------------------------------------------------

test('C4 太阳时钟：按 dt×speed 推进并在午夜回绕', () => {
  assert.equal(advanceSunClock(600, 1, 2), 602)
  assert.equal(advanceSunClock(1439, 1, 2), 1, 'wraps at 1440 minutes')
  assert.equal(advanceSunClock(10, -5, 3), 10, 'negative dt never rewinds')
  assert.equal(advanceSunClock(10, 1, -2), 10, 'negative speed never rewinds')
  assert.equal(advanceSunClock(Number.NaN, 1, 1), 1)
})

test('C4 场景写入节流：≤12.5 次/秒，且只有钟面真的前进才写', () => {
  assert.ok(SUN_SCENE_STEP_MS >= 80, 'at most 12.5 scene writes per second')
  assert.ok(1000 / SUN_SCENE_STEP_MS <= 12.5)
  assert.ok(SUN_UI_SYNC_MS >= 200, 'readout sync is decoupled from the scene cadence')
  assert.ok(SUN_MIN_ADVANCE_MINUTES > 0)
  assert.equal(shouldApplySunStep({ now: 1000, lastSceneMs: 1000, advancedMinutes: 1 }), false, 'too soon')
  assert.equal(shouldApplySunStep({ now: 1080, lastSceneMs: 1000, advancedMinutes: 1 }), true)
  assert.equal(shouldApplySunStep({ now: 1080, lastSceneMs: 1000, advancedMinutes: 0.1 }), false, 'clock barely moved')
  assert.equal(shouldApplySunStep({ now: 1080, lastSceneMs: 1000, advancedMinutes: SUN_MIN_ADVANCE_MINUTES }), true)
  assert.equal(shouldApplySunStep({ now: 5000, lastSceneMs: undefined, advancedMinutes: 0.5 }), true, 'first frame is due')
})

// ---------------------------------------------------------------------------
// C7: raster autoplay gating + frame loop
// ---------------------------------------------------------------------------

test('C7 栅格播放：隐藏/禁用/单帧都不推进，恢复后从当前帧继续', () => {
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: false, disabled: false, frameCount: 3 }), true)
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: true, disabled: false, frameCount: 3 }), false, 'hidden tab pauses')
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: false, disabled: true, frameCount: 3 }), false)
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: false, disabled: false, frameCount: 1 }), false, 'nothing to advance')
  assert.equal(rasterPlaybackRunning({ playing: false, hidden: false, disabled: false, frameCount: 3 }), false)
  assert.equal(nextRasterFrameIndex(0, 3), 1)
  assert.equal(nextRasterFrameIndex(2, 3), 0, 'loops')
  assert.equal(nextRasterFrameIndex(-1, 3), 0, 'negative index normalises')
  assert.equal(nextRasterFrameIndex(5, 2), 0)
})

// ---------------------------------------------------------------------------
// parse flow magic numbers are now named
// ---------------------------------------------------------------------------

test('parse 流程：动画/时钟魔法数改为具名常量', () => {
  assert.equal(PARSE_CLOCK_TICK_MS, 500, 'elapsed readout tick')
  assert.ok(Object.isFrozen(PARSE_STAGE_FRACTIONS))
  assert.equal(PARSE_STAGE_FRACTIONS.refining, 0.62)
  assert.equal(PARSE_STAGE_FRACTIONS.locating, 0.22)
  assert.equal(PARSE_STAGE_FRACTIONS.scanning, 0.08)
  assert.ok(PARSE_STAGE_FRACTIONS.refining > PARSE_STAGE_FRACTIONS.locating)
  assert.ok(PARSE_STAGE_FRACTIONS.locating > PARSE_STAGE_FRACTIONS.scanning)
})
