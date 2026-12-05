/**
 * viewer/viewport-keys.js — keyboard reach and hidden-tab pause for the 3D viewport
 * (audit E1 + C8, P0-7).
 *
 * The Cesium container is created by the viewer, so its region semantics and
 * keyboard path (arrows pan, +/- zoom) are attached here instead of through JSX
 * props — the canvas was otherwise mouse-only and invisible to a screen reader.
 * The same hook file pauses the default render loop while the tab is hidden; it is
 * the conservative half of C8 and leaves `requestRenderMode` off.
 */
import React from 'react'
import { cameraKeyAction } from '../scene/motion.js'

export function useViewportKeys({ globeRef, viewerRef, label }) {
  const onKeyDown = React.useCallback((event) => {
    if (event.target !== event.currentTarget) return
    if (cameraKeyAction(viewerRef.current, event.key)) event.preventDefault()
  }, [viewerRef])

  React.useEffect(() => {
    const element = globeRef.current
    if (!element?.addEventListener) return undefined
    element.setAttribute('role', 'region')
    element.setAttribute('tabindex', '0')
    element.setAttribute('aria-label', label)
    element.addEventListener('keydown', onKeyDown)
    return () => element.removeEventListener('keydown', onKeyDown)
  }, [globeRef, label, onKeyDown])
}

/** C8: a hidden tab must not keep rendering the globe. */
export function useVisibilityRenderLoop(viewerRef) {
  React.useEffect(() => {
    const syncRenderLoop = () => {
      const viewer = viewerRef.current
      if (!viewer) return
      viewer.useDefaultRenderLoop = document.visibilityState !== 'hidden'
    }
    document.addEventListener('visibilitychange', syncRenderLoop)
    return () => document.removeEventListener('visibilitychange', syncRenderLoop)
  }, [viewerRef])
}
