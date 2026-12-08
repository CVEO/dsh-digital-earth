import React from 'react'
import { clearViewerSelection, peekSelection, subscribeSelection } from '../scene/selection-tools.js'
import { formatArea } from '../format.js'

export function selectionLabel(selection, t) {
  if (selection.kind === 'point') {
    return [selection.lon, selection.lat].every(Number.isFinite)
      ? `${selection.lon.toFixed(5)}°, ${selection.lat.toFixed(5)}°` : t('selection.point')
  }
  if (selection.kind === 'objects') return t('selection.objectsSelected') + ' ' + selection.rows.length
  return Number.isFinite(selection.area_m2) ? formatArea(selection.area_m2) : t('tools.select')
}

export function SelectionActions({ viewer, t, onAdd, onDetails }) {
  const [selection, setSelection] = React.useState(null)
  React.useEffect(() => {
    setSelection(peekSelection(viewer))
    if (!viewer) return
    const off = subscribeSelection(viewer, event => setSelection(event.type === 'commit' ? event.selection : null))
    // The captured image stays available in the inspector after the camera moves.
    const stop = viewer.camera?.moveStart?.addEventListener?.(() => setSelection(null))
    return () => { off(); stop?.() }
  }, [viewer])
  const ring = selection?.frame?.ring
  if (!ring?.length) return null
  const left = Math.min(...ring.map(point => point[0])) * 100
  const top = Math.max(...ring.map(point => point[1])) * 100
  const label = selectionLabel(selection, t)
  return React.createElement('div', { className: 'mv-selection-strip', role: 'group', 'aria-label': t('tools.select'),
    style: { left: `clamp(6px, ${left}%, max(6px, 100% - 275px))`, top: `clamp(6px, calc(${top}% + 6px), 100% - 44px)` } },
    React.createElement('span', null, label),
    React.createElement('button', { type: 'button', className: 'mv-cta primary', onClick: () => onAdd(selection) }, t('draft.add')),
    React.createElement('button', { type: 'button', className: 'mv-cta', onClick: onDetails }, t('draft.details')),
    React.createElement('button', {
      type: 'button',
      className: 'mv-icon-btn',
      title: t('selection.clear'),
      'aria-label': t('selection.clear'),
      onClick: () => { clearViewerSelection(viewer); setSelection(null) },
    }, '✕'))
}
