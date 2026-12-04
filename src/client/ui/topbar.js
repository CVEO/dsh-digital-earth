/** Console header, action menus and workspace navigation. ViewerSurface owns menu state. */
import React from 'react'

import { GlyphIcon } from './icons.js'
import { MenuItem } from './menu-item.js'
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
        ? h('div', { className: 'mv-menu-panel mv-glass', role: 'menu', 'aria-label': label, ref: fitMenuPanel }, items)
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
        h('span', { key: 'output-section', className: 'mv-menu-section' }, t('btn.output')),
        ...outputMenuItems({ h, MenuItem, t, closeMenu, ...output }),
        h('span', { key: 'view-section', className: 'mv-menu-section' }, t('btn.view')),
        ...viewMenuItems({ h, MenuItem, t, closeMenu, ...view }),
        h('span', { key: 'manage-section', className: 'mv-menu-section' }, t('menu.manage')),
        data?.agentOverlayCount > 0 && h(MenuItem, { key: 'clearAgent', danger: true, onClick: () => { closeMenu(); data.onClearAgent() } }, t('menu.clearAgent')),
        h('div', { key: 'settings-pin', className: 'mv-menu-pin', role: 'none' },
          h(MenuItem, { key: 'settings', onClick: () => { closeMenu(); onOpenSettings() } }, t('btn.settings'))),
      ], h('span', { 'aria-hidden': true }, '•••')),
    ),
  )
}
