/** Console header, action menus and workspace navigation. ViewerSurface owns menu state. */
import React from 'react'

import { GlyphIcon } from './icons.js'
import { MenuItem, installMenuRoving, menuRovingItems, menuRovingTarget } from './menu-item.js'
import { dataMenuItems } from './data-menu.js'
import { outputMenuItems } from './toolbar-output.js'
import { viewMenuItems } from './toolbar-view.js'
import { ToolbarQuick } from './toolbar-quick.js'

const h = React.createElement

/**
 * The panel CSS caps dropdown height with a viewport guess (min(360px, 55vh)),
 * but the console itself can be much shorter — and an over-tall panel is clipped
 * by .mv-root, not scrolled. On open, measure the room actually left under the
 * panel inside .mv-root and let the list use it, so a tall console shows every
 * row (no scrolling needed) while a short one still scrolls.
 */
export function fitMenuPanel(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return
  // E4: a role="menu" panel is one tab stop; arrow keys (installed below on the
  // panel) move the roving tabindex. Fake/DOM-less nodes have no children, so
  // this is a no-op for callers that only pass a `style` bag.
  if (typeof el.querySelectorAll === 'function') installMenuRoving(el)
  const rect = el.getBoundingClientRect()
  if (!rect.height) return
  const root = typeof el.closest === 'function' ? el.closest('.mv-root') : null
  const bound = root && typeof root.getBoundingClientRect === 'function' ? root.getBoundingClientRect() : null
  const viewport = globalThis.visualViewport
  const limit = Math.min(bound?.height ? bound.bottom : globalThis.innerHeight || 0,
    viewport ? viewport.offsetTop + viewport.height : Infinity)
  if (!limit) return
  if (bound && Number.isFinite(rect.left) && Number.isFinite(bound.left)) {
    const offset = Math.max(0, bound.left + 4 - rect.left) - Math.max(0, rect.right - bound.right + 4)
    if (offset) el.style.translate = offset + 'px 0'
  }
  const below = Math.floor(limit - rect.top - 12)
  const trigger = el.parentElement?.querySelector('[aria-haspopup]')
  const above = trigger ? Math.floor(trigger.getBoundingClientRect().top - Math.max(bound?.top ?? 0, viewport?.offsetTop ?? 0) - 12) : 0
  const flip = below < 180 && above > below
  if (flip) {
    el.style.top = 'auto'
    el.style.bottom = 'calc(100% + 6px)'
  }
  const room = flip ? above : below
  if (room >= 180 || trigger) el.style.maxHeight = Math.min(640, Math.max(1, room)) + 'px'

}

export function TopBar({
  t,
  menuRef,
  openMenu,
  setOpenMenu,
  data,
  view,
  output,
  quick,
  panelLabel = '',
  panelDetail = null,
  onBack = null,
  onClosePanel = null,
  closePanelLabel = '',
  closePanelDanger = false,
  onOpenSettings,
  showAddHint,
  dismissAddHint,
}) {
  const closeMenu = () => setOpenMenu(null)

  /** Roving-tabindex focus move shared by the arrow/Home/End handlers. */
  const focusMenuItem = (panel, index) => {
    const items = menuRovingItems(panel)
    if (items.length === 0) return
    const at = Math.min(Math.max(index, 0), items.length - 1)
    items.forEach((item, position) => { item.tabIndex = position === at ? 0 : -1 })
    items[at].focus?.()
  }
  const menuTriggerOf = (panel) => panel?.parentElement?.querySelector?.('[data-mv-menu]')

  /**
   * E4: ArrowUp/Down wrap, Home/End jump, Esc closes the menu (and only the
   * menu — `preventDefault` makes the shared escape stack skip the press), Tab
   * closes it and parks focus back on the trigger.
   */
  const onMenuKeyDown = (event) => {
    const panel = event.currentTarget
    if (event.key === 'Escape' || event.key === 'Esc' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation?.()
      closeMenu()
      menuTriggerOf(panel)?.focus?.()
      return
    }
    const items = menuRovingItems(panel)
    const active = typeof document !== 'undefined' ? document.activeElement : null
    const next = menuRovingTarget(items.indexOf(active), items.length, event.key)
    if (next < 0) return
    event.preventDefault()
    focusMenuItem(panel, next)
  }

  /** ArrowDown/ArrowUp on a closed trigger opens the menu on the first/last row. */
  const onTriggerKeyDown = (event, id) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Down' && event.key !== 'Up') return
    event.preventDefault()
    if (openMenu !== id) setOpenMenu(id)
    const trigger = event.currentTarget
    const reveal = () => {
      const panel = trigger?.parentElement?.querySelector?.('.mv-menu-panel')
      if (!panel) return
      focusMenuItem(panel, event.key === 'ArrowUp' || event.key === 'Up' ? menuRovingItems(panel).length - 1 : 0)
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal)
    else if (typeof setTimeout === 'function') setTimeout(reveal, 0)
  }

  const menu = (id, label, items, icon) =>
    h(
      'div',
      { key: id, className: `mv-menu mv-data-menu${openMenu === id ? ' open' : ''}` },
      h(
        'button',
        {
          type: 'button',
          className: `mv-btn${openMenu === id ? ' on' : ''}`,
          'data-mv-menu': id,
          'aria-haspopup': 'menu',
          'aria-expanded': openMenu === id,
          'aria-label': label,
          title: label,
          onKeyDown: (event) => onTriggerKeyDown(event, id),
          onClick: () => {
            if (id === 'data') dismissAddHint?.()
            setOpenMenu(openMenu === id ? null : id)
          },
        },
        icon ? h('span', { className: 'mv-btn-icon', 'aria-hidden': true }, icon) : null,
        h('span', { className: 'mv-btn-label' }, `${label} ▾`),
      ),
      id === 'data' && showAddHint && !openMenu
        ? h('aside', { className: 'mv-add-hint mv-glass' }, t('panel.empty.hint'),
            h('button', { type: 'button', className: 'mv-icon-btn', onClick: dismissAddHint, 'aria-label': t('panel.empty.dismiss') }, '×'))
        : null,
      openMenu === id
        ? h('div', { className: 'mv-menu-panel mv-glass', role: 'menu', 'aria-label': label, ref: fitMenuPanel, onKeyDown: onMenuKeyDown }, items)
        : null,
    )

  return h(
    'div',
    { key: 'top', className: `mv-top${openMenu ? ' menu-open' : ''}` },
    panelLabel ? h(
      'div',
      { key: 'head', className: 'mv-top-head' },
      panelDetail && typeof onBack === 'function'
        ? h(
            'button',
            {
              type: 'button',
              className: 'mv-top-back',
              title: t('dock.back'),
              'aria-label': t('dock.back'),
              onClick: onBack,
            },
            '‹',
          )
        : null,
      h('span', { key: 'title', className: 'mv-top-title', title: panelLabel }, panelLabel),
      panelDetail ? h('span', { key: 'detail', className: 'mv-top-detail', title: panelDetail }, `· ${panelDetail}`) : null,
      typeof onClosePanel === 'function'
        ? h(
            'button',
            {
              key: 'close',
              type: 'button',
              className: `mv-top-close${closePanelDanger ? ' danger' : ''}`,
              title: closePanelLabel || t('btn.close'),
              'aria-label': closePanelLabel || t('btn.close'),
              onClick: onClosePanel,
            },
            '✕',
          )
        : null,
    ) : null,
    h(
      'div',
      { ref: menuRef, className: 'mv-actions' },
      menu(
        'data',
        t('btn.add'),
        dataMenuItems({ h, MenuItem, t, closeMenu, ...data }),
        h(GlyphIcon, { name: 'add' }),
      ),
      h('div', { key: 'quick', className: 'mv-quick', role: 'group', 'aria-label': t('panel.title') }, h(ToolbarQuick, { t, ...quick })),
      menu('more', t('menu.more'), [
        // E4: section headings are not menu items — mark them presentational so
        // the role="menu" subtree only contains legal children.
        h('span', { key: 'output-section', className: 'mv-menu-section', role: 'presentation' }, t('btn.output')),
        ...outputMenuItems({ h, MenuItem, t, closeMenu, ...output }),
        h('span', { key: 'view-section', className: 'mv-menu-section', role: 'presentation' }, t('btn.view')),
        ...viewMenuItems({ h, MenuItem, t, closeMenu, ...view }),
        h('span', { key: 'manage-section', className: 'mv-menu-section', role: 'presentation' }, t('menu.manage')),
        data?.agentOverlayCount > 0 && h(MenuItem, { key: 'clearAgent', danger: true, onClick: () => { closeMenu(); data.onClearAgent() } }, t('menu.clearAgent')),
        h('div', { key: 'settings-pin', className: 'mv-menu-pin', role: 'none' },
          h(MenuItem, { key: 'settings', onClick: () => { closeMenu(); onOpenSettings() } }, t('btn.settings'))),
      ], h('span', { 'aria-hidden': true }, '•••')),
    ),
  )
}
