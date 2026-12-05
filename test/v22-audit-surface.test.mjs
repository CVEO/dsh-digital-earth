/**
 * v1.8 UI 审计 surface 侧修复的回归测试（P0-1 / P0-2 / A6 / A7 / C1 / C5 / C8 / C9 / E1）。
 *
 * 分两类断言：源文本接线（挂载条件、确认路径、toast 队列、键盘入口）和纯函数行为
 * （motion / tour / measure-render / cursor 在 Node 里直接跑，不需要 Cesium）。
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readRepoFile = (path) => readFileSync(join(root, path), 'utf8')

const { applyToolCursor } = await import('../src/client/scene/cursor.js')
const { cameraKeyAction, flightDuration, prefersReducedMotion } = await import('../src/client/scene/motion.js')
const { isMeasureComplete } = await import('../src/client/scene/measure-render.js')
const { tourDuration } = await import('../src/client/scene/tour.js')

/** 跑一段代码，期间把 `prefers-reduced-motion` 伪装成 reduce 或不 reduce。 */
function withReducedMotion(reduce, run) {
  const previous = globalThis.window
  globalThis.window = { matchMedia: () => ({ matches: reduce }) }
  try {
    return run()
  } finally {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  }
}

const surfaceSource = () => readRepoFile('src/client/viewer/ViewerSurface.js')
const moduleSource = (name) => readRepoFile(`src/client/viewer/${name}.js`)

test('P0-1：指认动作条只在 identify 模式挂载', () => {
  const source = surfaceSource()
  assert.match(source, /!chromeHidden && tool === 'identify' && h\(SelectionActions/, '动作条挂载条件必须可满足')
  assert.doesNotMatch(source, /!chromeHidden && !tool && h\(SelectionActions/, '`!tool` 恒为假，会把动作条整条屏蔽')
  assert.match(source, /const \[tool, setTool\] = React\.useState\('identify'\)/)
})

test('P0-2：图层移除先确认、说明连带清除、并留一级撤销', () => {
  const source = moduleSource('layer-removal')
  const surface = surfaceSource()
  assert.match(source, /function confirmRemoveLayer\(layer, sideEffects\)/)
  assert.match(source, /title: t\('confirm\.removeOverlayTitle'\)/)
  assert.match(source, /analysisRef\.current\.layerId === id \? t\('panel\.tab\.result'\)/)
  assert.match(source, /shaderEntriesRef\.current\.has\(id\) \? t\('layers\.propsShader'\)/)
  assert.match(source, /async function removeLayerWithConfirm\(id\)/)
  assert.match(source, /if \(await confirmRemoveLayer\(layer, sideEffects\) !== true\) return null/, '取消确认必须什么都没发生')
  assert.match(surface, /onRemoveLayer: removeLayerWithConfirm/, '图层面板行菜单必须走确认路径')
  assert.match(source, /function restoreRemovedLayer\(\)/)
  assert.match(source, /removedLayerRef\.current = \{ layer: removed, index \}/, '撤销需要原始位置')
  assert.match(source, /action: \{ label: t\('parse\.undo'\), run: restoreRemovedLayer \}/)
  assert.match(surface, /^ {8}removeLayer, clearAnalysis,/m, 'Agent 命令路径保持同步、无对话框')
})

test('A6：切换工具不提交半成品量测', () => {
  const source = moduleSource('measure-session')
  assert.match(source, /if \(isMeasureComplete\(measureRef\.current\)\) commit\(\)/, '只提交几何完整的结果')
  assert.doesNotMatch(source, /cancelSelection\(viewerRef\.current\)\n\s*commit\(\)/, '旧的强制提交必须消失')
  assert.match(source, /clearDraft\(\{ keepProfile: next === 'profile' \}\)/)
})

test('A7：量测基准由状态驱动，切换后不回弹', () => {
  const surface = surfaceSource()
  const source = moduleSource('measure-session')
  assert.match(surface, /const \[measureBasis, setMeasureBasis\] = React\.useState\(null\)/)
  assert.match(source, /setMeasureBasis\(basis\)/)
  assert.match(source, /setMeasureBasis\(basis \?\? null\)/)
  assert.match(surface, /measureBasis: measureBasis \?\? measureRef\.current\.basis/)
  assert.doesNotMatch(surface, /measureBasis: measureRef\.current\.basis,/, '渲染期读 ref 会让下拉框弹回旧值')
})

test('A6/A7 纯函数：isMeasureComplete 只认几何完整的草稿', () => {
  assert.equal(isMeasureComplete(null), false)
  assert.equal(isMeasureComplete({ mode: 'distance', points: [[0, 0]] }), false)
  assert.equal(isMeasureComplete({ mode: 'distance', points: [[0, 0], [1, 1]] }), true)
  assert.equal(isMeasureComplete({ mode: 'area', points: [[0, 0], [1, 1]] }), false)
  assert.equal(isMeasureComplete({ mode: 'area', points: [[0, 0], [1, 1], [1, 0]] }), true)
  assert.equal(isMeasureComplete({ mode: 'height', points: [[0, 0]] }), false)
  assert.equal(isMeasureComplete({ mode: 'height', points: [[0, 0], [1, 1]] }), true)
  assert.equal(isMeasureComplete({ mode: 'height', points: [[0, 0], [1, 1], [2, 2]] }), false)
  assert.equal(isMeasureComplete({ mode: 'identify', points: [[0, 0], [1, 1]] }), false)
})

test('C1：减少动态效果时飞行时长归零（motion / tour / frame）', () => {
  assert.equal(prefersReducedMotion(), false)
  assert.ok(flightDuration(500) > 0)
  assert.ok(flightDuration(120000) > 0)
  const view = { lon: 0, lat: 0, height: 1200, heading: 0, pitch: -45 }
  assert.ok(tourDuration(view, { ...view, lon: 1 }) > 0)
  withReducedMotion(true, () => {
    assert.equal(prefersReducedMotion(), true)
    assert.equal(flightDuration(500), 0)
    assert.equal(flightDuration(120000), 0)
    assert.equal(tourDuration(view, { ...view, lon: 1 }), 0, '导览必须直接跳站')
  })
  const frame = readRepoFile('src/client/scene/frame.js')
  assert.match(frame, /const travel = prefersReducedMotion\(\)/)
  assert.match(frame, /const travel = prefersReducedMotion\(\) \? 0 :/, 'flyToCartographic 也要跟系统设置')
})

test('C5：toast 同键覆盖、重试不被挤掉、最多三条', () => {
  const source = moduleSource('toast-queue')
  assert.match(source, /React\.useRef\(new Map\(\)\)/)
  assert.match(source, /key: options\.key \?\? `toast-\$\{\(seq\.current \+= 1\)\}`/, '同键覆盖，不同键排队')
  assert.match(source, /const pinned = others\.filter\(\(item\) => item\.retry\)/)
  assert.match(source, /if \(entry\.sticky && !entry\.retry\) return \[entry, \.\.\.pinned, \.\.\.sticky\.slice\(1\), \.\.\.rest\]/, '常驻状态行占最下位')
  assert.match(source, /return \[\.\.\.\(entry\.retry \? \[entry\] : \[\]\)/, '重试项必须留在最前')
  assert.match(source, /const QUEUE_LIMIT = 3/, '队列上限三条，避免遮住画面')
  assert.match(source, /\.slice\(0, QUEUE_LIMIT\)/)
  assert.match(source, /className: 'mv-toast'/)
  assert.match(source, /'aria-live': 'polite'/)
  assert.match(surfaceSource(), /h\(ToastStack, \{ key: 'toasts', toasts, t, dismissToast, stopToastTimer \}\)/)
})

test('C3：在途 provider 状态走同一条 toast 通道，不再占第二个绝对定位盒', () => {
  const source = moduleSource('toast-queue')
  const surface = surfaceSource()
  assert.match(source, /export function usePinnedStatus\(\{ text, active, showToast, dismissToast \}\)/, '常驻状态行由 hook 维护')
  assert.match(source, /showToast\(text, \{ key: 'pinned-status', sticky: true \}\)/)
  assert.match(source, /if \(!entry\.retry && !entry\.sticky\)/, '常驻行不参与 6 秒生命周期')
  assert.match(source, /'data-pinned': entry\.sticky \? 'true' : undefined/, '常驻行有独立标记（只改外观不改定位）')
  assert.match(surface, /usePinnedStatus\(\{\n\s+text: busy \|\| t\('toast\.loadingData'\),\n\s+active: imageryBusy \|\| terrainBusy,/)
  assert.doesNotMatch(surface, /mv-busy-line/, '第二个底部绝对定位盒已移除')
  const a11y = readRepoFile('src/client/ui/a11y-css.js')
  assert.doesNotMatch(a11y, /\.mv-busy-line\{/, '旧定位规则已删除')
  assert.match(a11y, /\.mv-toast\[data-pinned\]\{border-radius:var\(--mv-r-pill\);border-color:var\(--mv-line-strong\)\}/, '常驻行只覆盖外观')
  // 单一通道 = 底部阶梯只由 --mv-toast-bottom 决定：任务卡按 3 个槽位让位。
  const progress = readRepoFile('src/client/ui/task-progress-css.js')
  assert.match(progress, /bottom:calc\(var\(--mv-toast-bottom\) \+ 3 \* 46px \+ 8px \+ env\(safe-area-inset-bottom,0px\)\)/, '桌面按三个槽位让位')
  assert.match(progress, /@media \(max-width:420px\)\{\.mv-task-progress\{bottom:calc\(var\(--mv-viewport-inset,0px\) \+ max\(40px,env\(safe-area-inset-bottom\)\) \+ 3 \* 46px \+ 8px\)/, '窄屏收起 chrome 时按同一阶梯让位，不再硬编码 96px')
})

test('C8：页面隐藏时暂停默认渲染循环（保守修法，不动 requestRenderMode）', () => {
  const source = moduleSource('viewport-keys')
  const surface = surfaceSource()
  assert.match(source, /viewer\.useDefaultRenderLoop = document\.visibilityState !== 'hidden'/)
  assert.match(source, /document\.addEventListener\('visibilitychange', syncRenderLoop\)/)
  assert.match(source, /document\.removeEventListener\('visibilitychange', syncRenderLoop\)/, '卸载要摘掉监听')
  assert.match(surface, /useVisibilityRenderLoop\(viewerRef\)/)
  assert.doesNotMatch(source, /requestRenderMode = true/, '审计只要求保守降级，不引入 requestRenderMode')
  assert.doesNotMatch(surface, /requestRenderMode = true/)
})

test('C9：每个工具模式有光标，canvas 优先，identify 恢复默认', () => {
  const element = { style: {} }
  assert.equal(applyToolCursor(element, 'distance'), 'crosshair')
  assert.equal(element.style.cursor, 'crosshair')
  assert.equal(applyToolCursor(element, 'area'), 'crosshair')
  assert.equal(applyToolCursor(element, 'height'), 'crosshair')
  assert.equal(applyToolCursor(element, 'select'), 'pointer')
  assert.equal(applyToolCursor(element, 'identify'), '')
  assert.equal(element.style.cursor, '')
  assert.equal(applyToolCursor(null, 'distance'), null)
  const canvas = { style: {} }
  const host = { style: {}, querySelector: (selector) => (selector === 'canvas' ? canvas : null) }
  assert.equal(applyToolCursor(host, 'height'), 'crosshair')
  assert.equal(canvas.style.cursor, 'crosshair', 'Cesium 的 canvas 盖在容器上，必须直接写它')
  assert.match(surfaceSource(), /applyToolCursor\(globeRef\.current, tool\)/)
})

test('E1：视口可聚焦、被读屏识别，方向键/加减号驱动相机', () => {
  const source = moduleSource('viewport-keys')
  const surface = surfaceSource()
  assert.match(source, /element\.setAttribute\('role', 'region'\)/)
  assert.match(source, /element\.setAttribute\('tabindex', '0'\)/)
  assert.match(source, /element\.setAttribute\('aria-label', label\)/)
  assert.match(source, /element\.addEventListener\('keydown', onKeyDown\)/)
  assert.match(source, /element\.removeEventListener\('keydown', onKeyDown\)/, '卸载要摘掉监听')
  assert.match(source, /cameraKeyAction\(viewerRef\.current, event\.key\)/)
  assert.match(surface, /useViewportKeys\(\{ globeRef, viewerRef, label: t\('panel\.title'\) \}\)/)
  assert.ok(
    surface.includes("h('div', { key: 'globe', ref: globeRef, className: 'mv-globe' })"),
    'globe 宿主仍是最初的单行写法（v18 覆盖层顺序契约）',
  )

  const calls = []
  const camera = {
    positionCartographic: { height: 2000 },
    moveLeft: (amount) => calls.push(['moveLeft', amount]),
    zoomIn: (amount) => calls.push(['zoomIn', amount]),
    zoomOut: (amount) => calls.push(['zoomOut', amount]),
  }
  const viewer = { camera, scene: { requestRender: () => calls.push(['render']) } }
  assert.equal(cameraKeyAction(viewer, 'ArrowLeft'), true)
  assert.deepEqual(calls[0], ['moveLeft', 500], '平移步长按高度 25%')
  assert.equal(cameraKeyAction(viewer, '='), true)
  assert.deepEqual(calls.at(-2), ['zoomIn', 700], '缩放步长按高度 35%')
  assert.equal(cameraKeyAction(viewer, '-'), true)
  assert.deepEqual(calls.at(-2), ['zoomOut', 700])
  assert.equal(cameraKeyAction(viewer, 'x'), false)
  assert.equal(cameraKeyAction({}, 'ArrowLeft'), false)
  assert.equal(cameraKeyAction(viewer, null), false)
})
