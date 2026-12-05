/**
 * v2.2 UI audit — modal / menu / keyboard accessibility remediation.
 *
 * Every assertion here maps to one audit item: P0-8 (single modal focus trap),
 * E2 (labelled modals), E3 (trap gaps), E4 (roving menu keys), A4 (one Escape
 * stack), E5 (real settings tablist), E6 (keyboard + touch chart readout),
 * B1/B2 (profile bar reachability, chart dialog inside the panel) and the
 * role/aria-checked correctness of the menu rows.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { register } from 'node:module'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const repo = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

/** Depth-first walk over a react-stub element tree (arrays, slots, strings). */
function walk(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) {
    for (const child of node) walk(child, predicate, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  const children = node.children !== undefined ? node.children : node.props?.children
  if (children !== undefined) walk(children, predicate, out)
  return out
}

const findOne = (node, predicate) => walk(node, predicate)[0]

test('P0-8/E3：焦点陷阱只有一份实现，图表对话框与滑动条不再私建', async () => {
  const chart = repo('src/client/ui/profile-chart.js')
  assert.match(chart, /const dialogRef = useDialogA11y\(\{ open: true, onEscape: onClose \}\)/)
  assert.doesNotMatch(chart, /document\.addEventListener\('keydown'/, '图表对话框不得保留自己的 keydown 陷阱')
  assert.doesNotMatch(chart, /React\.useEffect/, '图表对话框不再自己管理焦点/键序')

  const swipe = repo('src/client/ui/swipe-bar.js')
  assert.match(swipe, /useEscapeLayer\(/)
  assert.match(swipe, /ESCAPE_PRIORITIES\.floating/)
  assert.doesNotMatch(swipe, /document\.addEventListener\('keydown'/, '滑动条 Esc 交给统一栈')

  const modal = repo('src/client/ui/use-dialog-a11y.js')
  assert.match(modal, /export function dialogFocusables/)
  assert.match(modal, /addEventListener\('keydown', onKeyDown, true\)/)
  assert.match(modal, /addEventListener\?\.\('focusin'/, '对话框要兜住从外部拉回的焦点')
  assert.match(modal, /data-mv-modal-trigger/, '触发器消失时要有兜底焦点')
  assert.match(modal, /\[hidden\], \[inert\], \[aria-hidden="true"\]/, '隐藏元素不得进入 Tab 顺序')

  const { dialogFocusables } = await import('../src/client/ui/use-dialog-a11y.js')
  const visible = { disabled: false, closest: () => null }
  const hidden = {
    disabled: false,
    closest: (selector) => (selector === '[hidden], [inert], [aria-hidden="true"]' ? { hidden: true } : null),
  }
  const disabled = { disabled: true, closest: () => null }
  const fakeDialog = { querySelectorAll: () => [visible, hidden, disabled] }
  assert.deepEqual(dialogFocusables(fakeDialog), [visible], '隐藏/禁用元素不算可聚焦目标')
  assert.deepEqual(dialogFocusables({}), [], '没有 DOM 的替身安全返回')
})

test('E2/E5：健康与图层扫描对话框有可访问名，设置页是真正的 tablist/tab/tabpanel', () => {
  const dialogs = repo('src/client/ui/dialogs.js')
  assert.match(dialogs, /'aria-label': t\('health\.title'\)/)
  assert.match(dialogs, /'aria-label': t\('layers\.title'\)/)
  assert.match(dialogs, /'aria-label': t\('settings\.title'\)/)
  assert.match(dialogs, /role: 'tablist'/)
  assert.match(dialogs, /role: 'tab'/)
  assert.match(dialogs, /role: 'tabpanel'/)
  assert.match(dialogs, /'aria-controls': `mv-settings-panel-\$\{value\}`/)
  assert.match(dialogs, /'aria-labelledby': `mv-settings-tab-\$\{tab\}`/)
  assert.match(dialogs, /tabIndex: tab === value \? 0 : -1/, '设置页签复用 roving tabindex')
  assert.doesNotMatch(dialogs, /role: 'tab'[^\n]*aria-pressed/, '页签用 aria-selected 而非 aria-pressed')
})

test('E4：菜单 roving tabindex 与方向键语义', async () => {
  const { menuRovingTarget, menuRovingItems, installMenuRoving, MENU_ITEM_SELECTOR, MenuItem } = await import(
    '../src/client/ui/menu-item.js'
  )

  assert.equal(menuRovingTarget(-1, 3, 'ArrowDown'), 0, '从触发器进入落在第一项')
  assert.equal(menuRovingTarget(-1, 3, 'ArrowUp'), 2, '向上进入落在最后一项')
  assert.equal(menuRovingTarget(2, 3, 'ArrowDown'), 0, '末项向下回绕')
  assert.equal(menuRovingTarget(0, 3, 'ArrowUp'), 2, '首项向上回绕')
  assert.equal(menuRovingTarget(1, 3, 'Home'), 0)
  assert.equal(menuRovingTarget(1, 3, 'End'), 2)
  assert.equal(menuRovingTarget(1, 3, 'Tab'), -1, 'Tab 不属于菜单手势，交给浏览器')
  assert.equal(menuRovingTarget(0, 0, 'ArrowDown'), -1, '空菜单不猜目标')
  assert.match(MENU_ITEM_SELECTOR, /role="menuitem"/)

  const items = [
    { disabled: false, closest: () => null, tabIndex: undefined },
    { disabled: true, closest: () => null, tabIndex: undefined },
    { disabled: false, closest: () => ({ hidden: true }), tabIndex: undefined },
    { disabled: false, closest: () => null, tabIndex: undefined },
  ]
  const panel = { querySelectorAll: () => items }
  const roving = menuRovingItems(panel)
  assert.equal(roving.length, 2, '禁用项与隐藏项不是方向键目标')
  installMenuRoving(panel)
  assert.equal(roving[0].tabIndex, 0, '第一项是唯一 Tab 停靠点')
  assert.equal(roving[1].tabIndex, -1)
  assert.deepEqual(installMenuRoving({ querySelectorAll: () => [] }), [], '空面板安全')

  const checked = MenuItem({ children: '标注', checked: true })
  assert.equal(checked.props.role, 'menuitemcheckbox')
  assert.equal(checked.props['aria-checked'], true)
  assert.equal(MenuItem({ children: '标注', checked: false }).props['aria-checked'], false)
  assert.equal(MenuItem({ children: '飞行' }).props.role, 'menuitem')
})

test('E4/A4：顶栏菜单接上键盘手势，并且不引入 React hooks（直接调用测试）', () => {
  const topbar = repo('src/client/ui/topbar.js')
  assert.match(topbar, /import \{ MenuItem, installMenuRoving, menuRovingItems, menuRovingTarget \} from '\.\/menu-item\.js'/)
  assert.match(topbar, /installMenuRoving\(el\)/)
  assert.match(topbar, /onKeyDown: onMenuKeyDown/)
  assert.match(topbar, /onKeyDown: \(event\) => onTriggerKeyDown\(event, id\)/)
  assert.match(topbar, /ref: fitMenuPanel/)
  assert.match(topbar, /role: 'presentation'/, '分组标题不是菜单项，不能进方向键序列')
  assert.doesNotMatch(topbar, /React\.use(State|Effect|Ref|Memo|Callback)\(/)
})

test('A4：Esc 栈按 菜单 > 浮动层 > 工具模式 消费，模态已消费时不再下传', async () => {
  const previousDocument = globalThis.document
  const listeners = new Set()
  globalThis.document = {
    addEventListener: (type, handler) => {
      if (type === 'keydown') listeners.add(handler)
    },
    removeEventListener: (type, handler) => {
      if (type === 'keydown') listeners.delete(handler)
    },
  }
  try {
    const { registerEscapeLayer, escapeLayerCount, ESCAPE_PRIORITIES } = await import('../src/client/ui/escape-stack.js')
    const calls = []
    const press = (init = {}) => {
      const event = { key: 'Escape', defaultPrevented: false, ...init }
      for (const handler of [...listeners]) handler(event)
      return event
    }
    const disposeTool = registerEscapeLayer(() => {
      calls.push('tool')
      return true
    }, ESCAPE_PRIORITIES.tool)
    const disposeFloating = registerEscapeLayer(() => {
      calls.push('floating')
      return true
    }, ESCAPE_PRIORITIES.floating)
    const disposeMenu = registerEscapeLayer(() => {
      calls.push('menu')
      return true
    }, ESCAPE_PRIORITIES.menu)
    assert.equal(escapeLayerCount(), 3)

    press()
    assert.deepEqual(calls, ['menu'], '菜单层先消费')
    press({ defaultPrevented: true })
    assert.deepEqual(calls, ['menu'], '模态已 preventDefault 的 Esc 不再传到下层')

    disposeMenu()
    press()
    assert.deepEqual(calls, ['menu', 'floating'])
    disposeFloating()
    press()
    assert.deepEqual(calls, ['menu', 'floating', 'tool'])
    disposeTool()
    assert.equal(escapeLayerCount(), 0)
    assert.equal(listeners.size, 0, '栈空后移除监听')
  } finally {
    globalThis.document = previousDocument
  }

  const overlay = repo('src/client/ui/selection-overlay.js')
  assert.match(overlay, /document\.addEventListener\('keydown', onKey, true\)/, '识别卡 Esc 走 capture 才能抢在坐标系前')
  assert.match(overlay, /\[role="dialog"\]\[aria-modal="true"\]/, '模态打开时识别卡不得抢先关闭')
  assert.match(overlay, /typeof event\.preventDefault === 'function'/, '事件替身也要能跑')
})

test('E6：图表读数有键盘与触摸通道，并有礼貌播报区', async () => {
  const { AnalysisProfileChart } = await import('../src/client/ui/profile-chart.js')
  const points = [
    { distance_m: 0, height_m: 10 },
    { distance_m: 10, height_m: 12 },
    { distance_m: 20, height_m: 11 },
    { distance_m: 30, height_m: 13 },
  ]
  const t = (key) => key
  const calls = []
  const onHover = (index) => calls.push(index)
  const el = AnalysisProfileChart({ points, t, hoverIndex: null, onHover })
  const svg = findOne(el, (node) => node.type === 'svg')
  assert.ok(svg, '图表 SVG 仍在')
  assert.equal(svg.props.tabIndex, 0, '图表是 Tab 停靠点')
  assert.equal(typeof svg.props.onKeyDown, 'function')
  assert.equal(typeof svg.props.onPointerDown, 'function', '触摸点按也要出读数')
  assert.equal(svg.props.role, 'img')

  const key = (name, shiftKey = false) => svg.props.onKeyDown({ key: name, shiftKey, preventDefault() {} })
  key('ArrowRight')
  assert.deepEqual(calls, [0], '无悬停时 ArrowRight 从第一点开始')
  calls.length = 0
  key('End')
  assert.deepEqual(calls, [points.length - 1])
  calls.length = 0
  key('ArrowLeft')
  assert.deepEqual(calls, [0])
  calls.length = 0
  key('Tab')
  assert.deepEqual(calls, [], 'Tab 仍归浏览器')
  key('Escape')
  assert.deepEqual(calls, [null], 'Escape 收起读数')

  calls.length = 0
  svg.props.onPointerDown({ currentTarget: { getBoundingClientRect: () => ({ width: 100, left: 0 }) }, clientX: 0 })
  assert.deepEqual(calls, [0], '触摸/点按换算成最近采样点')

  const live = findOne(el, (node) => node.props?.['aria-live'] === 'polite')
  assert.ok(live, '读数要有 polite 播报区')
  assert.equal(live.props.role, 'status')
  const hovered = AnalysisProfileChart({ points, t, hoverIndex: 1, onHover })
  const hoveredLive = findOne(hovered, (node) => node.props?.['aria-live'] === 'polite')
  assert.ok(String(hoveredLive.children).includes('·'), '悬停时有"距离 · 高程"读数')
  assert.equal(String(live.children), '', '没有悬停时播报区为空')
})

test('B1/B2/E6：无障碍样式补齐焦点环、页签/按钮触达与面板内对话框尺寸', async () => {
  const { A11Y_CSS } = await import('../src/client/ui/a11y-css.js')
  assert.doesNotMatch(A11Y_CSS, /\.mv-sr-only\{/, '复用 css.js 已有的 .mv-sr-only，不重复定义')
  assert.match(A11Y_CSS, /\.mv-menu-panel \[role="menuitem"\]:focus-visible,/, '菜单项焦点环')
  assert.match(A11Y_CSS, /\.mv-dialog\[role="dialog"\]\{max-height:calc\(100vh - 24px\)/)
  assert.match(A11Y_CSS, /\.mv-analysis \.chart:focus-visible\{outline:2px solid var\(--mv-ring\)/)
  assert.match(A11Y_CSS, /\.mv-measure-end\.danger\{order:-1\}/, '清除按钮视觉上排最前')
  assert.match(A11Y_CSS, /\.mv-measure-end\{min-height:var\(--mv-h-touch,44px\)\}/, '按钮达到触摸高度')
  assert.match(A11Y_CSS, /\.mv-profile-bar\{flex-wrap:wrap/, '窄屏换行而不是裁掉按钮')
  assert.match(A11Y_CSS, /\.mv-modal\.mv-chart-modal\{position:fixed/, '图表对话框脱离卡片裁切')
  assert.match(A11Y_CSS, /\.mv-chart-dialog\{[^}]*calc\(100vw - 24px\)/, '尺寸跟视口走')
  assert.match(A11Y_CSS, /:has\(\.mv-chart-modal\)/, '打开时中和掉 backdrop-filter/transform 包含块')

  const bar = repo('src/client/ui/profile-bar.js')
  assert.ok(bar.indexOf("t('profile.viewChart')") < bar.indexOf("t('profile.clear')"), 'DOM 顺序不动，只改视觉顺序')
})
