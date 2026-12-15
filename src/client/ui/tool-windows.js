/**
 * ui/tool-windows.js — the bodies of the tool windows opened from the index.
 *
 * Each body is a small dedicated component so a tool can grow (or be replaced)
 * without touching the index or ViewerSurface. All actions stay callbacks owned by
 * ViewerSurface; these components only lay controls out.
 */
import React from 'react'
import { heightSourceArgs, heightSourceOptions } from '../analysis/source-policy.js'

import { EarthworkTool } from './earthwork-tool.js'
import { SpatialTool } from './spatial-tool.js'
import { SunTimeline } from './sun-timeline.js'
import { ToolsBookmarks } from './tools-bookmarks.js'
import { SelectionTool } from './selection-tool.js'
import { toolEntry } from './tool-catalog.js'
import { ComparePanel } from './compare-panel.js'
import { ANNOTATION_STYLES } from '../scene/annotation-model.js'
import { VECTOR_COLORS } from '../scene/vector-style.js'

const h = React.createElement

/**
 * Identify (read one object under the pointer) is the default canvas behaviour, so
 * it is not a measure mode here; the measure window only draws geometry.
 */
export const MEASURE_TOOLS = [
  ['distance', 'tool.distance'],
  ['area', 'tool.area'],
  ['height', 'tool.height'],
]

export function MeasureBody({ t, tool, onStartTool, onClearMeasure, measureBasis }) {
  const [bases, setBases] = React.useState({ distance: 'geodesic', area: 'horizontal' })
  const options = tool === 'distance' ? ['geodesic', 'spatial'] : tool === 'area' ? ['horizontal', 'face', 'ellipsoid'] : []
  const changeBasis = (basis) => {
    setBases(current => ({ ...current, [tool]: basis }))
    onStartTool(tool, basis)
  }
  return h(
    React.Fragment,
    null,
    h(
      'div',
      { className: 'mv-tool-grid' },
      ...MEASURE_TOOLS.map(([mode, labelKey]) =>
        h(
          'button',
          {
            key: mode,
            type: 'button',
            className: `mv-cta${tool === mode ? ' primary' : ''}`,
            'aria-pressed': tool === mode,
            onClick: () => onStartTool(tool === mode ? null : mode, bases[mode]),
          },
          t(labelKey),
        ),
      ),
    ),
    options.length ? h('label', { className: 'mv-field' }, t('measure.basis'),
      h('select', { value: measureBasis ?? bases[tool], onChange: e => changeBasis(e.target.value) },
        ...options.map(basis => h('option', { value: basis, key: basis }, t(`measure.${basis}`))))) : null,
    h('button', { type: 'button', className: 'mv-cta', onClick: onClearMeasure }, t('tool.clear')),
    h('p', { className: 'mv-none' }, t('tools.measureHint')),
  )
}

export function SelectBody({
  t,
  getCesium,
  getViewer,
  showToast,
  runAnalysis,
  getTerrainActive,
  getOverlayRows,
  onRemoveOverlayRows,
  onActivateSelection,
  onAskSelection, getSceneLayers,
  surfaceId, sessionId, openTool,
}) {
  return h(
    React.Fragment,
    null,
    h(SelectionTool, { t, getCesium, getViewer, showToast, runAnalysis, getTerrainActive, getOverlayRows, onRemoveOverlayRows, onActivateSelection, onAskSelection, getSceneLayers, surfaceId, sessionId, openTool }),
    // Ask Agent lives in the top toolbar only: one entry point for "hand the view
    // to the conversation", instead of a second one hiding inside the toolbox.
    h('p', { className: 'mv-none' }, t('tools.selectHint')),
  )
}

export function ProfileBody({ t, analysis, onStartProfile, onClearAnalysis, getTerrainActive, getLayers, openRequest, runAnalysis, showToast }) {
  const sources = heightSourceOptions(getLayers?.() ?? [], t)
  const [target, setSource] = React.useState('')
  const source = sources.find(([id, , disabled]) => !disabled && id === target)?.[0] ?? sources[0][0]
  const sampling = heightSourceArgs(source)
  const [samples, setSamples] = React.useState('auto')
  return h(
    'div',
    { className: 'mv-sp' },
    h('p', { className: 'mv-sp-lead' }, t('profile.subtitle')),
    h(
      'div',
      { className: 'mv-sp-card' },
      h('div', { className: 'mv-sp-card-head' }, h('span', { className: 'mv-sp-card-title' }, t('spatial.section.params'))),
      h(
        'div',
        { className: 'mv-sp-grid' },
        h(
          'label',
          { className: 'mv-sp-field' },
          h('span', null, t('profile.sourceLabel')),
          h(
            'select',
            {
              value: source,
              'aria-label': t('profile.sourceLabel'),
              onChange: (event) => setSource(event.target.value),
            },
            sources.map(([id, label, disabled]) => h('option', { key: id, value: id, disabled }, label)),
          ),
        ),
        h(
          'label',
          { className: 'mv-sp-field' },
          h('span', null, t('profile.samplesLabel')),
          h(
            'select',
            {
              value: String(samples),
              'aria-label': t('profile.samplesLabel'),
              onChange: (event) => {
                const value = event.target.value
                setSamples(value === 'auto' ? 'auto' : Number(value) || 'auto')
              },
            },
            h('option', { value: 'auto' }, t('profile.samplesAuto')),
            h('option', { value: '64' }, t('profile.samplesOption', { n: 64 })),
            h('option', { value: '128' }, t('profile.samplesOption', { n: 128 })),
            h('option', { value: '256' }, t('profile.samplesOption', { n: 256 })),
            h('option', { value: '512' }, t('profile.samplesOption', { n: 512 })),
          ),
        ),
      ),
    ),
    h('button', { type: 'button', className: 'mv-cta primary mv-sp-run', onClick: () => onStartProfile({ ...sampling, samples: samples === 'auto' ? undefined : samples }) }, t('profile.draw')),
    Array.isArray(openRequest?.path) && h('button', { type: 'button', className: 'mv-cta mv-sp-run', onClick: async () => {
      const path = openRequest.path
      try { await runAnalysis({ action: 'profile', from: path[0], to: path[path.length - 1], path, ...sampling,
        ...(samples === 'auto' ? {} : { samples }) }) }
      catch (error) { showToast?.(error.message ?? String(error)) }
    } }, t('profile.useLine')),
    analysis?.operation === 'profile'
      ? h(
          'div',
          { className: 'mv-sp-active-row' },
          h(
            'span',
            { className: 'name' },
            `${
              typeof analysis.operation === 'string' && analysis.operation !== ''
                ? t(`analysis.title.${analysis.operation}`)
                : t('layers.analysis')
            }${typeof analysis.layerName === 'string' && analysis.layerName !== '' ? ` · ${analysis.layerName}` : ''}`,
          ),
          h('button', { type: 'button', className: 'mv-icon-btn', title: t('layers.analysisClear'), 'aria-label': t('layers.analysisClear'), onClick: onClearAnalysis }, '✕'),
        )
      : null,
  )
}

export function SunBody({ t, analysis, onClearAnalysis, getCesium, getViewer, getLayers, active }) {
  const beforeEnable = () => {
    if (analysis?.operation === 'sunlight') onClearAnalysis()
  }
  return h(SunTimeline, { t, getCesium, getViewer, getLayers, onBeforeEnable: beforeEnable, active })
}

export function EffectsBody({ t, shaderActive, onOpenShader, onResetAllShaders }) {
  const list = Array.isArray(shaderActive) ? shaderActive : []
  const formatEffect = (entry) => {
    const raw = entry?.preset ?? entry?.presets
    if (!raw) return ''
    const items = Array.isArray(raw) ? raw : [raw]
    return items
      .map((item) => {
        const key = `shader.preset.${item}`
        const translated = t(key)
        return translated && translated !== key ? translated : String(item)
      })
      .join(' + ')
  }
  return h(
    React.Fragment,
    null,
    list.length > 0 && typeof onResetAllShaders === 'function'
      ? h(
          'div',
          { className: 'mv-tool-grid' },
          h('button', { type: 'button', className: 'mv-cta primary', onClick: onOpenShader }, t('btn.shaderShow')),
          h('button', { type: 'button', className: 'mv-cta', onClick: onResetAllShaders }, t('shader.resetAll')),
        )
      : h('button', { type: 'button', className: 'mv-cta primary', onClick: onOpenShader }, t('btn.shaderShow')),
    list.length > 0
      ? h(
          'div',
          { className: 'mv-tool-effects-list' },
          ...list.slice(0, 6).map((entry) =>
            h(
              'div',
              { key: entry.layerId ?? entry.layer, className: 'mv-layer has-shader' },
              h('span', { className: 'name', title: entry.layer }, entry.layer),
              h('span', { className: 'mv-tools-active-pill' }, formatEffect(entry)),
            ),
          ),
        )
      : null,
    h('p', { className: 'mv-none' }, list.length > 0 ? t('tools.effectsActive', { n: list.length }) : t('tools.effectsEmpty')),
  )
}

export function ViewBody({ t, getCurrentView, getViewer, onFlyView, onStartTour, showToast }) {
  return h(ToolsBookmarks, { t, getCurrentView, getViewer, onFlyView, onStartTour, showToast })
}

export function AnnotationBody({ t, onStartAnnotation }) {
  const [style, setStyle] = React.useState('accent')
  return h(
    React.Fragment,
    null,
    h(
      'div',
      { className: 'mv-tool-grid' },
      ...['point', 'line', 'area', 'note'].map((kind) =>
        h(
          'button',
          {
            key: kind,
            type: 'button',
            className: 'mv-cta',
            onClick: () => (typeof onStartAnnotation === 'function' ? onStartAnnotation(kind, style) : null),
          },
          t(`annotation.draw${kind[0].toUpperCase()}${kind.slice(1)}`),
        ),
      ),
    ),
    h(
      'div',
      { className: 'mv-anno-palette', role: 'radiogroup', 'aria-label': t('annotation.styleLabel') },
      h('span', { className: 'mv-anno-palette-label' }, t('annotation.styleLabel')),
      h(
        'div',
        { className: 'mv-swatch-row' },
        ...ANNOTATION_STYLES.map((preset) =>
          h('button', {
            key: preset,
            type: 'button',
            className: `mv-swatch${style === preset ? ' on' : ''}`,
            style: { '--mv-swatch': VECTOR_COLORS[preset] },
            title: t(`annotation.style.${preset}`),
            'aria-label': t(`annotation.style.${preset}`),
            'aria-checked': style === preset,
            role: 'radio',
            onClick: () => setStyle(preset),
          }),
        ),
      ),
    ),
    h('p', { className: 'mv-none' }, t('annotation.drawHint')),
  )
}

/** Route one open window id to its body; unknown ids render nothing. */
export function ToolBody({ entryId, ...rest }) {
  if (entryId === 'measure') return h(MeasureBody, rest)
  if (entryId === 'select') return h(SelectBody, rest)
  if (entryId === 'annotation') return h(AnnotationBody, rest)
  if (entryId === 'profile') return h(ProfileBody, rest)
  if (entryId === 'sunlight') return h(SunBody, rest)
  if (['clip', 'skyline', 'flood'].includes(entryId)) return h(SpatialTool, { key: entryId, operation: entryId, ...rest })
  if (entryId === 'earthwork') return h(EarthworkTool, rest)
  if (entryId === 'compare') return h(ComparePanel, rest)
  if (entryId === 'effects') return h(EffectsBody, rest)
  if (entryId === 'view') return h(ViewBody, rest)
  const component = toolEntry(entryId)?.component
  if (!component) return null
  const { surfaceId, sessionId, docked, t, active, openRequest, showToast } = rest
  return h(component, { surfaceId, sessionId, docked, t, active, openRequest, showToast })
}
