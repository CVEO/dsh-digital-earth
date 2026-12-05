/**
 * ui/menu-item.js — authored module of the Digital Earth client half.
 *
 * One menu row for every toolbar and row menu: optional leading icon, label,
 * trailing hint (shortcut / count), a displaced check mark for toggle entries
 * and a danger tone for destructive ones. Keeping this in one place is what
 * makes the "数据 / 视图 / 输出" menus and the per-row overflow menu look and
 * behave the same.
 *
 * E4 (v2.2): a `role="menu"` panel must behave like a menu for keyboard users —
 * one tab stop (roving tabindex), ArrowUp/Down to move, Home/End to jump, Esc to
 * close. The helpers at the bottom of this file own that behaviour so the top bar
 * and every row menu share it; the CSS/aria markup above is unchanged.
 *
 * Motion-move target of the v1.x client.js monolith: the artifact is rebuilt with
 * `npm run build-client` and client.js is never edited by hand.
 */
import React from 'react'

/** Shared spacer for item lists that group actions (数据 / 视图 / 输出 menus). */
export const MENU_SEP = { width: 'auto', height: '.5px', margin: '4px 8px' }

const h = React.createElement

function MenuItem({
  onClick,
  children,
  title,
  disabled = false,
  danger = false,
  checked,
  icon = null,
  hint = '',
  role,
  tabIndex,
}) {
  const isCheck = checked !== undefined
  const classes = [
    'mv-menu-item',
    disabled ? 'is-disabled' : '',
    danger ? 'is-danger' : '',
    icon ? 'has-icon' : '',
    isCheck ? 'is-check' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return h(
    'button',
    {
      type: 'button',
      className: classes,
      role: role ?? (isCheck ? 'menuitemcheckbox' : 'menuitem'),
      ...(isCheck ? { 'aria-checked': Boolean(checked) } : {}),
      ...(tabIndex === undefined ? {} : { tabIndex }),
      onClick: disabled ? undefined : onClick,
      title: title ?? (typeof children === 'string' ? children : undefined),
      disabled,
    },
    h('span', { className: 'mv-menu-check', 'aria-hidden': true }, isCheck && checked ? '✓' : ''),
    icon ? h('span', { className: 'mv-menu-icon', 'aria-hidden': true }, icon) : null,
    h('span', { className: 'mv-menu-label' }, children),
    hint ? h('span', { className: 'mv-menu-hint' }, hint) : null,
  )
}

/**
 * Children of a menu panel that are legally focusable menu items.
 * Only `menuitem*` roles count: section headings, separators and the sticky
 * `.mv-menu-pin` wrapper are not arrow-key targets.
 */
export const MENU_ITEM_SELECTOR = '[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]'

export function menuRovingItems(panel) {
  if (!panel || typeof panel.querySelectorAll !== 'function') return []
  return [...panel.querySelectorAll(MENU_ITEM_SELECTOR)].filter(
    (item) => !item.disabled && !(typeof item.closest === 'function' && item.closest('[hidden],[inert],[aria-hidden="true"]')),
  )
}

/**
 * Next focused index for a menu key press. `index` may be -1 (focus on the
 * trigger/panel): ArrowDown then starts at the top, ArrowUp at the bottom.
 * Returns -1 when the key is not a menu navigation key (caller keeps the event).
 */
export function menuRovingTarget(index, count, key) {
  if (count <= 0) return -1
  const current = index < 0 ? -1 : index
  switch (key) {
    case 'ArrowDown':
    case 'Down':
      return current < 0 ? 0 : (current + 1) % count
    case 'ArrowUp':
    case 'Up':
      return current < 0 ? count - 1 : (current - 1 + count) % count
    case 'Home':
    case 'PageUp':
      return 0
    case 'End':
    case 'PageDown':
      return count - 1
    default:
      return -1
  }
}

/** One tab stop per menu: every legal item -1, the first (or `activeIndex`) 0. */
export function installMenuRoving(panel, activeIndex = 0) {
  const items = menuRovingItems(panel)
  if (items.length === 0) return []
  const active = Math.min(Math.max(activeIndex, 0), items.length - 1)
  items.forEach((item, index) => {
    item.tabIndex = index === active ? 0 : -1
  })
  return items
}

export { MenuItem }
