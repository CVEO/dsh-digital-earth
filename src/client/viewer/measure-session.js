/**
 * viewer/measure-session.js — the measuring tool's session rules (audit A6/A7, P0-7).
 *
 * Moved out of ViewerSurface: committing a finished measurement to the shared
 * overlay list, clearing the draft, and the exact rules for leaving a tool. These
 * are pure functions over injected refs/callbacks so the surface keeps only thin
 * wrappers and the rules stay testable without a React tree.
 */
import { commitMeasurementToOverlay, drawMeasurePreview, isMeasureComplete } from '../scene/measure-render.js'

/**
 * Persist the manual measurement that is currently on screen into the shared
 * overlay list (origin 'user') so it survives leaving the tool and shows up under
 * 场景 → 量测. The entities are moved, not redrawn.
 */
export function commitMeasurement(deps) {
  const { cesiumRef, viewerRef, measureRef, agentOverlayRef, setMeasureInfo, syncAgentOverlayCount, markSceneDirty } = deps
  const Cesium = cesiumRef.current
  const viewer = viewerRef.current
  if (!Cesium || !viewer) return false
  const command = commitMeasurementToOverlay({ Cesium, state: measureRef.current, overlay: agentOverlayRef.current })
  if (!command) return false
  setMeasureInfo(null)
  syncAgentOverlayCount()
  markSceneDirty()
  viewer.scene?.requestRender?.()
  return true
}

export function clearMeasure(deps, { keepProfile = false } = {}) {
  const { measurePreviewRef, profileToolRef, viewerRef, measureRef, setMeasureInfo } = deps
  measurePreviewRef.current?.clear()
  if (!keepProfile) profileToolRef.current?.clear()
  const viewer = viewerRef.current
  const state = measureRef.current
  if (viewer) {
    for (const entity of state.entities) viewer.entities.remove(entity)
  }
  state.entities = []
  state.points = []
  setMeasureInfo(null)
  viewer?.scene?.requestRender?.()
}

/** Clear measurement overlays while preserving independent analysis results. */
export function clearAllMeasurements(deps) {
  const { clearMeasure: clearDraft, agentOverlayRef, clearAgentOverlays, toolRef, setTool, viewerRef } = deps
  clearDraft({ keepProfile: true })
  if (agentOverlayRef.current.measure.length > 0) clearAgentOverlays('measure')
  if (['distance', 'area', 'height'].includes(toolRef.current)) {
    toolRef.current = 'identify'
    setTool('identify')
  }
  viewerRef.current?.scene?.requestRender?.()
}

export function redrawMeasure(deps, mode) {
  const { cesiumRef, viewerRef, measureRef, t, vectorRef, setMeasureInfo, toolRef, measurePreviewRef } = deps
  const Cesium = cesiumRef.current
  const viewer = viewerRef.current
  if (!Cesium || !viewer) return
  drawMeasurePreview({
    Cesium,
    viewer,
    state: measureRef.current,
    mode,
    t,
    vector: vectorRef.current,
    onInfo: setMeasureInfo,
  })
  if (toolRef.current === mode) measurePreviewRef.current?.sync(mode)
}

/** A7/A6: switch the armed tool (and the measuring basis) without losing drafts. */
export function applyToolMode(deps, next, basis) {
  const {
    toolRef, measureRef, setMeasureBasis, redrawMeasure: redraw, viewerRef, cancelSelection,
    commitMeasurement: commit, profileToolRef, measurePreviewRef, vectorRef, setTool, clearMeasure: clearDraft, setOpenMenu,
  } = deps
  if (basis && next === toolRef.current) {
    measureRef.current.basis = basis
    setMeasureBasis(basis)
    if (measureRef.current.points.length) redraw(next)
    viewerRef.current?.scene?.requestRender?.()
    return
  }
  cancelSelection(viewerRef.current)
  // A6: leaving a tool must not force a half-finished draft into the overlay list —
  // only a geometrically complete measurement is promoted here, and the clear below
  // drops the rest. `mode === null` is the explicit "完成".
  if (isMeasureComplete(measureRef.current)) commit()
  // Identify is the DEFAULT pointer behaviour (click an object → its card), so
  // leaving any other tool falls back to it instead of a dead canvas.
  measureRef.current.basis = basis
  setMeasureBasis(basis ?? null)
  toolRef.current = next
  setTool(next)
  if (next !== 'profile') profileToolRef.current?.clear()
  if (next !== 'distance' && next !== 'area' && next !== 'height') measurePreviewRef.current?.clear()
  vectorRef.current?.clearSelection()
  if (next !== 'identify' || !isMeasureComplete(measureRef.current)) clearDraft({ keepProfile: next === 'profile' })
  setOpenMenu(null)
}
