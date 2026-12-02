/**
 * 顶栏「更多」菜单的高度自适应与「设置」常驻行。
 *
 * 背景：这个下拉菜单现在有 13 行（输出 5 + 视图 6 + 管理 2）≈540px，而 CSS 只给
 * min(360px,55vh) 的上限并让它滚动，于是最后一行「设置」默认在视野之外——用户
 * 需要先在菜单里下滑才能找到设置入口。两条契约：
 *   1. 菜单打开时按 .mv-root 的实际剩余空间放宽 max-height（高控制台一屏放下全部）；
 *   2. 空间确实不够时仍可滚动，但「设置」作为 sticky 尾行始终贴在菜单底部。
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

import { readRepoFile } from './helpers/source.mjs'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const { fitMenuPanel } = await import('../src/client/ui/topbar.js')

/** 假的菜单面板：只需要 getBoundingClientRect / closest('.mv-root') / style。 */
function panel({ top = 60, height = 300, rootBottom = 900, rootHeight = 900, withRoot = true } = {}) {
  return {
    style: {},
    getBoundingClientRect: () => ({ top, height }),
    closest: (selector) =>
      withRoot && selector === '.mv-root'
        ? { getBoundingClientRect: () => ({ top: 0, bottom: rootBottom, height: rootHeight }) }
        : null,
  }
}

test('菜单高度按 .mv-root 的剩余空间放宽，而不是写死的 360px', () => {
  const el = panel({ top: 60, rootBottom: 900 })
  fitMenuPanel(el)
  // 900 - 60 - 12 = 828，但菜单再高也不该超过 640px。
  assert.equal(el.style.maxHeight, '640px')
})

test('短控制台里只放到实际能放下的高度，剩下的交给滚动', () => {
  const el = panel({ top: 60, rootBottom: 400, rootHeight: 400 })
  fitMenuPanel(el)
  assert.equal(el.style.maxHeight, '328px')
})

test('剩余空间太小时不改写高度（保持 CSS 兜底，避免压成一条缝）', () => {
  const el = panel({ top: 60, rootBottom: 200, rootHeight: 200 })
  fitMenuPanel(el)
  assert.equal(el.style.maxHeight, undefined)
})

test('取不到布局（未渲染 / 测试环境）时静默退出', () => {
  assert.doesNotThrow(() => fitMenuPanel(null))
  assert.doesNotThrow(() => fitMenuPanel(undefined))
  const zero = panel({ height: 0 })
  fitMenuPanel(zero)
  assert.equal(zero.style.maxHeight, undefined)
  const noRoot = panel({ withRoot: false })
  fitMenuPanel(noRoot)
  assert.equal(noRoot.style.maxHeight, undefined)
})

test('菜单面板挂了 ref，且「设置」是 sticky 尾行', () => {
  const topbar = readRepoFile('src/client/ui/topbar.js')
  assert.match(topbar, /role: 'menu', 'aria-label': label, ref: fitMenuPanel/)
  assert.ok(topbar.includes("className: 'mv-menu-pin'"), '设置应包在常驻行里')
  assert.ok(topbar.includes("key: 'settings'"), '设置仍走同一个菜单项 key')

  const css = readRepoFile('src/client/ui/css.js')
  assert.match(css, /\.mv-menu-panel>\.mv-menu-pin\{[^}]*position:sticky[^}]*bottom:0/)
  assert.match(css, /\.mv-menu-panel>\.mv-menu-pin>[^{]*\{[^}]*flex:1 1 auto/)
})
