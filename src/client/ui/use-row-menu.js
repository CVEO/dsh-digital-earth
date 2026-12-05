/**
 * ui/use-row-menu.js — open/close state for the scene card's row ⋯ menus.
 *
 * D7 (v1.8): this release only guarantees Esc + focus management for row menus.
 * Closing on a pointerdown outside the list is the missing half: without it a
 * menu stays open until another row is clicked. The hook owns that listener and
 * the panel owns the rows, so both tabs share one implementation.
 *
 * A4 (v2.2): Escape no longer has its own listener here — the shared escape
 * stack owns it (menu tier), so one press cannot close the row menu *and* the
 * tool behind it.
 */
import React from 'react'
import { ESCAPE_PRIORITIES, useEscapeLayer } from './escape-stack.js'

export function useRowMenu() {
  const [openId, setOpenId] = React.useState(null)
  const ref = React.useRef(null)

  // Esc closes the open row menu; `false` when nothing is open so the press
  // continues down the stack instead of being swallowed.
  useEscapeLayer(
    () => {
      setOpenId(null)
      return true
    },
    openId !== null,
    ESCAPE_PRIORITIES.menu,
  )

  React.useEffect(() => {
    if (openId === null || typeof document === 'undefined') return undefined
    const close = (event) => {
      if (!ref.current?.contains(event.target)) setOpenId(null)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener?.('pointerdown', close, true)
  }, [openId])

  return { openId, setOpenId, ref }
}
