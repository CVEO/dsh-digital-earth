import React from 'react'
import { placeRequest } from './place-providers.js'
import { canLocate, placeDetail } from './place-results.js'

const h = React.createElement
const childKey = item => item.wikidata_id ?? item.query

export function PlaceRelatedResults({ t, page, selectedKey, onChoose, placeKey }) {
  if (!page?.relatedPlaces?.length) return null
  const groups = new Map()
  for (const row of page.relatedPlaces) {
    const key = row.related_group ?? 'places'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  const labels = { areas: t('places.resultsAreas'), campus: t('places.resultsCampus'), entrances: t('places.resultsEntrances'), places: t('places.resultsOther') }
  return h('section', { className: 'mv-place-related' },
    h('strong', null, t('places.relatedResults', { name: page.relatedTo })),
    [...groups].map(([key, rows]) => h('div', { key, className: 'mv-place-details' }, h('span', null, labels[key] ?? labels.places),
      h('div', { className: 'mv-place-actions' }, rows.map(row => h('button', {
      key: placeKey(row), type: 'button', className: 'mv-place-chip', onClick: () => onChoose(row),
      'aria-pressed': placeKey(row) === selectedKey,
    }, row.related_label ?? row.name))))),
    page.relatedPlaces.filter(row => placeKey(row) === selectedKey).map(row => h('div', { key: placeKey(row), className: 'mv-place-details' }, placeDetails(t, row))))
}

export function placeDetails(t, row) {
  const coordinates = row.coordinates ?? ([row.lon, row.lat].every(Number.isFinite) ? [row.lon, row.lat] : null)
  const box = row.bbox
  const bounds = row.bounds ?? (box ? [box.west, box.south, box.east, box.north] : coordinates && [...coordinates, ...coordinates])
  return h('div', { className: 'mv-place-details' },
    row.detail && row.detail !== placeDetail(row) && h('span', null, row.detail),
    coordinates && h('span', null, `${row.reference_point === 'monitoring' ? t('places.monitoringCoords') : row.coordinate_system ?? 'WGS84'} · ${coordinates.map(n => n.toFixed(6)).join(', ')}`),
    bounds && h('span', null, `${box ? t('places.bounds') : t('places.pointBounds')} ${bounds.map(n => n.toFixed(6)).join(', ')}`))
}

export function PlaceChildren({ t, url, provider, language, row, selected, enhanced, onLocate }) {
  const [linked, setLinked] = React.useState([])
  const [spatial, setSpatial] = React.useState(null)
  const [active, setActive] = React.useState(null)
  const lookup = React.useRef(null)
  const discovery = React.useRef(null)
  const childIds = row.childIds
  React.useEffect(() => {
    setActive(null)
    setSpatial(null)
    return () => { lookup.current?.abort(); discovery.current?.abort() }
  }, [selected])
  React.useEffect(() => {
    setLinked([])
    if (!childIds?.length) return
    const controller = new AbortController()
    placeRequest(url, 'POST', { mode: 'children', ids: childIds, language }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setLinked(data.results) }).catch(() => {})
    return () => controller.abort()
  }, [url, language, childIds])

  async function choose(item) {
    lookup.current?.abort()
    const controller = new AbortController()
    lookup.current = controller
    const key = childKey(item)
    let match = canLocate(item) ? item : null
    if (!match) {
      setActive({ key, busy: true })
      const result = await placeRequest(url, 'POST', { mode: 'listedChild', query: item.query, provider, language }, controller.signal)
        .catch(() => null)
      if (result?.located) match = result.results[0]
    }
    if (controller.signal.aborted) return
    setActive(match && onLocate(match) ? { key, match } : { key, error: true })
  }

  const canDiscover = enhanced && (row.childQueries?.length || row.bbox && row.bbox.east > row.bbox.west &&
    row.bbox.east - row.bbox.west <= 1 && row.bbox.north - row.bbox.south <= 1)
  async function discover() {
    const controller = new AbortController()
    discovery.current = controller
    setSpatial({ busy: true })
    const { name, lon, lat, bounds, city, childQueries: queries } = row
    const result = await placeRequest(url, 'POST', { mode: 'spatialChildren', provider, language,
      parent: { name, lon, lat, bounds, city, queries } }, controller.signal).catch(() => null)
    if (!controller.signal.aborted) setSpatial({ rows: result?.results ?? [] })
  }

  const listed = row.children ?? []
  const scenic = listed.filter(item => item.group !== 'water')
  const waters = listed.filter(item => item.group === 'water')
  const rendered = new Set([...listed, ...linked].map(item => item.name))
  const discovered = (spatial?.rows ?? []).filter(item => !rendered.has(item.name))
  if (!listed.length && !linked.length && !canDiscover) return null

  function group(label, items, source) {
    return items.length > 0 && h(React.Fragment, { key: label }, h('strong', null, t(label)),
      h('div', { className: 'mv-place-actions' }, items.map(item => h('button', {
        key: childKey(item), type: 'button', className: 'mv-place-chip',
        'aria-pressed': active?.key === childKey(item), onClick: () => void choose(item),
      }, item.name))),
      source && h('a', { className: 'mv-place-link', href: source, target: '_blank', rel: 'noreferrer' }, t('places.childSource')))
  }

  return h('div', { className: 'mv-place-details' },
    group('places.scenicChildren', scenic, scenic[0]?.sourceUrl),
    group('places.waterChildren', waters, waters[0]?.sourceUrl),
    group('places.children', linked),
    canDiscover && h('div', { className: 'mv-place-actions' }, h('button', { type: 'button', className: 'mv-place-chip',
      disabled: spatial?.busy, onClick: () => void discover() }, t(spatial?.busy ? 'places.busy' : 'places.findChildren'))),
    group('places.spatialChildren', discovered),
    spatial?.rows && !discovered.length && h('span', { role: 'status' }, t('places.noChildren')),
    active?.match && placeDetails(t, active.match),
    active?.busy && h('span', { role: 'status' }, t('places.busy')),
    active?.error && h('span', { role: 'status' }, t('places.childUnavailable')))
}
