import React from 'react'

/** Keep the bottom edge of overlays above a keyboard which only resizes the visual viewport. */
export function usePanelViewport(ref) {
  React.useEffect(() => {
    const panel = ref.current
    const viewport = globalThis.visualViewport
    if (!panel || !viewport) return
    const fit = () => {
      const { bottom } = panel.getBoundingClientRect()
      panel.style.setProperty('--mv-viewport-inset', Math.max(0, bottom - viewport.offsetTop - viewport.height) + 'px')
    }
    fit()
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null
    observer?.observe(panel)
    return () => {
      observer?.disconnect()
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
    }
  }, [ref])
}
