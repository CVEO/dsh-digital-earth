import React from 'react'
import { getSelectionTool, peekSelection, selectionRegion, subscribeSelection } from '../scene/selection-tools.js'
import { destinationPoint } from '../scene/screen-geodesy.js'

const h = React.createElement

export function SpatialTool({ operation, t, getViewer, getCesium, getLayers, getTerrainActive, getSceneLayers, onActivateSelection, runAnalysis, showToast, active }) {
  const viewer = getViewer?.()
  const [selection, setSelection] = React.useState(() => peekSelection(viewer))
  const [height, setHeight] = React.useState('')
  const [bearing, setBearing] = React.useState(() => String(Math.round((viewer?.camera?.heading ?? 0) * 180 / Math.PI + 360) % 360))
  const [distance, setDistance] = React.useState('300')
  const [source, setSource] = React.useState(() => getTerrainActive?.() ? 'terrain' : 'tiles')
  const [target, setTarget] = React.useState('')
  const [keep, setKeep] = React.useState('below')
  const [busy, setBusy] = React.useState(false)
  const ownsPick = React.useRef(false)
  React.useEffect(() => {
    if (!active || !viewer) return
    setSelection(peekSelection(viewer))
    const unsubscribe = subscribeSelection(viewer, ({ selection: value }) => setSelection(value))
    return () => {
      unsubscribe()
      if (ownsPick.current) getSelectionTool(viewer)?.cancel()
      ownsPick.current = false
    }
  }, [viewer, active])
  const meshes = (getLayers?.() ?? []).filter(layer => layer.visible !== false && layer.kind !== '3dgs')
  const layer = meshes.find(item => item.id === target) ?? meshes[0]
  const region = selection?.complete !== false ? selectionRegion(selection) : null
  const observer = selection?.kind === 'point' ? [selection.lon, selection.lat] : null
  const defaultHeight = operation === 'flood' ? selection?.heightRange?.min : undefined
  const level = height === '' ? defaultHeight : Number(height)
  const to = observer && bearing.trim() && Number.isFinite(Number(bearing)) && Number(distance) > 0
    ? destinationPoint(observer, Number(distance), Number(bearing)) : null
  const ready = operation === 'flood' ? region && Number.isFinite(level)
    : operation === 'clip' ? layer && Number.isFinite(level) : to
  const run = async () => {
    if (!ready || busy) return
    setBusy(true)
    try {
      const args = operation === 'flood' ? { region, water_height: level, source: source === 'tiles' ? 'surface' : source }
        : operation === 'clip' ? { height: level, keep, layer: layer.id } : { from: observer, to, source }
      await runAnalysis({ action: operation, ...args })
    } catch (error) { showToast?.(error.message ?? String(error)) }
    finally { setBusy(false) }
  }
  const number = (label, value, setter, placeholder) => h('label', { className: 'mv-profile-opt' }, t(label),
    h('input', { type: 'number', step: 'any', value, placeholder, onChange: e => setter(e.target.value) }))
  const choose = (label, value, setter, options) => h('label', { className: 'mv-profile-opt' }, t(label),
    h('select', { value, onChange: e => setter(e.target.value) }, options.map(([id, text]) => h('option', { key: id, value: id }, text))))
  const pick = () => {
    if (!viewer) return
    const tool = getSelectionTool(viewer, { getCesium, getSceneLayers, onActivate: onActivateSelection, onCommit: undefined, onCancel: undefined, onClear: undefined, t, showToast })
    ownsPick.current = tool.start(operation === 'skyline' ? 'point' : 'rect')
  }
  return h('div', { className: 'mv-profile-opts' },
    h('p', { className: 'mv-none' }, t(`tools.${operation}Hint`)),
    operation !== 'clip' && h('button', { className: 'mv-cta', type: 'button', onClick: pick }, t(operation === 'skyline' ? 'selection.point' : 'selection.rect')),
    operation === 'clip' ? choose('tools.targetMesh', layer?.id ?? '', setTarget, meshes.map(item => [item.id, item.name]))
      : choose('profile.sourceLabel', source, setSource, [['terrain', t('profile.sourceTerrain')], ['tiles', t('profile.sourceTiles')]]),
    operation !== 'skyline' && number('tools.heightInput', height, setHeight, Number.isFinite(defaultHeight) ? String(defaultHeight) : ''),
    operation === 'clip' && choose('analysis.clipKeep', keep, setKeep, [['below', t('analysis.clipKeepBelow')], ['above', t('analysis.clipKeepAbove')]]),
    operation === 'skyline' && number('tools.bearing', bearing, setBearing),
    operation === 'skyline' && number('tools.range', distance, setDistance),
    h('button', { type: 'button', className: 'mv-cta primary', disabled: !ready || busy, onClick: run }, t('tools.runAnalysis')))
}
