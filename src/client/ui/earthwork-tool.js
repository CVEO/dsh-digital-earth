import React from 'react'
import { getSelectionTool, peekSelection, subscribeSelection } from '../scene/selection-tools.js'

const h = React.createElement
const completeRing = selection => selection?.complete && selection.ring?.length >= 3 ? selection.ring : null

export function EarthworkTool({ t, active, getViewer, getCesium, getEarthworkSites, getSceneLayers, getTerrainActive, onActivateSelection, runAnalysis, showToast }) {
  const viewer = getViewer?.()
  const [ring, setRing] = React.useState(() => completeRing(peekSelection(viewer)))
  const [holes, setHoles] = React.useState([])
  const [siteId, setSiteId] = React.useState('')
  const sites = getEarthworkSites?.() ?? []
  const [height, setHeight] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [mode, setMode] = React.useState('')
  const owned = React.useRef(null)

  React.useEffect(() => {
    if (!viewer || !active) return
    setMode('')
    const unsubscribe = subscribeSelection(viewer, ({ type, selection }) => {
      if (type === 'cancel') { setMode(''); return }
      if (type !== 'commit') return
      const boundary = completeRing(selection)
      if (owned.current === 'hole') {
        if (boundary) setHoles(previous => [...previous, boundary])
      } else if (owned.current === 'polygon' || boundary) {
        setRing(boundary)
        setHoles([])
        setSiteId('')
      }
      if (selection?.kind === 'point' && owned.current === 'point') {
        const picked = selection.heightRange?.mean ?? selection.height
        if (Number.isFinite(picked)) setHeight(String(Math.round(picked * 100) / 100))
      }
      owned.current = null
      setMode('')
    })
    return () => {
      unsubscribe()
      if (owned.current) getSelectionTool(viewer)?.cancel()
      owned.current = null
    }
  }, [viewer, active])

  React.useEffect(() => {
    if (!active || !viewer || !ring) return
    const C = getCesium()
    const outlines = [ring, ...holes].map(boundary => {
      const coordinates = [...boundary, boundary[0]].flatMap(p => p.slice(0, 2))
      return viewer.entities.add({ polyline: { positions: C.Cartesian3.fromDegreesArray(coordinates),
        clampToGround: true, width: 2, material: C.Color.fromCssColorString('#ffbf47') } })
    })
    viewer.scene.requestRender?.()
    return () => { for (const entity of outlines) viewer.entities.remove(entity); viewer.scene.requestRender?.() }
  }, [viewer, active, ring, holes])

  function selectSite(id) {
    const geometry = sites.find(site => site.id === id)?.geometry
    const [outer, ...inner] = geometry?.coordinates.map(boundary => boundary.map(([lon, lat]) => [lon, lat])) ?? []
    setSiteId(id)
    setRing(outer ?? null)
    setHoles(inner)
  }

  function pick(kind) {
    const session = getSelectionTool(viewer, { getCesium, getSceneLayers, onActivate: onActivateSelection,
      onCommit: undefined, onCancel: undefined, onClear: undefined, t, showToast })
    if (session?.start(kind === 'hole' ? 'polygon' : kind)) {
      if (kind === 'polygon') { setRing(null); setHoles([]); setSiteId('') }
      owned.current = kind
      setMode(kind)
    }
  }

  const terrain = getTerrainActive?.()
  async function run() {
    setBusy(true)
    try {
      await runAnalysis({ action: 'earthwork', polygon: ring, holes, ...(height.trim() ? { design_height: Number(height) } : {}) })
    } catch (error) {
      const code = error.message?.match(/\[(invalid_polygon|site_too_large|no_height_data|cancelled)\]/)?.[1]
      showToast?.(code ? t(`earthwork.error.${code}`) : error.message)
    }
    finally { setBusy(false) }
  }

  const siteBadgeText = ring
    ? t('spatial.status.siteReady', { n: ring.length }) + (holes.length > 0 ? ` · ${t('spatial.status.holesCount', { n: holes.length })}` : '')
    : t('spatial.status.siteEmpty')

  return h(
    'div',
    { className: 'mv-sp' },
    h('p', { className: 'mv-sp-lead' }, terrain ? t('tools.earthworkHint') : t('earthwork.needTerrain')),
    h(
      'div',
      { className: 'mv-sp-card' },
      h(
        'div',
        { className: 'mv-sp-card-head' },
        h('span', { className: 'mv-sp-card-title' }, t('spatial.section.site')),
        h('span', { className: `mv-sp-status ${ring ? 'is-ready' : ''}` }, siteBadgeText),
      ),
      sites.length > 0
        ? h(
            'label',
            { className: 'mv-sp-field' },
            h('span', null, t('earthwork.site')),
            h(
              'select',
              { value: siteId, disabled: busy || !!mode, onChange: e => selectSite(e.target.value) },
              h('option', { value: '' }, t('earthwork.drawSite')),
              sites.map(site => h('option', { key: site.id, value: site.id }, site.name)),
            ),
          )
        : null,
      h(
        'div',
        { className: ring ? 'mv-sp-actions' : undefined },
        h('button', { type: 'button', className: 'mv-cta', style: ring ? undefined : { width: '100%' }, disabled: busy, onClick: () => pick('polygon') }, ring ? t('earthwork.redraw') : t('selection.polygon')),
        ring ? h('button', { type: 'button', className: 'mv-cta', disabled: busy, onClick: () => pick('hole') }, t('earthwork.addHole')) : null,
      ),
      holes.length > 0
        ? h('button', { type: 'button', className: 'mv-cta', disabled: busy || !!mode, onClick: () => setHoles(previous => previous.slice(0, -1)) }, t('earthwork.undoHole', { n: holes.length }))
        : null,
      (mode === 'polygon' || mode === 'hole')
        ? h('p', { className: 'mv-sp-hint-inline', role: 'status' }, t('earthwork.finish'))
        : null,
    ),
    h(
      'div',
      { className: 'mv-sp-card' },
      h(
        'div',
        { className: 'mv-sp-card-head' },
        h('span', { className: 'mv-sp-card-title' }, t('spatial.section.elevation')),
        h('span', { className: `mv-sp-status ${terrain ? 'is-ready' : 'is-warn'}` }, terrain ? t('spatial.status.terrainReady') : t('spatial.status.terrainEmpty')),
      ),
      h(
        'div',
        { className: 'mv-sp-inline' },
        h(
          'label',
          { className: 'mv-sp-field' },
          h('span', null, t('earthwork.design')),
          h('input', {
            type: 'number',
            step: 'any',
            value: height,
            placeholder: t('earthwork.areaOnly'),
            onChange: e => setHeight(e.target.value),
          }),
        ),
        h('button', { type: 'button', className: 'mv-cta', style: { alignSelf: 'flex-end' }, disabled: busy, onClick: () => pick('point') }, t('earthwork.pickHeight')),
      ),
      mode === 'point' ? h('p', { className: 'mv-sp-hint-inline', role: 'status' }, t('earthwork.pickHint')) : null,
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'mv-cta primary mv-sp-run',
        disabled: busy || !terrain || !ring || !!mode || (height !== '' && !Number.isFinite(Number(height))),
        onClick: run,
      },
      t('tools.runAnalysis'),
    ),
  )
}
