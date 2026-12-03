/**
 * ui/selection-overlay.js — the "指认" card, corner brackets and height leader.
 *
 * v1.7 P0, panel-only: the card answers three questions from the data itself
 * (where / how high / what is unknown) and offers the four next moves (approach
 * the object / measure its height / select area / export evidence). It never
 * fabricates a building name from mesh geometry — when the host returns a reverse
 * geocoded match, it labels the external map provider alongside the name.
 *
 * The brackets track the picked 3D point through `scene.postRender` with direct
 * DOM writes, so following the camera costs no React re-render.
 */
import React from 'react'
import { coordinateText, groundSourceLabelKey, shownProperties } from '../scene/selection.js'

const h = React.createElement

/**
 * Confidence tiers shown as compact status dots with full tooltips.
 */
const CONFIDENCE_TIER = {
  measured: { key: 'selection.confidence.high', tone: 'high' },
  estimated: { key: 'selection.confidence.medium', tone: 'medium' },
  inferred: { key: 'selection.confidence.low', tone: 'low' },
}

const TITLE_KEY = {
  tile_feature: 'selection.unnamed',
  tileset: 'selection.unnamed.tileset',
  entity: 'selection.unnamed.entity',
  scene: 'selection.unnamed.scene',
}

const PROVIDER_TAG = {
  amap: '高德',
  nominatim: 'OSM',
}

function factOf(card, key) {
  const facts = Array.isArray(card?.facts) ? card.facts : []
  return facts.find((fact) => fact && fact.key === key) ?? null
}

function numberParts(value, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { num: '—', unit: '' }
  const factor = 10 ** digits
  const rounded = Math.round(value * factor) / factor
  return { num: String(rounded), unit: 'm' }
}

export function SelectionOverlay({ active, apiRef, controller, renderSnapshot, t, showToast, onMeasure, onSelectArea, onExportGeoJson, onAskAgent }) {
  const [card, setCard] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [errorLine, setErrorLine] = React.useState('')
  const [exporting, setExporting] = React.useState(false)
  const [showAllProps, setShowAllProps] = React.useState(false)
  const [reverseState, setReverseState] = React.useState({ loading: false, place: null })
  const anchorRef = React.useRef(null)
  const bracketRef = React.useRef(null)
  const chipRef = React.useRef(null)
  const requestRef = React.useRef(null)
  const reverseRef = React.useRef(null)
  const validityRef = React.useRef(null)

  const dismiss = React.useCallback(() => {
    requestRef.current?.abort()
    requestRef.current = null
    reverseRef.current?.abort()
    reverseRef.current = null
    controller?.clearHighlight?.()
    validityRef.current = null
    anchorRef.current = null
    if (bracketRef.current) bracketRef.current.style.display = 'none'
    setCard(null)
    setBusy(false)
    setErrorLine('')
    setShowAllProps(false)
    setReverseState({ loading: false, place: null })
  }, [controller])

  const identify = React.useCallback(
    async (position) => {
      if (!controller) return
      requestRef.current?.abort()
      reverseRef.current?.abort()
      reverseRef.current = null
      controller?.clearHighlight?.()
      const request = new AbortController()
      requestRef.current = request
      const current = () => requestRef.current === request && !request.signal.aborted
      setBusy(true)
      setErrorLine('')
      setCard(null)
      setShowAllProps(false)
      setReverseState({ loading: false, place: null })
      try {
        const result = await controller.identifyAt(position, { signal: request.signal })
        if (!current()) return
        if (result?.isValid && !result.isValid()) { dismiss(); return }
        validityRef.current = result?.isValid ?? null
        anchorRef.current = result?.anchor ?? null
        const nextCard = result?.card ?? null
        setCard(nextCard)
        if (nextCard?.point && (typeof controller.reverseGeocodeAt === 'function' || typeof controller.refineFootprintAt === 'function')) {
          const rev = new AbortController()
          reverseRef.current = rev
          const objHeightM = factOf(nextCard, 'object_height')?.value ?? null
          const isTilesetHit = nextCard.identity?.kind === 'tileset'
          const applyFootprintInfo = (info) => {
            if (!rev.signal.aborted && requestRef.current === request && info?.footprintRing) {
              setCard((prev) => (prev && prev.id === nextCard.id ? { ...prev, ...info } : prev))
            }
          }
          const runFallbackFootprint = () => {
            if (!isTilesetHit || typeof controller.refineFootprintAt !== 'function') return
            void controller.refineFootprintAt({ card: nextCard, anchor: result?.anchor, signal: rev.signal })
              .then(applyFootprintInfo)
              .catch(() => {})
          }
          if (typeof controller.reverseGeocodeAt === 'function') {
            setReverseState({ loading: true, place: null })
            void controller.reverseGeocodeAt({
              lon: nextCard.point.lon,
              lat: nextCard.point.lat,
              heightM: objHeightM,
              signal: rev.signal,
            }).then(async (place) => {
              if (rev.signal.aborted || requestRef.current !== request) return
              setReverseState({ loading: false, place: place ?? null })
              if (isTilesetHit && place?.footprintRing && typeof controller.applyFootprintAt === 'function') {
                const info = await controller.applyFootprintAt({ card: nextCard, anchor: result?.anchor, footprintRing: place.footprintRing, signal: rev.signal })
                applyFootprintInfo(info)
              } else {
                runFallbackFootprint()
              }
            }).catch(() => {
              if (rev.signal.aborted || requestRef.current !== request) return
              setReverseState({ loading: false, place: null })
              runFallbackFootprint()
            })
          } else {
            runFallbackFootprint()
          }
        }
      } catch (error) {
        if (!current()) return
        const reason = error instanceof Error ? error.message : String(error)
        if (reason === 'no_surface' || reason === 'cancelled') {
          setErrorLine('')
          setCard(null)
        } else {
          setErrorLine(reason === 'not_ready' ? t('selection.notReady') : t('selection.failed'))
          setCard(null)
        }
      } finally {
        if (current()) setBusy(false)
      }
    },
    [controller, t, dismiss],
  )

  React.useEffect(() => {
    if (!apiRef) return undefined
    identify.cancel = dismiss
    apiRef.current = active ? identify : null
    return () => {
      if (apiRef) apiRef.current = null
    }
  }, [apiRef, active, identify, dismiss])

  React.useEffect(() => {
    if (active) return
    dismiss()
  }, [active, dismiss])

  React.useEffect(() => () => {
    requestRef.current?.abort()
    reverseRef.current?.abort()
    controller?.clearHighlight?.()
    if (bracketRef.current) bracketRef.current.style.display = 'none'
  }, [controller])

  React.useEffect(() => {
    if (!active || !card) return undefined
    const viewer = controller?.getViewer?.()
    const Cesium = controller?.getCesium?.()
    const anchor = anchorRef.current
    if (!viewer || !Cesium || !anchor) return undefined
    const scene = viewer.scene
    const update = () => {
      if (validityRef.current && !validityRef.current()) { dismiss(); return }
      const element = bracketRef.current
      if (!element) return
      let point = null
      try {
        point = Cesium.SceneTransforms.worldToWindowCoordinates(scene, anchor)
      } catch {
        point = null
      }
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        element.style.display = 'none'
        return
      }
      element.style.display = ''
      element.style.transform = `translate(${Math.round(point.x)}px,${Math.round(point.y)}px)`
    }
    scene.postRender.addEventListener(update)
    update()
    return () => {
      if (bracketRef.current) bracketRef.current.style.display = 'none'
      try {
        scene.postRender.removeEventListener(update)
      } catch {
        /* viewer already destroyed */
      }
    }
  }, [active, card, controller, dismiss])

  React.useEffect(() => {
    if (!active) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') dismiss()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active, dismiss])

  const flyNear = () => {
    const viewer = controller?.getViewer?.()
    const Cesium = controller?.getCesium?.()
    if (!viewer || !Cesium || !card) return
    const anchor = anchorRef.current
    const target = anchor ?? Cesium.Cartesian3.fromDegrees(card.point.lon, card.point.lat, card.point.surface_height_m ?? 0)
    const range = 120
    const pitch = Cesium.Math.toRadians(-35)
    const heading = viewer.camera.heading ?? 0
    try {
      viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 2), {
        offset: new Cesium.HeadingPitchRange(heading, pitch, range),
        duration: 1.4,
      })
    } catch {
      /* destroyed viewer */
    }
  }

  const measure = () => {
    if (!card || typeof onMeasure !== 'function') return
    onMeasure(anchorRef.current ?? null, card)
    dismiss()
  }

  const takeAway = async () => {
    if (!card || exporting) return
    setExporting(true)
    try {
      const snapshot = typeof renderSnapshot === 'function' ? await renderSnapshot({ format: 'png' }) : null
      const saved = await controller.exportEvidence(card, snapshot)
      showToast(t('selection.saved', { path: saved?.path ?? '' }))
    } catch (error) {
      showToast(t('selection.saveFailed', { message: error instanceof Error ? error.message : String(error) }))
    } finally {
      setExporting(false)
    }
  }

  const selectAround = () => {
    if (!card || typeof onSelectArea !== 'function') return
    onSelectArea(card)
    dismiss()
  }

  const buildingMetrics = () => ({
    heightM: factOf(card, 'object_height')?.value ?? null,
    roofHeightM: factOf(card, 'surface_height')?.value ?? card?.roofHeightM ?? card?.point?.surface_height_m ?? null,
    groundHeightM: card?.groundHeightM ?? null,
    groundSource: factOf(card, 'ground_source')?.value ?? null,
  })

  const exportGeoJson = () => {
    if (!card || typeof onExportGeoJson !== 'function') return
    onExportGeoJson(card, reverseState.place, buildingMetrics())
  }

  const sendToChat = () => {
    if (!card || typeof onAskAgent !== 'function') return
    onAskAgent(card, reverseState.place, buildingMetrics())
  }

  if (!active) return null

  const surface = factOf(card, 'surface_height')
  const object = factOf(card, 'object_height')
  const above = factOf(card, 'above_median')
  const groundSourceFact = factOf(card, 'ground_source')
  const confidenceDot = (basis) => {
    const tier = CONFIDENCE_TIER[basis] ?? CONFIDENCE_TIER.inferred
    return h('span', { className: `mv-sel-conf ${tier.tone}`, title: t(tier.key), 'aria-label': t(tier.key) })
  }
  const limitations = Array.isArray(card?.limitations) ? card.limitations : []
  const radii = card?.sampling?.radii_m ?? [30, 60, 120]
  const propertyInfo = shownProperties(card?.identity?.properties)
  const allProperties = Array.isArray(card?.identity?.properties) ? card.identity.properties : []
  const properties = showAllProps ? allProperties : propertyInfo.shown
  const hitKindKey = `selection.hitKind.${card?.identity?.kind ?? 'scene'}`
  const featureId = card?.identity?.featureId
  const samplingMin = card?.sampling?.min
  const samplingMax = card?.sampling?.max
  const samplingSpread = card?.sampling?.spread
  const lonLat = coordinateText(card?.point)

  const copyCoordinates = () => {
    if (lonLat === '') return
    const done = () => showToast(t('selection.copied'))
    try {
      const clipboard = globalThis.navigator?.clipboard
      if (clipboard && typeof clipboard.writeText === 'function') {
        Promise.resolve(clipboard.writeText(lonLat)).then(done, () => showToast(t('selection.copyFailed')))
        return
      }
    } catch {
      /* fall through */
    }
    showToast(t('selection.copyFailed'))
  }

  const showFootnote = limitations.includes('no_building_identity') || limitations.includes('tile_feature_only')
  const nativeName = card?.identity?.name ?? null
  const place = reverseState.place
  const heroTitle = nativeName || place?.name || (card ? t(TITLE_KEY[card.identity?.kind] ?? TITLE_KEY.tile_feature) : '')
  const providerTag = place?.providerType ? (PROVIDER_TAG[place.providerType] || place.provider) : null
  const addrLine = place?.address || place?.district || (reverseState.loading && !nativeName ? t('selection.placeLoading') : '')

  const objParts = numberParts(object?.value)
  const surfParts = numberParts(surface?.value)
  const reliefVal = typeof above?.value === 'number' ? `${Math.round(above.value) > 0 ? '+' : ''}${Math.round(above.value)}` : '—'

  const detailsSummary =
    samplingMin != null && samplingMax != null
      ? t('selection.detailsSummary', { count: card?.sampling?.count ?? 0, min: Math.round(samplingMin), max: Math.round(samplingMax) })
      : t('selection.sampling', { count: card?.sampling?.count ?? 0, radii: radii.join('/') })

  return h(
    React.Fragment,
    null,
    h(
      'div',
      { ref: bracketRef, className: 'mv-sel-anchor', style: { display: 'none' }, 'aria-hidden': true },
      h('i', { className: 'c tl' }),
      h('i', { className: 'c tr' }),
      h('i', { className: 'c bl' }),
      h('i', { className: 'c br' }),
      h('span', { className: 'leader' }),
      h('b', { ref: chipRef, className: 'chip' }, object && object.value !== null ? `≈ ${objParts.num} m` : t('selection.noHeight')),
    ),
    busy
      ? h('div', { className: 'mv-select mv-select-loading mv-glass', role: 'status' }, h('div', { className: 'mv-spinner' }), h('span', null, t('selection.reading')))
      : null,
    errorLine !== ''
      ? h('div', { className: 'mv-select mv-glass' }, h('div', { className: 'mv-select-error' }, h('span', null, errorLine)))
      : null,
    card
      ? h(
          'div',
          { className: 'mv-select mv-glass', role: 'region', 'aria-label': t('selection.resultLabel') },
          h(
            'div',
            { className: 'mv-sel-top' },
            h(
              'div',
              { className: 'mv-sel-badges' },
              h('span', { className: 'mv-sel-badge' }, t(hitKindKey)),
              card.layer?.name ? h('span', { className: 'mv-sel-badge', title: card.layer.name }, card.layer.name) : h('span', { className: 'mv-sel-badge' }, t('selection.unknownLayer')),
              providerTag ? h('span', { className: 'mv-sel-badge is-accent' }, providerTag) : null,
              place?.levels ? h('span', { className: 'mv-sel-badge' }, `${place.levels}F`) : null,
              featureId != null ? h('span', { className: 'mv-sel-badge' }, t('selection.featureId', { id: featureId })) : null,
            ),
            h(
              'button',
              { type: 'button', className: 'mv-icon-btn', title: t('btn.close'), 'aria-label': t('btn.close'), onClick: dismiss },
              '✕',
            ),
          ),
          h(
            'div',
            { className: 'mv-sel-hero' },
            h('h3', null, heroTitle),
            h(
              'div',
              { className: 'mv-sel-sub' },
              h('span', { className: 'mv-sel-addr', title: addrLine }, addrLine || (groundSourceFact ? t(groundSourceLabelKey(groundSourceFact.value)) : '')),
              lonLat !== ''
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'coords',
                      title: `${t('selection.coordinates')} · ${t('selection.copyCoords')}`,
                      'aria-label': t('selection.copyCoords'),
                      onClick: copyCoordinates,
                    },
                    lonLat,
                    ' ⧉',
                  )
                : null,
            ),
          ),
          h(
            'div',
            { className: 'mv-sel-kpis' },
            h(
              'div',
              { className: 'mv-sel-kpi is-primary', title: t('selection.objectHeight') },
              h('div', { className: 'mv-sel-kpi-head' }, h('span', { className: 'mv-sel-kpi-label' }, t('selection.kpiHeight')), object ? confidenceDot(object.basis) : null),
              h('div', { className: 'mv-sel-kpi-val' }, objParts.num, objParts.unit ? h('small', null, objParts.unit) : null),
            ),
            h(
              'div',
              { className: 'mv-sel-kpi', title: t('selection.surfaceHeight') },
              h('div', { className: 'mv-sel-kpi-head' }, h('span', { className: 'mv-sel-kpi-label' }, t('selection.kpiElevation')), surface ? confidenceDot('measured') : null),
              h('div', { className: 'mv-sel-kpi-val' }, surfParts.num, surfParts.unit ? h('small', null, surfParts.unit) : null),
            ),
            h(
              'div',
              { className: 'mv-sel-kpi', title: `${t('selection.aboveMedian')} · ${t('selection.aboveMedianHint')}` },
              h('div', { className: 'mv-sel-kpi-head' }, h('span', { className: 'mv-sel-kpi-label' }, t('selection.kpiRelief')), above ? confidenceDot(above.basis) : null),
              h('div', { className: 'mv-sel-kpi-val' }, reliefVal, typeof above?.value === 'number' ? h('small', null, 'm') : null),
            ),
          ),
          properties.length > 0
            ? h(
                'div',
                { className: 'props' },
                h(
                  'span',
                  { className: 'props-title' },
                  propertyInfo.hidden > 0
                    ? t('selection.propertiesCount', { shown: properties.length, total: propertyInfo.total })
                    : t('selection.properties'),
                ),
                ...properties.map((property, index) =>
                  h(
                    'div',
                    { key: `${property.name}-${index}`, className: 'mv-sel-prop' },
                    h('span', { title: property.name }, property.name),
                    h('b', { title: property.value }, property.value),
                  ),
                ),
                propertyInfo.hidden > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'mv-sel-props-toggle',
                        'aria-expanded': showAllProps,
                        title: t('selection.propertiesMore', { n: propertyInfo.hidden }),
                        onClick: () => setShowAllProps((open) => !open),
                      },
                      showAllProps
                        ? t('selection.propertiesCollapse', { shown: propertyInfo.shown.length })
                        : t('selection.propertiesShowAll', { total: propertyInfo.total }),
                    )
                  : null,
              )
            : null,
          h(
            'details',
            { className: 'mv-sel-details' },
            h('summary', null, detailsSummary),
            h(
              'div',
              { className: 'mv-sel-details-body' },
              samplingMin != null && samplingMax != null
                ? h('p', { className: 'sampling' }, t('selection.neighborBand', { min: Math.round(samplingMin), max: Math.round(samplingMax), spread: Math.round(samplingSpread ?? 0) }))
                : null,
              h('p', { className: 'sampling', title: t('selection.samplingHint') }, t('selection.sampling', { count: card.sampling?.count ?? 0, radii: radii.join('/') })),
              groundSourceFact ? h('p', { className: 'sampling' }, t(groundSourceLabelKey(groundSourceFact.value))) : null,
              showFootnote ? h('p', { className: 'footnote' }, t('selection.footnote')) : null,
            ),
          ),
          h(
            'div',
            { className: 'mv-sel-actions' },
            h(
              'div',
              { className: 'mv-sel-actions-aux' },
              h('button', { type: 'button', className: 'mv-cta', title: t('selection.flyHint'), onClick: flyNear }, t('selection.fly')),
              h('button', { type: 'button', className: 'mv-cta', title: t('selection.measureHint'), onClick: measure }, t('selection.measure')),
              typeof onSelectArea === 'function'
                ? h('button', { type: 'button', className: 'mv-cta', title: t('selection.approximate'), onClick: selectAround }, t('selection.areaAction'))
                : null,
            ),
            h(
              'div',
              { className: 'mv-sel-actions-main' },
              typeof onExportGeoJson === 'function'
                ? h('button', { type: 'button', className: 'mv-cta', title: t('selection.exportGeoJsonHint'), onClick: exportGeoJson }, t('selection.exportGeoJson'))
                : null,
              h(
                'button',
                { type: 'button', className: 'mv-cta', title: t('selection.exportHint'), disabled: exporting, onClick: takeAway },
                exporting ? t('selection.exporting') : t('selection.takeAway'),
              ),
              typeof onAskAgent === 'function'
                ? h('button', { type: 'button', className: 'mv-cta mv-sel-primary', title: t('selection.askAgentHint'), onClick: sendToChat }, t('selection.askAgent'))
                : null,
            ),
          ),
        )
      : null,
  )
}
