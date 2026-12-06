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
import { resolvePointContext, identifyType, geometryReading, inferBuilding, boundingRing } from '../scene/identify-place.js'
import { coordinateText, groundSourceLabelKey, pointEvidence, selectionMetric, shownProperties } from '../scene/selection.js'
import { motionDuration } from '../scene/motion.js'

const h = React.createElement

const TITLE_KEY = {
  tile_feature: 'selection.unnamed',
  tileset: 'selection.unnamed.tileset',
  entity: 'selection.unnamed.entity',
  scene: 'selection.unnamed.scene',
}

const PROVIDER_TAG = {
  amap: '高德', photon: 'Photon · OpenStreetMap',
  nominatim: 'OSM',
}

function numberParts(value, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { num: '—', unit: '' }
  const factor = 10 ** digits
  const rounded = Math.round(value * factor) / factor
  return { num: String(rounded), unit: 'm' }
}

function reading(label, value) {
  return h('div', { className: 'mv-sel-reading' }, h('span', null, label), h('strong', null, value))
}

function surfaceReading(point, surface, surfParts, t) {
  const elevationLabel = point?.height_reference === 'scene_surface' ? t('selection.modelElevation')
    : point?.height_source && point.height_reference !== 'WGS84_ellipsoid' ? t('selection.terrainElevation') : t('selection.kpiElevation')
  return Number.isFinite(surface?.value) ? reading(elevationLabel, surfParts.num + ' m') : point?.height_status && reading(elevationLabel, point.height_status === 'unavailable' ? t('selection.terrainUnavailable') : t('selection.terrainPending'))
}

function heightSourceDetails(point, t) {
  if (!point?.height_source) return null
  const datum = point.height_reference === 'orthometric' ? t('selection.datum.orthometric')
    : point.height_reference === 'WGS84_ellipsoid' ? t('selection.datum.WGS84_ellipsoid') : t('selection.datum.source_native')
  const level = Number.isInteger(point.height_level) && ('L' + point.height_level)
  return h('p', null, [point.height_source, datum, level].filter(Boolean).join(' · '))
}

function copyCoordinates(lonLat, t, showToast) {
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

export function SelectionOverlay({ active, apiRef, controller, renderSnapshot, t, showToast, onMeasure, onPlaces, onProfile, onArea, onConfigure, onEditOutline, onExportGeoJson, onAskAgent }) {
  const [card, setCard] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [errorLine, setErrorLine] = React.useState('')
  const [exporting, setExporting] = React.useState(false)
  const [showAllProps, setShowAllProps] = React.useState(false)
  const [showMore, setShowMore] = React.useState(false)
  const [prefs,setPrefs] = React.useState(() => {
    const defaults = {names:false, onlineOutlines:false, footprints:true, ai:'manual'}
    try { return {...defaults,...JSON.parse(localStorage.getItem('earth.identify') || '{}')} } catch { return defaults }
  })
  const preferenceRef = React.useRef(prefs)
  const lastPosition = React.useRef(null)
  const aiRequest = React.useRef(null)
  const [ai,setAi] = React.useState(null)
  function preference(key,value) {
    const next = {...prefs,[key]:value}
    preferenceRef.current = next
    setPrefs(next)
    try { localStorage.setItem('earth.identify',JSON.stringify(next)) } catch {}
    if (key==='ai' && value==='off' && ai?.status==='use') void identify(lastPosition.current,false,true)
    if (key==='ai' && value!=='auto') { aiRequest.current?.abort(); setAi(null) }
    if (key!=='ai' && !value) { reverseRef.current?.abort(); setReverseState(s=>({...s,loading:false})) }
  }
  async function analyze(point) {
    aiRequest.current?.abort()
    const request=new AbortController()
    aiRequest.current=request
    setAi({status:'pending'})
    try {
      const ring=await inferBuilding(controller,point,request.signal)
      if (!request.signal.aborted) {
        if(ring) controller.previewOutline?.(ring)
        setAi({status:ring?'use':'empty',ring})
      }
    } catch (e) { if(!request.signal.aborted) {setAi(null);showToast(e.message)} }
  }
  const [reverseState, setReverseState] = React.useState({ loading: false, place: null })
  const anchorRef = React.useRef(null)
  const bracketRef = React.useRef(null)
  const chipRef = React.useRef(null)
  const requestRef = React.useRef(null)
  const reverseRef = React.useRef(null)
  const validityRef = React.useRef(null)

  const dismiss = React.useCallback(() => {
    aiRequest.current?.abort(); setAi(null)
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
    setShowMore(false)
    setReverseState({ loading: false, place: null })
  }, [controller])

  const identify = React.useCallback(
    async (position, manual = false, skipAI = false) => {
      lastPosition.current = position
      if (!controller) return
      aiRequest.current?.abort(); setAi(null)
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
      setShowMore(false)
      setReverseState({ loading: false, place: null })
      try {
        const result = await controller.identifyAt(position, { signal: request.signal })
        if (!current()) return
        if (result?.isValid && !result.isValid()) { dismiss(); return }
        validityRef.current = result?.isValid ?? null
        anchorRef.current = result?.anchor ?? null
        const nextCard = result?.card ?? null
        setCard(nextCard)
        if (nextCard?.point && (manual || prefs.names || prefs.footprints || prefs.onlineOutlines) && typeof controller.reverseGeocodeAt === 'function') {
          const rev = new AbortController()
          reverseRef.current = rev
          const names = manual || prefs.names
          setReverseState({ loading: names, place: null, status: names ? 'loading' : 'disabled' })
          void resolvePointContext({
            controller, card:nextCard, anchor:result.anchor, signal:rev.signal, names,
            footprints:prefs.footprints, onlineOutlines:prefs.onlineOutlines && !manual,
            onPlace(place,status) {
              controller.setPointPlace?.(nextCard.id, place)
              setReverseState({ loading:status === 'loading', place, status })
            },
            onOutline(info) {
              const updated = {...nextCard,...info}
              controller.updatePointCard?.(updated)
              setCard(updated)
            },
          }).then(({outlined,place}) => {
            if (!rev.signal.aborted && !outlined && preferenceRef.current.ai === 'auto' && !skipAI && identifyType(nextCard,place) === 'point') {
              void analyze(nextCard.point)
            }
          })
        } else if(nextCard?.point && preferenceRef.current.ai === 'auto' && !skipAI) void analyze(nextCard.point)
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
    [controller, t, dismiss, prefs],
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
    aiRequest.current?.abort()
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
    // A4: an open modal owns Escape (its own capture handler suppresses the
    // shared stack), so this layer must not dismiss the identify card underneath
    // it. Capture phase + guards keep it working with the minimal DOM/event
    // doubles the lifecycle tests use.
    const onKey = (event) => {
      if (event?.key !== 'Escape' && event?.key !== 'Esc') return
      if (typeof document !== 'undefined' && document.querySelector?.('[role="dialog"][aria-modal="true"]')) return
      if (typeof event.preventDefault === 'function') event.preventDefault()
      event.stopPropagation?.()
      dismiss()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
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
        // C1: reduced motion re-centres instantly.
        duration: motionDuration(1.4),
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
      let snapshot = null
      if (typeof renderSnapshot === 'function') {
        snapshot = await renderSnapshot({ format: 'png' })
      }
      await controller.exportEvidence(card, snapshot)
      showToast(t('selection.saved'))
    } catch (error) {
      showToast(t('selection.saveFailed', { message: error instanceof Error ? error.message : String(error) }))
    } finally {
      setExporting(false)
    }
  }

  const exportGeoJson = () => {
    if (!card || typeof onExportGeoJson !== 'function') return
    onExportGeoJson(card, reverseState.place)
  }

  const sendToChat = () => {
    if (!card || typeof onAskAgent !== 'function') return
    onAskAgent(card, reverseState.place)
  }

  if (!active) return null

  const surface = selectionMetric(card, 'surface_height')
  const groundSourceFact = selectionMetric(card, 'ground_source')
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

  const showFootnote = limitations.includes('no_building_identity') || limitations.includes('tile_feature_only')
  const place = reverseState.place
  const evidence = pointEvidence(card, place)
  const locationOnly = card?.point?.coordinate_source === 'camera_ellipsoid'
  const type = card?.footprintRing ? 'building' : identifyType(card,place)
  const geometry = geometryReading(card)
  const recorded = card?.identity?.properties?.find(p=>p.name==='height')?.value
  const buildingHeight = type==='building' && recorded != null && String(recorded).trim() !== '' && Number.isFinite(Number(recorded)) ? Number(recorded) : null
  const mappedName = place?.relation === 'within' && type !== 'building' ? place.name : null
  const heroTitle = locationOnly ? t('selection.mapLocation') : evidence.name || mappedName || (type !== 'building' && place?.name ? t('selection.nearby',{name:place.name}) : null) || (type === 'building' ? t('identify.building') : null) || t(TITLE_KEY[card?.identity?.kind] ?? TITLE_KEY.scene)
  const providerTag = place?.providerType ? (PROVIDER_TAG[place.providerType] || place.provider) : null
  const addrLine = mappedName || (!evidence.name && type !== 'building' && place?.name) ? place.address : place?.relation === 'within' && evidence.nearby_name ? t('identify.within',{name:evidence.nearby_name}) : evidence.nearby_name ? t('selection.nearby', { name: evidence.nearby_name }) : place?.address || (reverseState.loading ? t('selection.placeLoading') : '')

  const addressStatus = reverseState.loading ? t('selection.placeLoading')
    : t('identify.' + (['failedPlace','configurePlace','limitedPlace','deniedPlace','disabled'].includes(reverseState.status)
      ? reverseState.status : prefs.names ? 'emptyPlace' : 'disabled'))

  const objParts = numberParts(evidence.above_neighbor_min_m)
  const surfParts = numberParts(surface?.value, 1)
  const point = card?.point
  const reliefVal = numberParts(evidence.above_neighbor_median_m).num

  const detailsSummary =
    samplingMin != null && samplingMax != null
      ? t('selection.detailsSummary', { count: card?.sampling?.count ?? 0, min: Math.round(samplingMin), max: Math.round(samplingMax) })
      : t('selection.sampling', { count: card?.sampling?.count ?? 0, radii: radii.join('/') })

  let contextAction = null
  if (card?.footprintRing && onArea) {
    contextAction = { label: 'identify.bbox', run: () => {
      const ring = boundingRing(card.footprintRing)
      if (ring) onArea(card, ring)
    } }
  } else if (card?.path && onProfile) {
    contextAction = { label: 'analysis.title.profile', run: () => onProfile(card.path) }
  } else if (card?.boundary && onArea) {
    contextAction = { label: 'identify.range', run: () => onArea(card, card.boundary) }
  } else if (type === 'building' && onMeasure && !locationOnly) {
    contextAction = { label: 'selection.measure', run: measure }
  } else if (type === 'point') {
    contextAction = { label: 'selection.fly', run: flyNear }
  } else if (onPlaces) {
    contextAction = { label: 'identify.places', run: () => { dismiss(); onPlaces(card.point) } }
  }

  const preferences = h('details',{className:'mv-sel-details'},h('summary',null,t('identify.prefs')),
            h('div',{className:'mv-sel-details-body'},[['names',t('identify.names')], ['footprints',t('identify.footprints')], ['onlineOutlines',t('identify.onlineOutlines')]].map(([key,label])=>h('label',{key,style:{display:'block'}},
              h('input',{type:'checkbox',checked:prefs[key],onChange:e=>preference(key,e.target.checked)}),label)),
              h('select',{'aria-label':t('identify.ai'),value:prefs.ai,onChange:e=>preference('ai',e.target.value)},
                ['off','manual','auto'].map(key=>h('option',{key,value:key},t('identify.'+key))))))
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
      h('b', { ref: chipRef, className: 'chip' }, Number.isFinite(surface?.value) ? `${surfParts.num} m` : t('selection.noHeight')),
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
              h('span', { className: 'mv-sel-badge' }, t(card.footprintSource === 'model_estimate' && !card.objectType ? 'identify.possibleBuilding' : 'identify.'+type)),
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
              h('span', { className: 'mv-sel-addr', title: addrLine }, addrLine || addressStatus),
              lonLat !== ''
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'coords',
                      title: `${t('selection.coordinates')} · ${t('selection.copyCoords')}`,
                      'aria-label': t('selection.copyCoords'),
                      onClick: () => copyCoordinates(lonLat, t, showToast),
                    },
                    lonLat,
                    ' ⧉',
                  )
                : null,
            ),
          ),
          surfaceReading(point, surface, surfParts, t),
          preferences,
          locationOnly ? h('p', { className: 'footnote' }, t('selection.ellipsoidHint')) : null,
          geometry && reading(t(geometry.key), geometry.value + ' ' + geometry.unit),
          card.footprintSource && h('small',null,t(card.footprintSource==='ai'?'identify.aiOutline':'identify.'+card.footprintSource)),
          buildingHeight !== null && reading(t('identify.height'), buildingHeight + ' m'),
          h('details', { className: 'mv-sel-details' }, h('summary', null, t('selection.sourceDetails')),
            h('div', { className: 'mv-sel-details-body' },
              heightSourceDetails(point, t),
              card.layer?.name ? h('p', null, card.layer.name) : !locationOnly && !point?.height_source && h('p', null, t('selection.unknownLayer')),
              providerTag ? h('p', null, t('selection.addressSource', { provider: providerTag }),
                (['photon','nominatim','osm-footprints'].includes(place?.providerType) || place?.footprintSource === 'osm_containing_building') && h('a',{href:'https://www.openstreetmap.org/copyright',target:'_blank',rel:'noreferrer'},' © OpenStreetMap')) : null,
              place?.address && addrLine !== place.address ? h('p', null, place.address) : null,
              featureId != null ? h('p', null, t('selection.featureId', { id: featureId })) : null,
              Number.isFinite(evidence.above_neighbor_min_m) ? h('p', null, t('selection.kpiHeight') + ' ' + objParts.num + ' m') : null,
              Number.isFinite(evidence.above_neighbor_median_m) ? h('p', null, t('selection.kpiRelief') + ' ' + reliefVal + ' m') : null,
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
              !locationOnly && h('p', null, detailsSummary),
              samplingMin != null && samplingMax != null
                ? h('p', { className: 'sampling' }, t('selection.neighborBand', { min: Math.round(samplingMin), max: Math.round(samplingMax), spread: Math.round(samplingSpread ?? 0) }))
                : null,
              !locationOnly && h('p', { className: 'sampling', title: t('selection.samplingHint') }, t('selection.sampling', { count: card.sampling?.count ?? 0, radii: radii.join('/') })),
              groundSourceFact ? h('p', { className: 'sampling' }, t(groundSourceLabelKey(groundSourceFact.value))) : null,
              showFootnote ? h('p', { className: 'footnote' }, t('selection.footnote')) : null,
            ),
          ),
          h(
            'div',
            { className: 'mv-sel-actions' },
            ai?.status === 'empty' && h('p', { className: 'mv-sel-ai-status', role: 'status' }, t('identify.empty')),
            h('div', { className: 'mv-sel-action-bar' },
              h('button', {
                className: 'mv-sel-more', type: 'button', 'aria-expanded': showMore,
                onClick: () => setShowMore(open => !open),
              }, t('layers.more')),
              h('div', { className: 'mv-sel-actions-main' },
                contextAction && h('button', { type: 'button', className: 'mv-cta', onClick: contextAction.run }, t(contextAction.label)),
                ai?.ring && h('button',{type:'button',className:'mv-cta',onClick:async()=>{
                  const req=requestRef.current
                  if(ai.status==='undo'){await identify(lastPosition.current,false,true);return}
                  const info=await controller.applyFootprintAt({card,anchor:anchorRef.current,footprintRing:ai.ring,signal:req.signal})
                  if(info && !req.signal.aborted){const updated={...card,...info,footprintSource:'ai'}; controller.updatePointCard?.(updated);setCard(updated);setAi({...ai,status:'undo'})}
                }},t('identify.'+ai.status)),
                typeof onAskAgent === 'function'
                  ? h('button', { type: 'button', className: 'mv-cta mv-sel-primary', title: t('selection.askAgentHint'), onClick: sendToChat }, t('selection.askAgent'))
                  : null,
              ),
            ),
            showMore && h('div', { className: 'mv-sel-more-items' },
              h('div', { className: 'mv-sel-action-grid' },
                h('button', { type: 'button', onClick: () => identify(lastPosition.current, true) }, t('identify.retry')),
                prefs.ai !== 'off' && h('button', { type: 'button', disabled: ai?.status === 'pending', onClick: () => analyze(card.point) },
                  t(ai?.status === 'pending' ? 'identify.pending' : 'identify.ai')),
                contextAction?.run !== flyNear && h('button', { type: 'button', onClick: flyNear, title: t('selection.flyHint') }, t('selection.fly')),
                onMeasure && !locationOnly && contextAction?.run !== measure &&
                  h('button', { type: 'button', onClick: measure, title: t('selection.measureHint') }, t('selection.measure')),
                ai?.ring && onEditOutline && h('button', { type: 'button', onClick: () => onEditOutline(ai.ring) }, t('identify.edit')),
                !place && onConfigure && h('button', { type: 'button', onClick: onConfigure }, t('identify.connections')),
              ),
              h('div', { className: 'mv-sel-action-grid mv-sel-export' },
                onExportGeoJson && h('button', { type: 'button', onClick: exportGeoJson, title: t('selection.exportGeoJsonHint') }, t('selection.exportGeoJson')),
                h('button', { type: 'button', disabled: exporting, onClick: takeAway, title: t('selection.exportHint') },
                  exporting ? t('selection.exporting') : t('selection.takeAway')),
              ),
            ),
          ),
        )
      : null,
  )
}
