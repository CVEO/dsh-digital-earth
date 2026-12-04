import React from 'react'
import { heightSourceArgs, heightSourceOptions } from '../analysis/source-policy.js'
import { getSelectionTool, peekSelection, selectionRegion, subscribeSelection } from '../scene/selection-tools.js'
import { destinationPoint } from '../scene/screen-geodesy.js'

const h = React.createElement

function regionSummary(region) {
  if (!region) return ''
  const f = (n) => Number(n).toFixed(4)
  return `${f(region.west)}, ${f(region.south)} → ${f(region.east)}, ${f(region.north)}`
}

export function SpatialTool({ operation, t, getViewer, getCesium, getLayers, getTerrainActive, getSceneLayers, onActivateSelection, runAnalysis, showToast, active }) {
  const viewer = getViewer?.()
  const [selection, setSelection] = React.useState(() => peekSelection(viewer))
  const [height, setHeight] = React.useState('')
  const [bearing, setBearing] = React.useState(() => String(Math.round((viewer?.camera?.heading ?? 0) * 180 / Math.PI + 360) % 360))
  const [distance, setDistance] = React.useState('300')
  const sources = heightSourceOptions(getLayers?.() ?? [], t)
  const [chosen, setSource] = React.useState(() => getTerrainActive?.() ? 'terrain' : '')
  const source = sources.find(([id, , disabled]) => !disabled && id === chosen)?.[0] ?? sources[0][0]
  const sampling = heightSourceArgs(source)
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
      const args = operation === 'flood' ? { region, water_height: level, ...sampling, source: sampling.layer ? 'surface' : 'terrain' }
        : operation === 'clip' ? { height: level, keep, layer: layer.id } : { from: observer, to, ...sampling }
      await runAnalysis({ action: operation, ...args })
    } catch (error) { showToast?.(error.message ?? String(error)) }
    finally { setBusy(false) }
  }

  const numberField = (label, value, setter, placeholder) => h(
    'label',
    { className: 'mv-sp-field' },
    h('span', null, t(label)),
    h('input', { type: 'number', step: 'any', value, placeholder, onChange: e => setter(e.target.value) }),
  )

  const selectField = (label, value, setter, options) => h(
    'label',
    { className: 'mv-sp-field' },
    h('span', null, t(label)),
    h('select', { value, onChange: e => setter(e.target.value) }, options.map(([id, text, disabled]) => h('option', { key: id, value: id, disabled }, text))),
  )

  const pick = () => {
    if (!viewer) return
    const tool = getSelectionTool(viewer, { getCesium, getSceneLayers, onActivate: onActivateSelection, onCommit: undefined, onCancel: undefined, onClear: undefined, t, showToast })
    ownsPick.current = tool.start(operation === 'skyline' ? 'point' : 'rect')
  }

  const targetBadge = operation === 'skyline'
    ? (observer ? t('spatial.status.pointReady') : t('spatial.status.pointEmpty'))
    : (region ? t('spatial.status.rectReady') : t('spatial.status.rectEmpty'))
  const targetReady = operation === 'skyline' ? Boolean(observer) : Boolean(region)
  const targetBtnText = operation === 'skyline' ? t('selection.point') : t('selection.rect')

  const targetSection = operation === 'clip'
    ? h(
        'div',
        { className: 'mv-sp-card' },
        h(
          'div',
          { className: 'mv-sp-card-head' },
          h('span', { className: 'mv-sp-card-title' }, t('spatial.section.mesh')),
          h('span', { className: `mv-sp-status ${layer ? 'is-ready' : 'is-warn'}` }, layer ? t('spatial.status.meshReady') : t('spatial.status.meshEmpty')),
        ),
        selectField('tools.targetMesh', layer?.id ?? '', setTarget, meshes.map(item => [item.id, item.name])),
      )
    : h(
        'div',
        { className: 'mv-sp-card' },
        h(
          'div',
          { className: 'mv-sp-card-head' },
          h('span', { className: 'mv-sp-card-title' }, t('spatial.section.target')),
          h('span', { className: `mv-sp-status ${targetReady ? 'is-ready' : ''}` }, targetBadge),
        ),
        operation === 'skyline' && observer
          ? h('p', { className: 'mv-sp-meta' }, `${observer[0].toFixed(5)}, ${observer[1].toFixed(5)}`)
          : operation === 'flood' && region
            ? h('p', { className: 'mv-sp-meta' }, regionSummary(region))
            : null,
        h('button', { className: 'mv-cta', type: 'button', onClick: pick }, targetBtnText),
      )

  const paramsSection = h(
    'div',
    { className: 'mv-sp-card' },
    h('div', { className: 'mv-sp-card-head' }, h('span', { className: 'mv-sp-card-title' }, t('spatial.section.params'))),
    operation === 'flood'
      ? h(
          'div',
          { className: 'mv-sp-grid' },
          selectField('profile.sourceLabel', source, setSource, sources),
          numberField('tools.heightInput', height, setHeight, Number.isFinite(defaultHeight) ? String(defaultHeight) : ''),
        )
      : operation === 'clip'
        ? h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'mv-sp-field' },
              h('span', null, t('analysis.clipKeep')),
              h(
                'div',
                { className: 'mv-sp-seg', role: 'group', 'aria-label': t('analysis.clipKeep') },
                [['below', t('analysis.clipKeepBelow')], ['above', t('analysis.clipKeepAbove')]].map(([id, text]) =>
                  h('button', {
                    key: id,
                    type: 'button',
                    className: `mv-sp-seg-btn${keep === id ? ' on' : ''}`,
                    'aria-pressed': keep === id,
                    onClick: () => setKeep(id),
                  }, text),
                ),
              ),
            ),
            numberField('tools.heightInput', height, setHeight, ''),
          )
        : h(
            React.Fragment,
            null,
            selectField('profile.sourceLabel', source, setSource, sources),
            h(
              'div',
              { className: 'mv-sp-grid' },
              numberField('tools.bearing', bearing, setBearing),
              numberField('tools.range', distance, setDistance),
            ),
          ),
  )

  return h(
    'div',
    { className: 'mv-sp' },
    h('p', { className: 'mv-sp-lead' }, t(`tools.${operation}Hint`)),
    targetSection,
    paramsSection,
    h('button', { type: 'button', className: 'mv-cta primary mv-sp-run', disabled: !ready || busy, onClick: run }, t('tools.runAnalysis')),
  )
}
